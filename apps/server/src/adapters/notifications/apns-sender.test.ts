import { generateKeyPairSync, verify } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer, type Http2Server, type IncomingHttpHeaders, type ServerHttp2Stream } from 'node:http2';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { NativeDevice, PushContent } from '@darkbeacon/notifications';
import { ApnsSender, loadApnsSender } from './apns-sender.js';

/** A fake APNs over cleartext HTTP/2: records requests and answers what a test sets per token. */
class FakeApns {
  readonly requests: Array<{ headers: IncomingHttpHeaders; body: unknown }> = [];
  readonly answers = new Map<string, { status: number; reason?: string }>();
  private server: Http2Server = createServer();
  origin = '';

  async start(): Promise<void> {
    this.server.on('stream', (stream: ServerHttp2Stream, headers: IncomingHttpHeaders) => {
      const chunks: Buffer[] = [];
      stream.on('data', (chunk: Buffer) => chunks.push(chunk));
      stream.on('end', () => {
        this.requests.push({ headers, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
        const token = String(headers[':path']).split('/').pop()!;
        const answer = this.answers.get(token) ?? { status: 200 };
        stream.respond({ ':status': answer.status, 'content-type': 'application/json' });
        stream.end(answer.reason ? JSON.stringify({ reason: answer.reason }) : undefined);
      });
    });
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    this.origin = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  stop(): Promise<void> {
    return new Promise((resolve) => this.server.close(() => resolve()));
  }
}

const keys = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const pem = keys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

const content: PushContent = {
  title: 'Hostiles in home',
  body: 'Loki fleet on d-scan\nChain',
  url: '/m/chain',
  tag: 'n1',
  severity: 'danger',
};
const device = (token: string, environment: NativeDevice['environment'] = 'sandbox'): NativeDevice => ({
  accountId: 'alice',
  token,
  platform: 'ios',
  environment,
});

describe('APNs sender', () => {
  let sandbox: FakeApns;
  let production: FakeApns;
  let sender: ApnsSender;
  let now = 1_700_000_000_000;

  beforeEach(async () => {
    sandbox = new FakeApns();
    production = new FakeApns();
    await Promise.all([sandbox.start(), production.start()]);
    sender = new ApnsSender({
      keyId: 'KEY123',
      teamId: 'TEAM45',
      key: pem,
      topic: 'space.darkbeacon.app.dev',
      origins: { sandbox: sandbox.origin, production: production.origin },
      now: () => now,
    });
  });

  afterEach(async () => {
    sender.close();
    await Promise.all([sandbox.stop(), production.stop()]);
  });

  it("sends the notification's content to the device's environment, signed with the team's key", async () => {
    expect(await sender.send(device('ab'.repeat(32)), content)).toBe('sent');
    expect(production.requests).toHaveLength(0);
    const [request] = sandbox.requests;
    expect(request!.headers).toMatchObject({
      ':method': 'POST',
      ':path': `/3/device/${'ab'.repeat(32)}`,
      'apns-topic': 'space.darkbeacon.app.dev',
      'apns-push-type': 'alert',
      'apns-priority': '10',
      'apns-collapse-id': 'n1',
      'apns-expiration': String(1_700_000_000 + 24 * 60 * 60),
    });
    expect(request!.body).toEqual({
      aps: { alert: { title: 'Hostiles in home', body: 'Loki fleet on d-scan\nChain' }, sound: 'default' },
      url: '/m/chain',
      tag: 'n1',
      severity: 'danger',
    });

    const [header, claims, signature] = String(request!.headers.authorization)
      .replace(/^bearer /, '')
      .split('.');
    expect(JSON.parse(Buffer.from(header!, 'base64url').toString())).toEqual({ alg: 'ES256', kid: 'KEY123' });
    expect(JSON.parse(Buffer.from(claims!, 'base64url').toString())).toEqual({
      iss: 'TEAM45',
      iat: 1_700_000_000,
    });
    const valid = verify(
      'sha256',
      Buffer.from(`${header}.${claims}`),
      { key: keys.publicKey, dsaEncoding: 'ieee-p1363' },
      Buffer.from(signature!, 'base64url'),
    );
    expect(valid).toBe(true);

    expect(await sender.send(device('cd'.repeat(32), 'production'), content)).toBe('sent');
    expect(production.requests).toHaveLength(1);
  });

  it('keeps one provider token for 50 minutes, then makes a new one', async () => {
    const first = sender.providerToken();
    now += 49 * 60_000;
    expect(sender.providerToken()).toBe(first);
    now += 2 * 60_000;
    expect(sender.providerToken()).not.toBe(first);
  });

  it('says a token is gone on 410 and on a token of the other environment, and fails on the rest', async () => {
    sandbox.answers.set('01'.repeat(32), { status: 410, reason: 'Unregistered' });
    sandbox.answers.set('02'.repeat(32), { status: 400, reason: 'BadDeviceToken' });
    sandbox.answers.set('03'.repeat(32), { status: 403, reason: 'InvalidProviderToken' });
    sandbox.answers.set('04'.repeat(32), { status: 429, reason: 'TooManyRequests' });
    expect(await sender.send(device('01'.repeat(32)), content)).toBe('gone');
    expect(await sender.send(device('02'.repeat(32)), content)).toBe('gone');
    await expect(sender.send(device('03'.repeat(32)), content)).rejects.toThrow(/403 InvalidProviderToken/);
    await expect(sender.send(device('04'.repeat(32)), content)).rejects.toThrow(/429/);
  });

  it('stays off, without failing, when the key file is missing or is not a .p8 key', async () => {
    const warnings: string[] = [];
    const config = { keyId: 'K', teamId: 'T', topic: 'space.darkbeacon.app.dev' };
    expect(
      await loadApnsSender({ ...config, keyPath: '/nonexistent/AuthKey.p8' }, (m) => warnings.push(m)),
    ).toBe(null);
    const dir = mkdtempSync(join(tmpdir(), 'dbk-apns-'));
    writeFileSync(join(dir, 'bad.p8'), 'not a key');
    expect(await loadApnsSender({ ...config, keyPath: join(dir, 'bad.p8') }, (m) => warnings.push(m))).toBe(
      null,
    );
    expect(warnings).toHaveLength(2);
    expect(warnings.every((w) => w.startsWith('APNs off:'))).toBe(true);

    writeFileSync(join(dir, 'AuthKey.p8'), pem);
    const loaded = await loadApnsSender({ ...config, keyPath: join(dir, 'AuthKey.p8') }, (m) =>
      warnings.push(m),
    );
    expect(loaded).toBeInstanceOf(ApnsSender);
    loaded?.close();
  });
});
