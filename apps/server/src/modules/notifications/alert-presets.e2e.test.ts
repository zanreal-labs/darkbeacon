import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { bellStream, mapStream, type EventLog } from '@darkbeacon/core';
import { describeEachDialect } from '@darkbeacon/db/testing';
import {
  DEFAULT_ALERT_PRESETS,
  type AlertPresetDto,
  type MapDto,
  type MeDto,
  type NotificationsDto,
} from '@darkbeacon/shared';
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
    // A map starts with the defaults; removed, they do not come back.
    const defaults = (await call('GET', path, 'alice')).body as AlertPresetDto[];
    expect(defaults.map((p) => p.title)).toEqual(DEFAULT_ALERT_PRESETS.map((p) => p.title));
    for (const p of defaults) expect((await call('DELETE', `${path}/${p.id}`, 'alice')).status).toBe(204);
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

class Browser {
  readonly cookies = new Map<string, string>();

  constructor(private readonly base: string) {}

  /** Another device of the same account (its session). */
  withCookies(other: Browser): this {
    for (const [k, v] of other.cookies) this.cookies.set(k, v);
    return this;
  }

  async request(path: string, init: { method?: string; json?: unknown } = {}) {
    const response = await fetch(`http://${this.base}${path}`, {
      method: init.method ?? 'GET',
      redirect: 'manual',
      headers: {
        cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '),
        ...(init.json !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      ...(init.json !== undefined ? { body: JSON.stringify(init.json) } : {}),
    });
    for (const header of response.headers.getSetCookie()) {
      const [pair] = header.split('; ');
      const [name, value] = pair!.split('=') as [string, string];
      this.cookies.set(name, value);
    }
    const text = await response.text();
    return { status: response.status, body: text ? (JSON.parse(text) as unknown) : null };
  }
}

describeEachDialect('who may ping a map, over HTTP', (t) => {
  let app: NestFastifyApplication;
  let base: string;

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
    await app.close();
  });

  const signIn = async (name: string) => {
    const browser = new Browser(base);
    const me = (await browser.request('/api/auth/dev', { method: 'POST', json: { name } })).body as MeDto;
    return { browser, id: me.account.id };
  };

  it('acknowledges a ping for the account on every device: gone from its bell, told on its own stream', async () => {
    const { browser: ada, id: adaId } = await signIn('ada');
    const { browser: tom, id: tomId } = await signIn('tom');
    const map = (await ada.request('/api/maps', { method: 'POST', json: { name: 'Chain' } })).body as MapDto;
    await ada.request(`/api/maps/${map.id}/access-rules`, {
      method: 'POST',
      json: { subjectKind: 'account', subjectId: tomId, role: 'member' },
    });
    const sent = (
      await ada.request(`/api/maps/${map.id}/notifications`, {
        method: 'POST',
        json: { title: 'Form up', level: 'strategic' },
      })
    ).body as { id: string };
    expect(
      (await ada.request('/api/notifications/dismiss', { method: 'POST', json: { ids: [sent.id] } })).status,
    ).toBe(204);
    // Gone for her on the next load (any device); Tom still has it.
    const titles = async (b: Browser) =>
      ((await b.request('/api/notifications')).body as NotificationsDto).notifications.map((n) => n.id);
    expect(await titles(ada)).not.toContain(sent.id);
    expect(await titles(tom)).toContain(sent.id);
    // Her other tabs and devices hear it on her own bell stream, nobody else's.
    const log = app.get<EventLog>(EVENT_LOG);
    const told = await log.readSince(bellStream(adaId), 0);
    expect(told.map((e) => [e.type, e.data])).toEqual([['bell.changed', { dismissed: [sent.id] }]]);
    expect(await log.readSince(bellStream(tomId), 0)).toEqual([]);
  });

  it('says who sent a ping, from the session and never from the request, apart from its FC', async () => {
    const { browser: ada } = await signIn('ada');
    const map = (await ada.request('/api/maps', { method: 'POST', json: { name: 'Chain' } })).body as MapDto;
    const sent = await ada.request(`/api/maps/${map.id}/notifications`, {
      method: 'POST',
      json: { title: 'Form up', fields: { fc: 'Ayla Vex' }, author: 'Someone else' },
    });
    expect(sent.status).toBe(201);
    expect(sent.body).toMatchObject({ author: 'ada', fields: { fc: 'Ayla Vex' } });
    const bell = (await ada.request('/api/notifications')).body as NotificationsDto;
    expect(bell.notifications[0]).toMatchObject({
      title: 'Form up',
      author: 'ada',
      fields: { fc: 'Ayla Vex' },
    });
  });

  it('is a setting of the map its admins change, held to on every ping, five a minute at most', async () => {
    const { browser: ada } = await signIn('ada');
    const { browser: mia, id: miaId } = await signIn('mia');
    const { browser: tom, id: tomId } = await signIn('tom');
    const map = (await ada.request('/api/maps', { method: 'POST', json: { name: 'Chain' } })).body as MapDto;
    const m = `/api/maps/${map.id}`;
    for (const [id, role] of [
      [miaId, 'manager'],
      [tomId, 'member'],
    ] as const)
      await ada.request(`${m}/access-rules`, {
        method: 'POST',
        json: { subjectKind: 'account', subjectId: id, role },
      });
    const ping = (b: Browser, level = 'peacetime') =>
      b.request(`${m}/notifications`, { method: 'POST', json: { title: 'Hostiles', level } });

    // Every member by default.
    expect((await ping(tom)).status).toBe(201);
    expect((await tom.request(`${m}/alert-presets`)).status).toBe(200);

    // Only admins change it; it is saved with the map and comes back with it.
    const settings = { pings: { send: 'manager', strategic: 'admin' } };
    expect((await mia.request(m, { method: 'PATCH', json: { settings } })).status).toBe(403);
    const saved = await ada.request(m, { method: 'PATCH', json: { settings } });
    expect(saved.status).toBe(200);
    expect((saved.body as MapDto).settings.pings).toEqual({ send: 'manager', strategic: 'admin' });
    expect(((await mia.request(m)).body as MapDto).settings.pings).toEqual({
      send: 'manager',
      strategic: 'admin',
    });

    // Held to on every ping, with who may in the answer.
    expect(await ping(tom)).toEqual({
      status: 403,
      body: { error: expect.objectContaining({ message: 'Only managers and admins may ping this map' }) },
    });
    expect((await tom.request(`${m}/alert-presets`)).status).toBe(403);
    expect(
      (await tom.request(`${m}/pings`, { method: 'POST', json: { solarSystemId: 30000142 } })).status,
    ).toBe(403);
    expect((await ping(mia)).status).toBe(201);
    expect(await ping(mia, 'strategic')).toEqual({
      status: 403,
      body: {
        error: expect.objectContaining({ message: 'Only admins may send strategic pings on this map' }),
      },
    });
    expect((await ping(ada, 'strategic')).status).toBe(201);

    // Five pings a minute per account and map, two of them strategic.
    expect((await ping(ada, 'strategic')).status).toBe(201);
    expect(await ping(ada, 'strategic')).toEqual({
      status: 429,
      body: {
        error: expect.objectContaining({
          message: expect.stringMatching(/^Too many strategic pings: wait \d+ s/),
        }),
      },
    });
    for (let i = 0; i < 3; i++) expect((await ping(ada)).status).toBe(201);
    expect(await ping(ada)).toEqual({
      status: 429,
      body: {
        error: expect.objectContaining({ message: expect.stringMatching(/^Too many pings: wait \d+ s/) }),
      },
    });

    // Its sender takes a ping back (Undo); nobody else may.
    const sent = (await ada
      .request(`${m}/notifications`, { method: 'POST', json: { title: 'Oops' } })
      .catch(() => null)) ?? { status: 0, body: null };
    // Ada is over her five a minute by now: Mia's ping is the one taken back.
    expect(sent.status).toBe(429);
    const mine = await mia.request(`${m}/notifications`, { method: 'POST', json: { title: 'Wrong map' } });
    expect(mine.status).toBe(201);
    const id = (mine.body as { id: string }).id;
    expect((await ada.request(`${m}/notifications/${id}`, { method: 'DELETE' })).status).toBe(403);
    expect((await mia.request(`${m}/notifications/${id}`, { method: 'DELETE' })).status).toBe(204);
    expect((await mia.request(`${m}/notifications/${id}`, { method: 'DELETE' })).status).toBe(404);

    // Each takes notifications out of their own bell, on every device; the others keep them.
    const kept = (await mia.request(`${m}/notifications`, { method: 'POST', json: { title: 'Keep me' } }))
      .body as { id: string };
    const titles = async (b: Browser) =>
      ((await b.request('/api/notifications')).body as NotificationsDto).notifications.map((n) => n.title);
    expect(await titles(tom)).toContain('Keep me');
    expect(
      (await tom.request('/api/notifications/dismiss', { method: 'POST', json: { ids: [kept.id] } })).status,
    ).toBe(204);
    expect(await titles(tom)).not.toContain('Keep me');
    expect(await titles(new Browser(base).withCookies(tom))).not.toContain('Keep me');
    expect(await titles(mia)).toContain('Keep me');
    expect(
      (await tom.request('/api/notifications/restore', { method: 'POST', json: { ids: [kept.id] } })).status,
    ).toBe(204);
    expect(await titles(tom)).toContain('Keep me');

    // FCs and admins: an FC the admins named pings, a manager who is none does not.
    await ada.request(m, { method: 'PATCH', json: { settings: { pings: { send: 'fc' } } } });
    expect(
      (
        await mia.request(`${m}/fcs`, {
          method: 'POST',
          json: { subjectKind: 'account', subjectId: tomId, name: 'Tom' },
        })
      ).status,
    ).toBe(403);
    const named = await ada.request(`${m}/fcs`, {
      method: 'POST',
      json: { subjectKind: 'account', subjectId: tomId, name: 'Tom' },
    });
    expect(named.status).toBe(201);
    expect(((await tom.request(`${m}/fcs`)).body as Array<{ name: string }>).map((f) => f.name)).toEqual([
      'Tom',
    ]);
    expect((await ping(tom)).status).toBe(201);
    expect(await ping(mia)).toEqual({
      status: 403,
      body: { error: expect.objectContaining({ message: 'Only FCs and admins may ping this map' }) },
    });
    expect((await ada.request(`${m}/fcs/account/${tomId}`, { method: 'DELETE' })).status).toBe(204);
    expect((await ping(tom)).status).toBe(403);

    // Back to every member: the setting goes.
    const back = await ada.request(m, { method: 'PATCH', json: { settings: { pings: { send: 'member' } } } });
    expect((back.body as MapDto).settings.pings).toBeUndefined();
    expect((await tom.request(`${m}/alert-presets`)).status).toBe(200);
  });
});
