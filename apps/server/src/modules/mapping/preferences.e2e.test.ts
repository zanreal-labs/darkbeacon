import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { mapStream, type EventLog } from '@darkbeacon/core';
import { json } from '@darkbeacon/db';
import { describeEachDialect } from '@darkbeacon/db/testing';
import type { MapDto, MapPreferencesDto } from '@darkbeacon/shared';
import type { MapPreferenceTables } from '../../adapters/mapping/kysely-preferences.js';
import { EVENT_LOG } from '../../platform/tokens.js';
import { MapUseCases } from '@darkbeacon/mapping';
import { createApp } from '../../app.js';
import { parseEnv } from '../../config/config.js';
import { ActorResolverRegistry } from '../../platform/actor.js';

describeEachDialect('map preferences and bookmark templates over HTTP', (t) => {
  let app: NestFastifyApplication;
  let base: string;

  const call = async (method: string, path: string, user: string | null, body?: unknown) => {
    const response = await fetch(`http://${base}${path}`, {
      method,
      headers: {
        ...(user ? { 'x-test-actor': user } : {}),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, body: text ? (JSON.parse(text) as unknown) : null };
  };

  beforeEach(async () => {
    const config = { ...parseEnv({ NODE_ENV: 'test' }), secretKey: 'x'.repeat(32) };
    app = await createApp(config, { database: t.db, logger: false });
    app.get(ActorResolverRegistry).use(async (req) => {
      const match = /^(\w+)$/.exec(String(req.headers['x-test-actor'] ?? ''));
      return match ? { kind: 'account', id: match[1]!, instanceRole: 'user' } : null;
    });
    await app.listen({ port: 0, host: '127.0.0.1' });
    base = `127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    await app.close();
  });

  it('keeps each account its own viewport and template, private to it', async () => {
    const map = (await call('POST', '/api/maps', 'alice', { name: 'Chain' })).body as MapDto;
    const path = `/api/maps/${map.id}/preferences`;

    expect((await call('GET', path, 'alice')).body).toEqual({
      viewport: null,
      bookmarkTemplate: null,
      bookmarkOrder: null,
      homeSystemId: null,
      siteChecks: [],
      updatedAt: 0,
    });
    const saved = await call('PATCH', path, 'alice', { viewport: { x: -120.5, y: 40, zoom: 0.9 } });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ viewport: { x: -120.5, y: 40, zoom: 0.9 }, bookmarkTemplate: null });

    // A partial update keeps the rest.
    await call('PATCH', path, 'alice', { bookmarkTemplate: '{chainIndex} {sig}' });
    const read = (await call('GET', path, 'alice')).body as MapPreferencesDto;
    expect(read).toMatchObject({
      viewport: { x: -120.5, y: 40, zoom: 0.9 },
      bookmarkTemplate: '{chainIndex} {sig}',
    });
    expect(read.updatedAt).toBeGreaterThan(0);

    expect(await call('PATCH', path, 'alice', { bookmarkTemplate: '{nope}' })).toMatchObject({
      status: 400,
      body: { error: { code: 'validation' } },
    });
    expect(await call('PATCH', path, 'alice', { viewport: { x: 0, y: 0, zoom: 99 } })).toMatchObject({
      status: 400,
    });
    // Someone who cannot see the map does not learn it exists.
    expect((await call('GET', path, 'bob')).status).toBe(404);
    expect((await call('GET', path, null)).status).toBe(401);

    // Private: no events on the map stream.
    // Routing's own event (the trade hubs a new map gets) comes when it comes: left out.
    const events = (await app.get<EventLog>(EVENT_LOG).readSince(mapStream(map.id), 0)).filter(
      (e) => e.type !== 'routes.hubs_changed',
    );
    expect(events.map((e) => e.type)).toEqual(['map.created']);
  });

  it('keeps each account its own site checks and home, apart from the rest', async () => {
    const map = (await call('POST', '/api/maps', 'alice', { name: 'Chain' })).body as MapDto;
    const path = `/api/maps/${map.id}/preferences`;
    const gas = { id: 'gas', group: 'gas', name: null, maxJumps: 2 };
    const rampant = { id: 'rampant', group: null, name: 'Rampant', maxJumps: 0 };

    const saved = await call('PATCH', path, 'alice', { siteChecks: [gas, rampant], homeSystemId: 31002531 });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ siteChecks: [gas, rampant], homeSystemId: 31002531 });

    // Other preferences leave them alone; the list is replaced as a whole.
    await call('PATCH', path, 'alice', { viewport: { x: 0, y: 0, zoom: 1 } });
    expect((await call('GET', path, 'alice')).body).toMatchObject({
      siteChecks: [gas, rampant],
      homeSystemId: 31002531,
    });
    await call('PATCH', path, 'alice', { siteChecks: [rampant], homeSystemId: null });
    expect((await call('GET', path, 'alice')).body).toMatchObject({
      siteChecks: [rampant],
      homeSystemId: null,
    });

    // A check needs a category or a name, ids are unique, distances stay within reach.
    for (const siteChecks of [
      [{ id: 'x', group: null, name: '', maxJumps: 1 }],
      [gas, gas],
      [{ ...gas, maxJumps: 31 }],
      [{ ...gas, group: 'wormhole' }],
    ])
      expect((await call('PATCH', path, 'alice', { siteChecks })).status).toBe(400);

    // Nobody else sees them.
    expect((await call('GET', path, 'bob')).status).toBe(404);
  });

  it('reads and saves a category typed as a name ("Gas site") as no name', async () => {
    const map = (await call('POST', '/api/maps', 'alice', { name: 'Chain' })).body as MapDto;
    const path = `/api/maps/${map.id}/preferences`;
    const typed = { id: 'typed', group: 'gas', name: 'Gas site', maxJumps: 3 };
    const nameOnly = { id: 'only', group: null, name: 'Relic sites', maxJumps: 1 };
    const rampant = { id: 'rampant', group: 'combat', name: 'Rampant', maxJumps: 0 };

    const saved = await call('PATCH', path, 'alice', { siteChecks: [typed, nameOnly, rampant] });
    expect(saved.status).toBe(200);
    const meant = [{ ...typed, name: null }, { ...nameOnly, group: 'relic', name: null }, rampant];
    expect((saved.body as MapPreferencesDto).siteChecks).toEqual(meant);
    expect(((await call('GET', path, 'alice')).body as MapPreferencesDto).siteChecks).toEqual(meant);

    // A row saved before (as production holds one) is read as meant too; the row itself is left as it is.
    await t.db
      .db<MapPreferenceTables>()
      .updateTable('map_preferences')
      .set({ site_checks: json.encode([typed]) })
      .where('map_id', '=', map.id)
      .where('account_id', '=', 'alice')
      .execute();
    expect(((await call('GET', path, 'alice')).body as MapPreferencesDto).siteChecks).toEqual([
      { ...typed, name: null },
    ]);
  });

  it('lets managers set the map default template and publishes it with the settings', async () => {
    const map = (await call('POST', '/api/maps', 'alice', { name: 'Chain' })).body as MapDto;
    const path = `/api/maps/${map.id}/bookmark-template`;

    const set = await call('PUT', path, 'alice', { template: '{sig3} {destClass}' });
    expect(set.status).toBe(200);
    expect((set.body as MapDto).settings).toEqual({
      scopes: ['wormhole'],
      bookmarkTemplate: '{sig3} {destClass}',
    });
    expect(
      ((await call('GET', `/api/maps/${map.id}`, 'alice')).body as MapDto).settings.bookmarkTemplate,
    ).toBe('{sig3} {destClass}');
    expect(await call('PUT', path, 'alice', { template: 'no variables' })).toMatchObject({ status: 400 });
    expect((await call('PUT', path, 'bob', { template: '{sig}' })).status).toBe(404);

    const reset = await call('PUT', path, 'alice', { template: null });
    expect((reset.body as MapDto).settings).toEqual({ scopes: ['wormhole'] });

    // Routing's own event (the trade hubs a new map gets) comes when it comes: left out.
    const events = (await app.get<EventLog>(EVENT_LOG).readSince(mapStream(map.id), 0)).filter(
      (e) => e.type !== 'routes.hubs_changed',
    );
    expect(events.map((e) => e.type)).toEqual([
      'map.created',
      'map.settings_changed',
      'map.settings_changed',
    ]);
  });

  it('drops the preferences with the map', async () => {
    const map = (await call('POST', '/api/maps', 'alice', { name: 'Chain' })).body as MapDto;
    await call('PATCH', `/api/maps/${map.id}/preferences`, 'alice', { viewport: { x: 1, y: 2, zoom: 1 } });
    expect((await call('DELETE', `/api/maps/${map.id}`, 'alice')).status).toBe(204);
    // Deleting is soft; purging takes the preferences.
    await app.get(MapUseCases).purge({ kind: 'account', id: 'root', instanceRole: 'admin' }, map.id);
    const rows = await t.db
      .db<{ map_preferences: { map_id: string } }>()
      .selectFrom('map_preferences')
      .selectAll()
      .execute();
    expect(rows).toEqual([]);
  });
});
