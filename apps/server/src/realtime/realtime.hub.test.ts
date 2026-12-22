import { afterEach, expect, it, vi } from 'vitest';
import { AUDIT_STREAM, newEvent, type Actor } from '@darkbeacon/core';
import type { Database } from '@darkbeacon/db';
import { describeEachDialect } from '@darkbeacon/db/testing';
import type { ServerMessage, SystemIntelDto } from '@darkbeacon/shared';
import { InProcessEventBus } from '../adapters/events/in-process-event-bus.js';
import { KyselyEventLog } from '../adapters/events/kysely-event-log.js';
import { RealtimeHub } from './realtime.hub.js';
import { RealtimeRegistry } from './realtime.registry.js';

const alice: Actor = { kind: 'account', id: 'alice', instanceRole: 'user' };
const system = { kind: 'system', id: 'test' } as const;

/** Alice through a personal access token with these scopes. */
const viaKey = (credentialId: string, scopes: string[]): Actor => ({
  ...alice,
  kind: 'account',
  grant: {
    credentialId,
    name: credentialId,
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

function setup(database: Database, maxReplay = 1000, maxSubscriptions = 50) {
  const bus = new InProcessEventBus();
  const log = new KyselyEventLog(database, bus);
  const registry = new RealtimeRegistry();
  const allowed = { value: true };
  registry.registerStream('map', { authorize: (actor) => allowed.value && actor?.id === 'alice' });
  registry.registerSnapshot('map', async (mapId) => ({ map: { id: mapId } }));
  registry.registerSnapshot('map', async () => ({ systems: [1, 2] }));
  const hub = new RealtimeHub({
    log,
    bus,
    registry,
    database,
    maxReplay,
    maxSubscriptions,
    onError: () => {},
  });
  hubs.push(hub);

  const connect = (actor: Actor | null = alice) => {
    const messages: ServerMessage[] = [];
    const who = { actor, ended: false };
    const conn = hub.connect(
      async () => who.actor,
      (m) => messages.push(m),
      () => (who.ended = true),
    );
    const send = (m: unknown) => conn.receive(JSON.stringify(m));
    const until = (predicate: (m: ServerMessage[]) => boolean) =>
      vi.waitFor(() => expect(predicate(messages)).toBe(true), { timeout: 2000, interval: 5 });
    return { messages, send, until, who, close: () => conn.close() };
  };
  const append = (stream: string, type = 'system.added') =>
    log.append([newEvent({ stream, type, actor: system, data: { type }, occurredAt: Date.now() })]);
  const seqs = (messages: ServerMessage[]) =>
    messages.flatMap((m) => (m.op === 'event' ? [m.event.seq] : []));
  const accountChanged = (accountId: string) =>
    log.append([
      newEvent({
        stream: 'instance',
        type: 'access.account_changed',
        actor: system,
        data: { accountId },
        occurredAt: Date.now(),
      }),
    ]);
  return { hub, log, connect, append, seqs, allowed, accountChanged };
}

describeEachDialect('RealtimeHub', (t) => {
  it('sends a merged snapshot without sinceSeq, then live events', async () => {
    const { connect, append, seqs } = setup(t.db);
    await append('map:m1');
    await append('map:m1');
    const c = connect();
    c.send({ op: 'subscribe', stream: 'map:m1' });
    await c.until((m) => m.some((x) => x.op === 'subscribed'));
    expect(c.messages).toEqual([
      { op: 'snapshot', stream: 'map:m1', seq: 2, data: { map: { id: 'm1' }, systems: [1, 2] } },
      { op: 'subscribed', stream: 'map:m1', seq: 2, mode: 'snapshot' },
    ]);
    await append('map:m1');
    await append('map:other');
    await c.until((m) => seqs(m).length === 1);
    expect(seqs(c.messages)).toEqual([3]);
  });

  it('replays what the client missed, then continues live without gaps or duplicates', async () => {
    const { connect, append, seqs } = setup(t.db);
    for (let i = 0; i < 5; i++) await append('map:m1');
    const c = connect();
    c.send({ op: 'subscribe', stream: 'map:m1', sinceSeq: 2 });
    // Events committed while the replay runs must neither be lost nor duplicated.
    await Promise.all([append('map:m1'), append('map:m1')]);
    await c.until((m) => seqs(m).length === 5);
    expect(seqs(c.messages)).toEqual([3, 4, 5, 6, 7]);
    expect(c.messages.find((m) => m.op === 'subscribed')).toMatchObject({ mode: 'replay' });
    expect(c.messages.some((m) => m.op === 'snapshot')).toBe(false);
  });

  it('falls back to a snapshot when the gap is too large or pruned', async () => {
    const { connect, append, log } = setup(t.db, 3);
    for (let i = 0; i < 5; i++) await append('map:m1');
    const tooFar = connect();
    tooFar.send({ op: 'subscribe', stream: 'map:m1', sinceSeq: 1 });
    await tooFar.until((m) => m.some((x) => x.op === 'subscribed'));
    expect(tooFar.messages[0]).toMatchObject({ op: 'snapshot', seq: 5 });

    await log.prune(Date.now() + 1000);
    const pruned = connect();
    pruned.send({ op: 'subscribe', stream: 'map:m1', sinceSeq: 4 });
    await pruned.until((m) => m.some((x) => x.op === 'subscribed'));
    expect(pruned.messages[0]).toMatchObject({ op: 'snapshot', seq: 5 });

    const current = connect();
    current.send({ op: 'subscribe', stream: 'map:m1', sinceSeq: 5 });
    await current.until((m) => m.some((x) => x.op === 'subscribed'));
    expect(current.messages).toEqual([{ op: 'subscribed', stream: 'map:m1', seq: 5, mode: 'replay' }]);
  });

  it('rejects bad messages, unknown streams and unauthorized actors', async () => {
    const { connect } = setup(t.db);
    const anon = connect(null);
    anon.send({ op: 'subscribe', stream: 'map:m1' });
    anon.send({ op: 'subscribe', stream: 'nope:1' });
    anon.send({ op: 'what' });
    anon.send({ op: 'ping' });
    await anon.until((m) => m.length === 4);
    expect(anon.messages.map((m) => (m.op === 'error' ? m.code : m.op))).toEqual([
      'unauthenticated',
      'unknown_stream',
      'bad_request',
      'pong',
    ]);
  });

  it('drops a subscription when access is revoked', async () => {
    const { connect, append, seqs, allowed } = setup(t.db);
    const c = connect();
    c.send({ op: 'subscribe', stream: 'map:m1', sinceSeq: 0 });
    await c.until((m) => m.some((x) => x.op === 'subscribed'));
    allowed.value = false;
    await append('map:m1', 'access.rule_removed');
    await c.until((m) => m.some((x) => x.op === 'error'));
    await append('map:m1');
    await new Promise((r) => setTimeout(r, 20));
    expect(seqs(c.messages)).toEqual([1]);
    expect(c.messages.at(-1)).toMatchObject({ op: 'error', stream: 'map:m1', code: 'forbidden' });
  });

  it('stops sending after unsubscribe', async () => {
    const { connect, append, seqs } = setup(t.db);
    const c = connect();
    c.send({ op: 'subscribe', stream: 'map:m1', sinceSeq: 0 });
    await c.until((m) => m.some((x) => x.op === 'subscribed'));
    c.send({ op: 'unsubscribe', stream: 'map:m1' });
    await c.until((m) => m.some((x) => x.op === 'unsubscribed'));
    await append('map:m1');
    await new Promise((r) => setTimeout(r, 20));
    expect(seqs(c.messages)).toEqual([]);
  });

  it('limits how many streams one connection follows', async () => {
    const { connect } = setup(t.db, 1000, 2);
    const c = connect();
    for (const stream of ['map:m1', 'map:m2', 'map:m1', 'map:m3'])
      c.send({ op: 'subscribe', stream, sinceSeq: 0 });
    // Subscribing to a followed stream again does not count twice.
    await c.until(
      (m) => m.filter((x) => x.op === 'subscribed').length === 2 && m.some((x) => x.op === 'error'),
    );
    expect(c.messages.find((m) => m.op === 'error')).toMatchObject({
      stream: 'map:m3',
      code: 'bad_request',
      message: 'Too many subscriptions',
    });
  });

  it('re-checks only the connections of an account whose access changed', async () => {
    const { connect, allowed, accountChanged, seqs, append } = setup(t.db);
    const c = connect();
    c.send({ op: 'subscribe', stream: 'map:m1', sinceSeq: 0 });
    await c.until((m) => m.some((x) => x.op === 'subscribed'));
    allowed.value = false;
    await accountChanged('bob');
    await append('map:m1');
    await c.until((m) => seqs(m).length === 1);
    expect(c.messages.some((m) => m.op === 'error')).toBe(false);

    await accountChanged('alice');
    await c.until((m) => m.some((x) => x.op === 'error'));
    expect(c.messages.at(-1)).toMatchObject({ op: 'error', stream: 'map:m1', code: 'forbidden' });
  });

  it('closes a connection whose session ended', async () => {
    const { connect, accountChanged, append, seqs } = setup(t.db);
    const c = connect();
    c.send({ op: 'subscribe', stream: 'map:m1', sinceSeq: 0 });
    await c.until((m) => m.some((x) => x.op === 'subscribed'));
    c.who.actor = null;
    await accountChanged('alice');
    await vi.waitFor(() => expect(c.who.ended).toBe(true));
    await append('map:m1');
    await new Promise((r) => setTimeout(r, 20));
    expect(seqs(c.messages)).toEqual([]);
  });

  it('checks the actor again on every subscribe, so a revoked or narrowed key follows nothing more', async () => {
    const { connect } = setup(t.db);
    const c = connect(viaKey('k1', ['map:m1:*', 'map:m2:*']));
    c.send({ op: 'subscribe', stream: 'map:m1' });
    await c.until((m) => m.some((x) => x.op === 'subscribed'));
    // Narrowed to m1 only: the next subscribe is refused although the socket opened with m2.
    c.who.actor = viaKey('k1', ['map:m1:*']);
    c.send({ op: 'subscribe', stream: 'map:m2', sinceSeq: 0 });
    await c.until((m) => m.some((x) => x.op === 'error'));
    expect(c.messages.at(-1)).toMatchObject({ op: 'error', stream: 'map:m2', code: 'forbidden' });
    // Revoked: the socket closes instead of answering with a snapshot or a replay.
    c.who.actor = null;
    c.send({ op: 'subscribe', stream: 'map:m1', sinceSeq: 0 });
    await vi.waitFor(() => expect(c.who.ended).toBe(true));
    expect(c.messages.filter((m) => m.op === 'snapshot' || m.op === 'subscribed')).toHaveLength(2);
  });

  it('re-checks the connections of a key at once when the key is revoked, rotated or changed', async () => {
    const { connect, log, append, seqs } = setup(t.db);
    const revoked = connect(viaKey('k1', ['map:m1:*']));
    const other = connect(viaKey('k2', ['map:m1:*']));
    for (const c of [revoked, other]) c.send({ op: 'subscribe', stream: 'map:m1', sinceSeq: 0 });
    await revoked.until((m) => m.some((x) => x.op === 'subscribed'));
    await other.until((m) => m.some((x) => x.op === 'subscribed'));
    // Neither key resolves any more, but only k1's change was announced.
    revoked.who.actor = null;
    other.who.actor = null;
    await log.append([
      newEvent({
        stream: AUDIT_STREAM,
        type: 'api_key.revoked',
        actor: system,
        data: { id: 'k1', name: 'k1', kind: 'pat', ownerAccountId: 'alice' },
        occurredAt: Date.now(),
      }),
    ]);
    await vi.waitFor(() => expect(revoked.who.ended).toBe(true));
    await append('map:m1');
    await other.until((m) => seqs(m).length === 1);
    expect(other.who.ended).toBe(false);
    expect(seqs(revoked.messages)).toEqual([]);
  });

  it('re-checks every connection on the timer, also without an event', async () => {
    const { hub, connect, allowed } = setup(t.db);
    const c = connect();
    c.send({ op: 'subscribe', stream: 'map:m1', sinceSeq: 0 });
    await c.until((m) => m.some((x) => x.op === 'subscribed'));
    allowed.value = false;
    hub.recheckAll();
    await c.until((m) => m.some((x) => x.op === 'error'));
    expect(c.messages.at(-1)).toMatchObject({ code: 'forbidden' });
  });

  it('sends ephemeral intel to the stream and its views, each under its own name', async () => {
    const { hub, connect } = setup(t.db);
    const registry = (hub as unknown as { options: { registry: RealtimeRegistry } }).options.registry;
    registry.registerStream('public', {
      authorize: () => true,
      view: { source: async () => 'map:m1', project: async (_id, event) => event },
    });
    const member = connect();
    const visitor = connect(null);
    member.send({ op: 'subscribe', stream: 'map:m1' });
    visitor.send({ op: 'subscribe', stream: 'public:tok' });
    await member.until((m) => m.some((x) => x.op === 'subscribed'));
    await visitor.until((m) => m.some((x) => x.op === 'subscribed'));
    expect(hub.followed('map')).toEqual(['m1']);
    hub.broadcast('map:m1', { op: 'intel', stream: 'map:m1', systems: [] });
    expect(member.messages.at(-1)).toEqual({ op: 'intel', stream: 'map:m1', systems: [] });
    // The public view never learns the map's stream name.
    expect(visitor.messages.at(-1)).toEqual({ op: 'intel', stream: 'public:tok', systems: [] });
    // What people wrote in chat is for the map's own people only.
    const report = { id: 'r', channel: 'Intel', author: 'A', text: 'x', time: 1, systems: [], clear: false };
    hub.broadcastToMembers('map:m1', { op: 'report', stream: 'map:m1', report });
    expect(member.messages.at(-1)).toMatchObject({ op: 'report' });
    expect(visitor.messages.at(-1)).toMatchObject({ op: 'intel' });
  });

  it('lets a view narrow ephemeral intel to the systems it shows', async () => {
    const { hub, connect } = setup(t.db);
    const registry = (hub as unknown as { options: { registry: RealtimeRegistry } }).options.registry;
    // A public link of a merged map shows its own systems only (31000001 here).
    registry.registerStream('public', {
      authorize: () => true,
      view: {
        source: async () => 'map:m1',
        project: async (_id, event) => event,
        intel: async (_id, systems) => {
          const own = systems.filter((s) => s.solarSystemId === 31000001);
          return own.length > 0 ? own : null;
        },
      },
    });
    const member = connect();
    const visitor = connect(null);
    member.send({ op: 'subscribe', stream: 'map:m1' });
    visitor.send({ op: 'subscribe', stream: 'public:tok' });
    await member.until((m) => m.some((x) => x.op === 'subscribed'));
    await visitor.until((m) => m.some((x) => x.op === 'subscribed'));
    const intel = (solarSystemId: number) =>
      ({ solarSystemId, sovereignty: null }) as unknown as SystemIntelDto;
    // Only merged systems: the members hear of them, the public view hears nothing.
    hub.broadcast('map:m1', { op: 'intel', stream: 'map:m1', systems: [intel(31000002)] });
    hub.broadcast('map:m1', { op: 'intel', stream: 'map:m1', systems: [intel(31000001), intel(31000002)] });
    await visitor.until((m) => m.some((x) => x.op === 'intel'));
    expect(member.messages.filter((x) => x.op === 'intel')).toHaveLength(2);
    const seen = visitor.messages.filter((x) => x.op === 'intel');
    expect(seen).toEqual([{ op: 'intel', stream: 'public:tok', systems: [intel(31000001)] }]);
  });
});
