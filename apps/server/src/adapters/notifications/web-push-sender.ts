import { Agent } from 'node:https';
import { isIP } from 'node:net';
import webpush from 'web-push';
import type { PushSender, PushSubscription } from '@darkbeacon/notifications';
import { isPublicAddress, publicOnlyLookup } from './http-webhook-sender.js';

/** How long a push service keeps a message for a device that is off (a day). */
const TTL_SECONDS = 24 * 60 * 60;

/** How long a push service gets to connect and answer; pings wait for their pushes. */
const SEND_TIMEOUT_MS = 10_000;

/**
 * Connections to push services. Every push service is a public HTTPS host, so a name that
 * resolves to a private or local address is refused in the lookup the connection itself uses.
 */
const publicAgent = new Agent({ lookup: publicOnlyLookup });

export interface WebPushSenderOptions {
  timeoutMs?: number;
  /** Lets tests reach a local stand-in; never set for a real server. */
  allowPrivate?: boolean;
}

/**
 * Web Push through the `web-push` library (VAPID, aes128gcm). The endpoint comes from the
 * browser, so the server only ever sends to public HTTPS addresses and never waits longer than
 * `SEND_TIMEOUT_MS`: `web-push` itself ignores the scheme, filters no address and sets no timeout.
 */
export class WebPushSender implements PushSender {
  constructor(
    private readonly keys: { publicKey: string; privateKey: string },
    /** The contact push services may use (VAPID `sub`): the instance's address. */
    private readonly subject: string,
    private readonly options: WebPushSenderOptions = {},
  ) {}

  get publicKey(): string {
    return this.keys.publicKey;
  }

  async send(subscription: PushSubscription, payload: string): Promise<'sent' | 'gone'> {
    const allowPrivate = this.options.allowPrivate ?? false;
    // No push service lives there, so the subscription is forgotten without a connection.
    if (!allowPrivate && !isPublicHttps(subscription.endpoint)) return 'gone';
    const timeoutMs = this.options.timeoutMs ?? SEND_TIMEOUT_MS;
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`Push service did not answer in ${timeoutMs} ms`)),
        timeoutMs,
      );
    });
    try {
      await Promise.race([
        webpush.sendNotification(
          { endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } },
          payload,
          {
            TTL: TTL_SECONDS,
            urgency: 'high',
            timeout: timeoutMs,
            ...(allowPrivate ? {} : { agent: publicAgent }),
            vapidDetails: {
              subject: this.subject,
              publicKey: this.keys.publicKey,
              privateKey: this.keys.privateKey,
            },
          },
        ),
        deadline,
      ]);
      return 'sent';
    } catch (error) {
      const status = (error as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) return 'gone';
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
}

/** An https URL whose host is a name (checked again on lookup) or a public IP address. */
function isPublicHttps(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:') return false;
  const host = url.hostname.replace(/^\[(.*)\]$/, '$1');
  return isIP(host) === 0 || isPublicAddress(host);
}

export const makeVapidKeys = (): { publicKey: string; privateKey: string } => webpush.generateVAPIDKeys();
