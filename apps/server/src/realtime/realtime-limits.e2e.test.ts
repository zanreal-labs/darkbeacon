import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { describeEachDialect } from '@darkbeacon/db/testing';
import { LIMITS } from '../platform/rate-limiter.js';
import { startTestApp, type TestApp } from '../test-support/test-app.js';
import { WS_LIMITS } from './realtime.gateway.js';

describeEachDialect('WebSocket limits per address', (t) => {
  let s: TestApp;
  const open: WebSocket[] = [];

  beforeEach(async () => {
    s = await startTestApp(t.db);
  });
  afterEach(async () => {
    for (const socket of open.splice(0)) socket.terminate();
    await s.close();
  });

  /** A socket from `ip` (as a proxy on the host reports it); resolves once open, or with the close code. */
  const connect = (ip: string, headers: Record<string, string> = {}) =>
    new Promise<{ socket: WebSocket; closed: Promise<number> }>((resolve, reject) => {
      const socket = new WebSocket(`ws://${s.base}/ws`, { headers: { 'x-forwarded-for': ip, ...headers } });
      open.push(socket);
      const closed = new Promise<number>((done) => socket.once('close', (code) => done(code)));
      socket.once('open', () => resolve({ socket, closed }));
      socket.once('error', reject);
    });
  const reply = (socket: WebSocket) =>
    new Promise<{ op: string; code?: string }>((resolve) =>
      socket.once('message', (data) => resolve(JSON.parse(String(data)) as { op: string; code?: string })),
    );

  it('caps the open sockets of one address', async () => {
    const sockets = [];
    for (let i = 0; i < WS_LIMITS.perAddress; i++) sockets.push(await connect('198.51.100.70'));
    const over = await connect('198.51.100.70');
    expect(await over.closed).toBe(1013);
    // Another address is not affected, and a closed socket frees its place.
    const other = await connect('198.51.100.71');
    expect(other.socket.readyState).toBe(WebSocket.OPEN);
    sockets[0]!.socket.close();
    await sockets[0]!.closed;
    await vi.waitFor(async () => {
      const again = await connect('198.51.100.70');
      expect(again.socket.readyState).toBe(WebSocket.OPEN);
    });
  });

  it('closes a socket that floods messages', async () => {
    const { socket, closed } = await connect('198.51.100.72');
    for (let i = 0; i < WS_LIMITS.frameBurst * 2; i++)
      socket.send(JSON.stringify({ op: 'unsubscribe', stream: 'x' }));
    expect(await closed).toBe(1013);
  });

  it('counts invalid bearer tokens against the address, as HTTP does', async () => {
    for (let i = 0; i < LIMITS.authFailures; i++) {
      const { socket } = await connect('198.51.100.73', { authorization: `Bearer dbk_wsbad${i}` });
      const answer = reply(socket);
      socket.send(JSON.stringify({ op: 'subscribe', stream: 'instance' }));
      expect(await answer).toMatchObject({ op: 'error', code: 'unauthenticated' });
    }
    const locked = await connect('198.51.100.73', { authorization: 'Bearer dbk_wsbad-next' });
    expect(await locked.closed).toBe(1008);
    // The same bucket as HTTP: the address is refused there too.
    const http = await fetch(`http://${s.base}/api/maps`, {
      headers: { authorization: 'Bearer dbk_httpbad', 'x-forwarded-for': '198.51.100.73' },
    });
    expect(http.status).toBe(429);
  });
});
