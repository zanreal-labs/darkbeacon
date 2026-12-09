import { createPrivateKey, sign, type KeyObject } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { connect, type ClientHttp2Session, type IncomingHttpHeaders } from 'node:http2';
import type { NativeDevice, NativePushSender, PushContent } from '@darkbeacon/notifications';

/** Apple's push service: the sandbox for development builds, production for the stores. */
export const APNS_ORIGINS: Record<NativeDevice['environment'], string> = {
  production: 'https://api.push.apple.com',
  sandbox: 'https://api.sandbox.push.apple.com',
};

/** A provider token is good for an hour; a new one every 50 minutes (and no more than one in 20). */
const TOKEN_TTL_MS = 50 * 60_000;
/** How long APNs keeps a notification for a device that is off (a day, as Web Push). */
const EXPIRES_S = 24 * 60 * 60;
const REQUEST_TIMEOUT_MS = 10_000;

export interface ApnsOptions {
  keyId: string;
  teamId: string;
  /** The .p8 key's PEM text. */
  key: string;
  /** The apps' bundle id. */
  topic: string;
  /** Other origins per environment (tests: a fake APNs over cleartext HTTP/2). */
  origins?: Record<NativeDevice['environment'], string>;
  now?: () => number;
}

const base64url = (value: string | Buffer) => Buffer.from(value).toString('base64url');

/** What APNs gets for a notification: the alert, and the page a tap opens (a top-level `url`). */
export function apnsPayload(content: PushContent): Record<string, unknown> {
  return {
    aps: { alert: { title: content.title, body: content.body }, sound: 'default' },
    url: content.url,
    tag: content.tag,
    severity: content.severity,
  };
}

/**
 * The native apps' notifications through APNs over HTTP/2, with token-based auth (an ES256 JWT
 * signed by the team's .p8 key). One connection per APNs host, kept open and not holding the
 * process up. `gone` for a token APNs no longer knows (410, or 400 `BadDeviceToken` for a token
 * of the other environment); other refusals are errors.
 */
export class ApnsSender implements NativePushSender {
  private readonly key: KeyObject;
  private token: { value: string; at: number } | null = null;
  private readonly sessions = new Map<string, ClientHttp2Session>();
  private readonly now: () => number;

  constructor(private readonly options: ApnsOptions) {
    this.key = createPrivateKey(options.key);
    if (this.key.asymmetricKeyType !== 'ec') throw new Error('the APNs key is not an EC (.p8) key');
    this.now = options.now ?? Date.now;
  }

  async send(device: NativeDevice, content: PushContent): Promise<'sent' | 'gone'> {
    const origin = (this.options.origins ?? APNS_ORIGINS)[device.environment];
    const { status, reason } = await this.post(origin, device.token, content);
    if (status === 200) return 'sent';
    if (status === 410 || (status === 400 && reason === 'BadDeviceToken')) return 'gone';
    if (status === 403 && reason === 'ExpiredProviderToken') this.token = null;
    throw new Error(`APNs answered ${status}${reason ? ` ${reason}` : ''}`);
  }

  /** Closes the connections (tests, shutdown). */
  close(): void {
    for (const session of this.sessions.values()) session.close();
    this.sessions.clear();
  }

  /** The provider token (JWT), made again before it expires. */
  providerToken(): string {
    const now = this.now();
    if (this.token && now - this.token.at < TOKEN_TTL_MS) return this.token.value;
    const header = base64url(JSON.stringify({ alg: 'ES256', kid: this.options.keyId }));
    const claims = base64url(JSON.stringify({ iss: this.options.teamId, iat: Math.floor(now / 1000) }));
    const signature = sign('sha256', Buffer.from(`${header}.${claims}`), {
      key: this.key,
      dsaEncoding: 'ieee-p1363',
    });
    this.token = { value: `${header}.${claims}.${base64url(signature)}`, at: now };
    return this.token.value;
  }

  private session(origin: string): ClientHttp2Session {
    const open = this.sessions.get(origin);
    if (open && !open.closed && !open.destroyed) return open;
    const session = connect(origin);
    const drop = () => {
      if (this.sessions.get(origin) === session) this.sessions.delete(origin);
    };
    session.on('error', drop);
    session.on('goaway', drop);
    session.on('close', drop);
    // An idle connection does not keep the process running.
    session.unref();
    this.sessions.set(origin, session);
    return session;
  }

  private post(
    origin: string,
    token: string,
    content: PushContent,
  ): Promise<{ status: number; reason?: string }> {
    const body = JSON.stringify(apnsPayload(content));
    return new Promise((resolve, reject) => {
      const request = this.session(origin).request({
        ':method': 'POST',
        ':path': `/3/device/${token}`,
        authorization: `bearer ${this.providerToken()}`,
        'apns-topic': this.options.topic,
        'apns-push-type': 'alert',
        'apns-priority': '10',
        'apns-expiration': String(Math.floor(this.now() / 1000) + EXPIRES_S),
        // A newer notification with the same id replaces the shown one (as the Web Push tag).
        'apns-collapse-id': content.tag.slice(0, 64),
        'content-type': 'application/json',
      });
      let status = 0;
      const chunks: Buffer[] = [];
      request.setTimeout(REQUEST_TIMEOUT_MS, () => {
        request.close();
        reject(new Error('APNs did not answer in time'));
      });
      request.on('response', (headers: IncomingHttpHeaders) => {
        status = Number(headers[':status'] ?? 0);
      });
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let reason: string | undefined;
        try {
          reason = text ? (JSON.parse(text) as { reason?: string }).reason : undefined;
        } catch {
          reason = undefined;
        }
        resolve(reason ? { status, reason } : { status });
      });
      request.on('error', reject);
      request.end(body);
    });
  }
}

/**
 * The sender for the configured key, or null (APNs off) when the key file is missing or is not
 * a .p8 key: the server starts either way.
 */
export async function loadApnsSender(
  config: { keyId: string; teamId: string; keyPath: string; topic: string },
  warn: (message: string) => void,
): Promise<ApnsSender | null> {
  try {
    const key = await readFile(config.keyPath, 'utf8');
    return new ApnsSender({ keyId: config.keyId, teamId: config.teamId, topic: config.topic, key });
  } catch (error) {
    warn(`APNs off: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}
