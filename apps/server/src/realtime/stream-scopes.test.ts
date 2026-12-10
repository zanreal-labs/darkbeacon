import { afterEach, expect, it, vi } from 'vitest';
import type { Actor } from '@darkbeacon/core';
import { describeEachDialect } from '@darkbeacon/db/testing';
import type { ServerMessage } from '@darkbeacon/shared';
import { InProcessEventBus } from '../adapters/events/in-process-event-bus.js';
import { KyselyEventLog } from '../adapters/events/kysely-event-log.js';
import { RealtimeHub } from './realtime.hub.js';
import { RealtimeRegistry } from './realtime.registry.js';

/** Alice through a personal access token with these scopes. */
const viaKey = (scopes: string[]): Actor => ({
  kind: 'account',
  id: 'alice',
  instanceRole: 'user',
  grant: {
    credentialId: 'k1',
    name: 'k1',
    kind: 'pat',
    channel: 'api',
    scopes,
    readOnly: false,
    allMaps: null,
    maps: {},
  },
});

let hubs: RealtimeHub[] = [];
afterEach(() => {
  hubs.forEach((h) => h.close());
  hubs = [];
});

describeEachDialect('which streams a key may follow', (t) => {
  const setup = () => {
    const bus = new InProcessEventBus();
    const registry = new RealtimeRegistry();
    // Every kind lets Alice in: only the key's scopes decide here.
    registry.registerStream('map', { authorize: () => true });
    registry.registerStream('bell', { authorize: (actor, id) => actor?.id === id });
    registry.registerStream('import', { authorize: () => true });
    registry.registerStream('custom', { authorize: () => true });
    registry.registerStream('public', {
      authorize: () => true,
      view: { source: async () => 'map:m1', project: async (_id, event) => event },
    });
    const hub = new RealtimeHub({
      log: new KyselyEventLog(t.db, bus),
      bus,
      registry,
      database: t.db,
      onError: () => {},
    });
    hubs.push(hub);
    /** What a key with `scopes` gets for each stream: `subscribed`, or the error code. */
    return async (scopes: string[], streams: string[]) => {
      const messages: ServerMessage[] = [];
      const conn = hub.connect(
        async () => viaKey(scopes),
        (m) => messages.push(m),
      );
      for (const stream of streams) conn.receive(JSON.stringify({ op: 'subscribe', stream }));
      const answer = (stream: string) =>
        messages.find((m) => (m.op === 'subscribed' || m.op === 'error') && m.stream === stream);
      await vi.waitFor(() => expect(streams.every(answer)).toBe(true), { timeout: 2000, interval: 5 });
      return Object.fromEntries(
        streams.map((s) => {
          const m = answer(s)!;
          return [s, m.op === 'error' ? m.code : m.op];
        }),
      );
    };
  };

  it('needs account:read for the bell, refuses import and unknown kinds, and leaves public links open', async () => {
    const follow = setup();
    const streams = ['map:m1', 'bell:alice', 'import:job1', 'custom:1', 'public:tok'];
    expect(await follow(['map:m1:*'], streams)).toEqual({
      'map:m1': 'subscribed',
      'bell:alice': 'forbidden',
      'import:job1': 'forbidden',
      'custom:1': 'forbidden',
      'public:tok': 'subscribed',
    });
    expect(await follow(['account:read'], ['bell:alice', 'import:job1'])).toEqual({
      'bell:alice': 'subscribed',
      'import:job1': 'forbidden',
    });
  });
});
