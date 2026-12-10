import { describe, expect, it } from 'vitest';
import type { WebSocket } from 'ws';
import type { IncomingMessage } from 'node:http';
import { coalesceWrites, sameOrigin } from './realtime.gateway.js';

describe('coalesceWrites', () => {
  it('corks the TCP socket once per turn of the event loop and uncorks after it', async () => {
    const calls: string[] = [];
    const socket = { _socket: { cork: () => calls.push('cork'), uncork: () => calls.push('uncork') } };
    const flush = coalesceWrites(socket as unknown as WebSocket);
    flush();
    flush();
    flush();
    expect(calls).toEqual(['cork']);
    await new Promise((resolve) => setImmediate(resolve));
    expect(calls).toEqual(['cork', 'uncork']);
    flush();
    expect(calls).toEqual(['cork', 'uncork', 'cork']);
  });

  it('does nothing without a TCP socket', () => {
    expect(() => coalesceWrites({} as WebSocket)()).not.toThrow();
  });
});

describe('sameOrigin (WebSocket upgrade)', () => {
  const upgrade = (headers: Record<string, string>) => ({ headers }) as unknown as IncomingMessage;

  it('opens only for the public origin, scheme included, whatever Host says', () => {
    const PUBLIC = 'https://app.darkbeacon.space';
    expect(sameOrigin(upgrade({ origin: PUBLIC, host: 'app.darkbeacon.space' }), PUBLIC)).toBe(true);
    expect(sameOrigin(upgrade({ host: 'app.darkbeacon.space' }), PUBLIC)).toBe(true);
    expect(
      sameOrigin(upgrade({ origin: 'http://app.darkbeacon.space', host: 'app.darkbeacon.space' }), PUBLIC),
    ).toBe(false);
    expect(sameOrigin(upgrade({ origin: 'http://evil.example', host: 'evil.example' }), PUBLIC)).toBe(false);
    expect(sameOrigin(upgrade({ origin: 'null', host: 'app.darkbeacon.space' }), PUBLIC)).toBe(false);
  });
});
