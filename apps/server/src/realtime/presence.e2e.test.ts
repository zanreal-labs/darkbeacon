import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { describeEachDialect } from '@darkbeacon/db/testing';
import type { MapDto, MeDto, PresenceSettingsDto, ServerMessage } from '@darkbeacon/shared';
import WebSocket from 'ws';
import { createApp } from '../app.js';
import { parseEnv } from '../config/config.js';

type PresenceMessage = Extract<ServerMessage, { op: 'presence' }>;

describeEachDialect('presence over /ws', (t) => {
  let app: NestFastifyApplication;
  let base: string;
  const sockets: WebSocket[] = [];

  beforeEach(async () => {
    const config = {
      ...parseEnv({ NODE_ENV: 'test', PUBLIC_URL: 'http://dbk.test', DEMO_MODE: 'true' }),
      secretKey: 's'.repeat(32),
    };
    app = await createApp(config, { database: t.db, logger: false });
    await app.listen({ port: 0, host: '127.0.0.1' });
    base = `127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    for (const socket of sockets.splice(0)) socket.close();
    await app.close();
  });

  const signIn = async (name: string) => {
    const response = await fetch(`http://${base}/api/auth/dev`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name, character: { name: `${name} Main` } }),
    });
    const cookie = response.headers
      .getSetCookie()
      .map((c) => c.split('; ')[0])
      .join('; ');
    const me = (await response.json()) as MeDto;
    const call = async <T>(method: string, path: string, json?: unknown): Promise<T> => {
      const r = await fetch(`http://${base}${path}`, {
        method,
        headers: { cookie, ...(json === undefined ? {} : { 'content-type': 'application/json' }) },
        ...(json === undefined ? {} : { body: JSON.stringify(json) }),
      });
      expect(r.status, `${method} ${path}`).toBeLessThan(300);
      return (await r.json()) as T;
    };
    await call('PUT', '/api/accounts/me/main-character', { characterId: me.characters[0]!.id });
    return { me, cookie, call };
  };

  const open = async (cookie: string, stream: string) => {
    const socket = new WebSocket(`ws://${base}/ws`, { headers: { cookie } });
    sockets.push(socket);
    const messages: ServerMessage[] = [];
    socket.on('message', (raw) => messages.push(JSON.parse(String(raw)) as ServerMessage));
    await new Promise((resolve) => socket.once('open', resolve));
    socket.send(JSON.stringify({ op: 'subscribe', stream }));
    await vi.waitFor(() => expect(messages.some((m) => m.op === 'subscribed')).toBe(true));
    const presence = () => messages.filter((m): m is PresenceMessage => m.op === 'presence');
    const send = (state: unknown) => socket.send(JSON.stringify({ op: 'presence', stream, state }));
    return { socket, messages, presence, send };
  };

  it('two people on one map see each other, their cursors and what they edit', async () => {
    const alice = await signIn('alice');
    const bob = await signIn('bob');
    const map = await alice.call<MapDto>('POST', '/api/maps', { name: 'Chain' });
    await alice.call('POST', `/api/maps/${map.id}/access-rules`, {
      subjectKind: 'account',
      subjectId: bob.me.account.id,
      role: 'member',
    });
    expect(await bob.call<PresenceSettingsDto>('GET', '/api/accounts/me/presence')).toEqual({
      shareCursor: true,
      showOthers: true,
    });

    const stream = `map:${map.id}`;
    const a = await open(alice.cookie, stream);
    const b = await open(bob.cookie, stream);
    a.send({});
    // Alice is in the room before Bob joins, so Bob's first list has her (no race between joins).
    await vi.waitFor(() => expect(a.presence().length).toBeGreaterThan(0));
    b.send({
      cursor: { x: 100, y: 50 },
      editing: { kind: 'system', id: '31000005', field: 'status' },
      activity: { verb: 'editing', target: { kind: 'system', id: '31000005' }, label: 'ABC-123' },
    });

    await vi.waitFor(() =>
      expect(b.presence()[0]).toMatchObject({
        full: true,
        peers: [{ name: 'alice', characterName: 'alice Main' }],
      }),
    );
    await vi.waitFor(() =>
      expect(a.presence().flatMap((p) => p.peers)).toContainEqual(
        expect.objectContaining({
          name: 'bob',
          characterName: 'bob Main',
          cursor: { x: 100, y: 50 },
          activity: { verb: 'editing', target: { kind: 'system', id: '31000005' }, label: 'ABC-123' },
          editing: { kind: 'system', id: '31000005', field: 'status' },
        }),
      ),
    );

    // Bob stops sharing his cursor (a setting kept on the server): Alice's view follows at once.
    expect(
      await bob.call<PresenceSettingsDto>('PUT', '/api/accounts/me/presence', { shareCursor: false }),
    ).toEqual({
      shareCursor: false,
      showOthers: true,
    });
    await vi.waitFor(() =>
      expect(a.presence().at(-1)!.peers).toContainEqual(
        expect.objectContaining({ name: 'bob', cursor: null }),
      ),
    );

    // Bob closes his tab: Alice sees him leave. Nothing about presence reached the event log.
    const bobKey = a
      .presence()
      .flatMap((p) => p.peers)
      .find((p) => p.name === 'bob')!.key;
    b.socket.close();
    await vi.waitFor(() => expect(a.presence().some((p) => p.left.includes(bobKey))).toBe(true));
    const types = await t.db
      .db<{ event_log: { type: string } }>()
      .selectFrom('event_log')
      .select('type')
      .execute();
    expect(types.some((r) => r.type.startsWith('presence'))).toBe(false);
  });
  it('a viewer is seen on the map but never says what they change, and labels are a known set (RT-6)', async () => {
    const alice = await signIn('alice');
    const vera = await signIn('vera');
    const mike = await signIn('mike');
    const map = await alice.call<MapDto>('POST', '/api/maps', { name: 'Chain' });
    for (const [who, role] of [
      [vera, 'viewer'],
      [mike, 'member'],
    ] as const)
      await alice.call('POST', `/api/maps/${map.id}/access-rules`, {
        subjectKind: 'account',
        subjectId: who.me.account.id,
        role,
      });
    const stream = `map:${map.id}`;
    const a = await open(alice.cookie, stream);
    const v = await open(vera.cookie, stream);
    const m = await open(mike.cookie, stream);
    a.send({});
    await vi.waitFor(() => expect(a.presence().length).toBeGreaterThan(0));
    v.send({
      cursor: { x: 100, y: 50 },
      editing: { kind: 'system', id: '31000005', field: 'status' },
      activity: { verb: 'editing', target: { kind: 'system', id: '31000005' }, label: 'ABC-123' },
    });
    // A member's free text after the verb is dropped; what they change still shows.
    m.send({
      activity: { verb: 'editing', target: { kind: 'system', id: '31000005' }, label: 'fleet is leaving' },
    });
    const peer = (name: string) =>
      a
        .presence()
        .flatMap((p) => p.peers)
        .filter((p) => p.name === name)
        .at(-1);
    await vi.waitFor(() => expect(peer('vera')).toBeTruthy());
    await vi.waitFor(() =>
      expect(peer('mike')).toMatchObject({
        activity: { verb: 'editing', target: { kind: 'system', id: '31000005' } },
      }),
    );
    expect(peer('mike')!.activity).not.toHaveProperty('label');
    expect(peer('vera')).toMatchObject({ activity: null, editing: null, cursor: null });
    expect(
      a
        .presence()
        .flatMap((p) => p.peers)
        .some((p) => p.name === 'vera' && (p.activity || p.editing || p.cursor)),
    ).toBe(false);
  });

  it('an instance admin without a rule follows a map read-only: updates in, no presence out', async () => {
    // The first account is the instance owner; Bob makes a map and gives her no rule.
    const owner = await signIn('owner');
    const bob = await signIn('bob');
    const zed = await signIn('zed');
    expect(owner.me.account.instanceRole).toBe('owner');
    const map = await bob.call<MapDto>('POST', '/api/maps', { name: 'Private chain' });
    const stream = `map:${map.id}`;

    // A plain user without a rule cannot follow it.
    const refused = new WebSocket(`ws://${base}/ws`, { headers: { cookie: zed.cookie } });
    sockets.push(refused);
    const refusals: ServerMessage[] = [];
    refused.on('message', (raw) => refusals.push(JSON.parse(String(raw)) as ServerMessage));
    await new Promise((resolve) => refused.once('open', resolve));
    refused.send(JSON.stringify({ op: 'subscribe', stream }));
    await vi.waitFor(() => expect(refusals.some((m) => m.op === 'error')).toBe(true));
    expect(refusals.some((m) => m.op === 'subscribed')).toBe(false);

    const b = await open(bob.cookie, stream);
    const o = await open(owner.cookie, stream);
    b.send({});
    await vi.waitFor(() => expect(b.presence().length).toBeGreaterThan(0));
    // The admin sends a cursor: nobody sees her, and she is never in the room.
    o.send({ cursor: { x: 1, y: 2 } });
    await bob.call('PATCH', `/api/maps/${map.id}`, { description: 'Staging' });
    // She receives the map's updates like any follower.
    await vi.waitFor(() =>
      expect(o.messages.some((m) => m.op === 'event' && m.event.type.startsWith('map.'))).toBe(true),
    );
    expect(
      b
        .presence()
        .flatMap((p) => p.peers)
        .some((p) => p.name === 'owner'),
    ).toBe(false);
    expect(o.presence()).toEqual([]);
  });
});
