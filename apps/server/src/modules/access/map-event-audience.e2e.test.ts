import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { describeEachDialect } from '@darkbeacon/db/testing';
import type { AuditPageDto, EventsPageDto, MapDto, ServerMessage } from '@darkbeacon/shared';
import WebSocket from 'ws';
import { SYSTEMS } from '../../adapters/mapping/testing.js';
import { startTestApp, type TestApp } from '../../test-support/test-app.js';

const RESTRICTED = /^(access\.rule_|access\.public_link_|map\.share\.|routes\.watch_)/;

describeEachDialect('map events only some followers get', (t) => {
  let s: TestApp;
  const sockets: WebSocket[] = [];

  beforeEach(async () => {
    s = await startTestApp(t.db);
  });
  afterEach(async () => {
    for (const socket of sockets.splice(0)) socket.close();
    await s.close();
  });

  const ok = async (method: string, path: string, user: string, body?: unknown) => {
    const r = await s.call(method, path, user, body);
    expect(r.status, `${method} ${path}: ${JSON.stringify(r.body)}`).toBeLessThan(300);
    return r.body;
  };
  const logTypes = async (mapId: string, user: string) =>
    ((await ok('GET', `/api/maps/${mapId}/events?sinceSeq=0&limit=1000`, user)) as EventsPageDto).events.map(
      (e) => e.type,
    );
  const historyTypes = async (mapId: string, user: string) =>
    ((await ok('GET', `/api/maps/${mapId}/history?limit=200`, user)) as AuditPageDto).entries.map(
      (e) => e.type,
    );
  const follow = async (user: string, stream: string) => {
    const socket = new WebSocket(`ws://${s.base}/ws`, { headers: { 'x-test-actor': user } });
    sockets.push(socket);
    const messages: ServerMessage[] = [];
    socket.on('message', (raw) => messages.push(JSON.parse(String(raw)) as ServerMessage));
    await new Promise((resolve) => socket.once('open', resolve));
    socket.send(JSON.stringify({ op: 'subscribe', stream }));
    await vi.waitFor(() => expect(messages.some((m) => m.op === 'subscribed')).toBe(true));
    return () => messages.flatMap((m) => (m.op === 'event' ? [m.event.type] : []));
  };

  it('keeps access rules, shares and others’ route alerts to those who may read them over REST', async () => {
    const map = (await ok('POST', '/api/maps', 'alice', { name: 'Home' })) as MapDto;
    const other = (await ok('POST', '/api/maps', 'alice', { name: 'Staging' })) as MapDto;
    for (const [who, role] of [
      ['bob', 'viewer'],
      ['carol', 'member'],
      ['dave', 'manager'],
    ])
      await ok('POST', `/api/maps/${map.id}/access-rules`, 'alice', {
        subjectKind: 'account',
        subjectId: who,
        role,
      });
    await ok('POST', `/api/maps/${map.id}/route-watches`, 'carol', {
      solarSystemId: SYSTEMS.jita,
      maxJumps: 5,
      mode: 'shortest',
    });
    await ok('POST', `/api/maps/${map.id}/shares`, 'alice', { targetMapId: other.id, level: 'read' });
    await ok('POST', `/api/maps/${map.id}/systems`, 'alice', { solarSystemId: SYSTEMS.c2 });

    // REST already says no to the viewer and the member.
    expect((await s.call('GET', `/api/maps/${map.id}/access-rules`, 'bob')).status).toBe(403);
    expect((await s.call('GET', `/api/maps/${map.id}/shares`, 'dave')).status).toBe(403);

    // The viewer: the map's own changes, none of the rules, shares or alerts.
    for (const types of [await logTypes(map.id, 'bob'), await historyTypes(map.id, 'bob')]) {
      expect(types).toContain('system.added');
      expect(types.filter((type) => RESTRICTED.test(type))).toEqual([]);
    }
    // The member: their own route alert, no rules or shares.
    for (const types of [await logTypes(map.id, 'carol'), await historyTypes(map.id, 'carol')])
      expect(types.filter((type) => RESTRICTED.test(type))).toEqual(['routes.watch_added']);
    // The manager: the rules (as GET …/access-rules), not shares or someone else's alert.
    for (const types of [await logTypes(map.id, 'dave'), await historyTypes(map.id, 'dave')]) {
      const restricted = types.filter((type) => RESTRICTED.test(type));
      expect(restricted.length).toBeGreaterThan(0);
      expect(restricted.every((type) => type === 'access.rule_added')).toBe(true);
    }
    // The admin: everything.
    const all = await logTypes(map.id, 'alice');
    for (const type of ['access.rule_added', 'map.share.offered', 'map.share.accepted', 'routes.watch_added'])
      expect(all).toContain(type);
    const exported = (await ok('GET', `/api/maps/${map.id}/history/export?format=json`, 'bob')) as Array<{
      type: string;
    }>;
    expect(exported.filter((e) => RESTRICTED.test(e.type))).toEqual([]);

    // Live: the viewer is not told about a new rule; the manager is.
    const bobSees = await follow('bob', `map:${map.id}`);
    const daveSees = await follow('dave', `map:${map.id}`);
    await ok('POST', `/api/maps/${map.id}/access-rules`, 'alice', {
      subjectKind: 'corporation',
      subjectId: '98000555',
      role: 'manager',
    });
    await ok('POST', `/api/maps/${map.id}/systems`, 'alice', { solarSystemId: SYSTEMS.c5 });
    await vi.waitFor(() => expect(bobSees()).toContain('system.added'));
    await vi.waitFor(() => expect(daveSees()).toContain('system.added'));
    expect(bobSees()).not.toContain('access.rule_added');
    expect(daveSees()).toContain('access.rule_added');
  });
});
