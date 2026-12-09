import { afterEach, beforeEach, expect, it } from 'vitest';
import { describeEachDialect } from '@darkbeacon/db/testing';
import type { AuditPageDto, MapDto, MapSummaryDto, MeDto } from '@darkbeacon/shared';
import { SYSTEMS } from '../../adapters/mapping/testing.js';
import { startTestApp, type TestApp } from '../../test-support/test-app.js';

describeEachDialect('instance admins view any map read-only', (t) => {
  let s: TestApp;

  beforeEach(async () => {
    s = await startTestApp(t.db, {}, { DEMO_MODE: 'true' });
  });
  afterEach(async () => {
    await s.close();
  });

  const signUp = async (name: string): Promise<string> => {
    const r = await s.call('POST', '/api/auth/dev', null, {
      name,
      character: { name: `${name} Main`, corporationId: 98000001, allianceId: 99000001 },
    });
    expect(r.status).toBe(200);
    return (r.body as MeDto).account.id;
  };

  const adminViews = async (admin: string, mapId: string) =>
    ((await s.call('GET', `/api/admin/audit?mapId=${mapId}`, admin)).body as AuditPageDto).entries.filter(
      (e) => e.type === 'admin.map_viewed',
    );

  it('lets an admin read a map without a rule, refuses every write, and records the open', async () => {
    const alice = await signUp('alice');
    const bob = await signUp('bob');
    const carol = await signUp('carol');
    const dave = await signUp('dave');
    const admin = `admin:${carol}`;

    const map = (await s.call('POST', '/api/maps', alice, { name: 'Home' })).body as MapDto;
    const m = `/api/maps/${map.id}`;
    await s.call('POST', `${m}/systems`, alice, { solarSystemId: SYSTEMS.c2 });
    // Dave holds a viewer rule: the control for what a viewer may write.
    expect(
      (
        await s.call('POST', `${m}/access-rules`, alice, {
          subjectKind: 'account',
          subjectId: dave,
          role: 'viewer',
        })
      ).status,
    ).toBe(201);

    // Someone without a rule and without the admin role still finds nothing.
    expect((await s.call('GET', '/api/maps/by-slug/home', bob)).status).toBe(404);
    expect((await s.call('GET', m, bob)).status).toBe(404);
    expect((await s.call('GET', `/api/streams/map:${map.id}/snapshot`, bob)).status).toBe(404);
    // An admin read under a plain user's name gets nothing either: the mark is the server's.
    expect((await s.call('GET', m, carol)).status).toBe(404);
    expect(await adminViews(admin, map.id)).toEqual([]);

    // The admin reads the map, marked as the admin view, with its contents.
    const bySlug = await s.call('GET', '/api/maps/by-slug/home', admin);
    expect(bySlug).toMatchObject({ status: 200, body: { id: map.id, adminView: true } });
    expect((await s.call('GET', m, admin)).body).toMatchObject({ adminView: true });
    const snapshot = await s.call('GET', `/api/streams/map:${map.id}/snapshot`, admin);
    expect(snapshot.status).toBe(200);
    expect(JSON.stringify(snapshot.body)).toContain(String(SYSTEMS.c2));
    // It does not join the admin's own list of maps.
    expect(
      ((await s.call('GET', '/api/maps', admin)).body as MapSummaryDto[]).map((x) => x.id),
    ).not.toContain(map.id);

    // Writes through the same session are refused: edits, pings, tracking, settings, preferences.
    const writes: Array<[string, string, unknown]> = [
      ['POST', `${m}/systems`, { solarSystemId: SYSTEMS.c1 }],
      ['PATCH', `${m}/systems/${SYSTEMS.c2}`, { tag: 'A' }],
      ['PATCH', m, { description: 'mine now' }],
      ['DELETE', m, undefined],
      ['POST', `${m}/pings`, { solarSystemId: SYSTEMS.c2 }],
      ['PUT', `${m}/tracking/me`, {}],
      ['PATCH', `${m}/preferences`, { viewport: null }],
      ['POST', `${m}/access-rules`, { subjectKind: 'account', subjectId: carol, role: 'admin' }],
    ];
    for (const [method, path, body] of writes) {
      const r = await s.call(method, path, admin, body);
      expect([403, 404], `${method} ${path} answered ${r.status}`).toContain(r.status);
    }
    // A viewer with a rule may change their own preferences: the refusal above is the admin view's.
    expect((await s.call('PATCH', `${m}/preferences`, dave, { viewport: null })).status).toBe(200);
    // Nothing the admin tried reached the map.
    const after = (await s.call('GET', m, alice)).body as MapDto;
    expect(after.description).toBeUndefined();
    expect((await s.call('GET', `${m}/access-rules`, alice)).body).toHaveLength(1);

    // One audit line for the open (many reads), naming the admin and the map.
    const views = await adminViews(admin, map.id);
    expect(views).toHaveLength(1);
    expect(views[0]).toMatchObject({
      mapId: map.id,
      actor: { accountId: carol },
      diff: { viewedMap: { after: 'Home' } },
    });
    expect(views[0]!.occurredAt).toBeGreaterThan(0);

    // The owner and the viewer with a rule are not on the admin view.
    expect((await s.call('GET', m, alice)).body).not.toHaveProperty('adminView');
    expect((await s.call('GET', m, `admin:${dave}`)).body).not.toHaveProperty('adminView');
    expect(await adminViews(admin, map.id)).toHaveLength(1);
  });
});
