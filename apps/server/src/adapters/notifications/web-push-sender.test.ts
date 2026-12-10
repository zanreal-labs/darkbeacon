import { createECDH, randomBytes } from 'node:crypto';
import { createServer, type Server, type Socket } from 'node:net';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PushSubscription } from '@darkbeacon/notifications';
import { makeVapidKeys, WebPushSender } from './web-push-sender.js';

/** A browser's subscription keys, real enough for web-push to encrypt a payload. */
function subscription(endpoint: string): PushSubscription {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return {
    accountId: 'alice',
    endpoint,
    p256dh: ecdh.getPublicKey().toString('base64url'),
    auth: randomBytes(16).toString('base64url'),
  };
}

describe('WebPushSender', () => {
  let server: Server;
  let port: number;
  let connections: number;
  const sockets = new Set<Socket>();

  beforeEach(async () => {
    connections = 0;
    // Accepts connections and never answers, like a blackhole or a port that does not speak TLS.
    server = createServer((socket) => {
      connections += 1;
      sockets.add(socket);
      socket.on('error', () => {});
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as AddressInfo).port;
  });

  afterEach(async () => {
    for (const socket of sockets) socket.destroy();
    sockets.clear();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('never connects to an endpoint that is not https or is a private address, and forgets it', async () => {
    const sender = new WebPushSender(makeVapidKeys(), 'https://darkbeacon.test');
    expect(await sender.send(subscription(`http://127.0.0.1:${port}/x`), '{}')).toBe('gone');
    expect(await sender.send(subscription(`https://127.0.0.1:${port}/x`), '{}')).toBe('gone');
    expect(await sender.send(subscription(`https://[::1]:${port}/x`), '{}')).toBe('gone');
    expect(await sender.send(subscription(`https://169.254.169.254/latest/x`), '{}')).toBe('gone');
    expect(connections).toBe(0);
  });

  it('refuses a name that resolves to a private address, in the lookup the connection uses', async () => {
    const sender = new WebPushSender(makeVapidKeys(), 'https://darkbeacon.test');
    await expect(sender.send(subscription(`https://localhost:${port}/x`), '{}')).rejects.toThrow(
      /private or local address/,
    );
    expect(connections).toBe(0);
  });

  it('gives up on a push service that does not answer', async () => {
    const sender = new WebPushSender(makeVapidKeys(), 'https://darkbeacon.test', {
      timeoutMs: 200,
      allowPrivate: true,
    });
    const started = Date.now();
    await expect(sender.send(subscription(`https://127.0.0.1:${port}/x`), '{}')).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(connections).toBe(1);
  });
});
