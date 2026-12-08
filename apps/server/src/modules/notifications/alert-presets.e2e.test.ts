import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { mapStream, type EventLog } from '@darkbeacon/core';
import { describeEachDialect } from '@darkbeacon/db/testing';
import type { AlertPresetDto, MapDto, NotificationsDto } from '@darkbeacon/shared';
import { createApp } from '../../app.js';
import { EVENT_LOG } from '../../platform/tokens.js';
import { parseEnv } from '../../config/config.js';
import { ActorResolverRegistry } from '../../platform/actor.js';

describeEachDialect('ping presets over HTTP', (t) => {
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

  it('keeps a map its presets, in order, and sends one through the map alert', async () => {
    const map = (await call('POST', '/api/maps', 'alice', { name: 'Chain' })).body as MapDto;
    const path = `/api/maps/${map.id}/alert-presets`;
    expect((await call('GET', path, 'alice')).body).toEqual([]);

    const hostiles = await call('POST', path, 'alice', {
      title: 'Hostiles in {system}',
      requiresSystem: true,
    });
    expect(hostiles.status).toBe(201);
    const formUp = (
      await call('POST', path, 'alice', { title: 'Form up', message: 'Bring logi', level: 'strategic' })
    ).body as AlertPresetDto;
    const list = (await call('GET', path, 'alice')).body as AlertPresetDto[];
    expect(list.map((p) => [p.title, p.level, p.requiresSystem])).toEqual([
      ['Hostiles in {system}', 'peacetime', true],
      ['Form up', 'strategic', false],
    ]);

    const changed = await call('PUT', `${path}/${formUp.id}`, 'alice', {
      title: 'Form up now',
      requiresSystem: true,
    });
    expect(changed.body).toMatchObject({
      id: formUp.id,
      title: 'Form up now',
      requiresSystem: true,
      message: '',
    });
    expect((await call('DELETE', `${path}/${(hostiles.body as AlertPresetDto).id}`, 'alice')).status).toBe(
      204,
    );
    expect(((await call('GET', path, 'alice')).body as AlertPresetDto[]).map((p) => p.title)).toEqual([
      'Form up now',
    ]);

    expect((await call('POST', path, 'alice', { title: '' })).status).toBe(400);
    expect((await call('PUT', `${path}/nope`, 'alice', { title: 'x' })).status).toBe(404);
    // Someone without access learns nothing of the map.
    expect((await call('GET', path, 'bob')).status).toBe(404);
    expect((await call('POST', path, 'bob', { title: 'x' })).status).toBe(404);

    // A preset goes out as an ordinary alert: the same send, the same bell, its level and system kept.
    const sent = await call('POST', `/api/maps/${map.id}/notifications`, 'alice', {
      title: 'Form up now: J130256',
      level: 'strategic',
      severity: 'danger',
      solarSystemId: 31000399,
    });
    expect(sent.status).toBe(201);
    await call('POST', `/api/maps/${map.id}/notifications`, 'alice', { title: 'Quiet one' });
    const bell = (await call('GET', '/api/notifications', 'alice')).body as NotificationsDto;
    expect(bell.notifications.map((n) => [n.title, n.level, n.solarSystemId ?? null])).toEqual([
      ['Quiet one', 'peacetime', null],
      ['Form up now: J130256', 'strategic', 31000399],
    ]);
    // Everyone on the map hears it at once, on the map's stream.
    const events = await app.get<EventLog>(EVENT_LOG).readSince(mapStream(map.id), 0);
    expect(
      events.filter((e) => e.type === 'alert.sent').map((e) => (e.data as { level: string }).level),
    ).toEqual(['strategic', 'peacetime']);
  });
});
