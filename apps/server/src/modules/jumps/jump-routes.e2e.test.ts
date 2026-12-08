import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { describeEachDialect } from '@darkbeacon/db/testing';
import type { JumpPlannerRouteDto, JumpPlannerSavedDto } from '@darkbeacon/shared';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { JumpRouteTables } from '../../adapters/jumps/kysely-jump-routes.js';
import { createApp } from '../../app.js';
import { parseEnv } from '../../config/config.js';

const ROUTE: JumpPlannerRouteDto = {
  mode: 'jump',
  origin: 30002647, // Ignoitton
  destination: 30005035, // Ami
  stops: [30004759], // 1DQ1-A
  ship: 'Rhea',
  pilot: null,
  skills: { jdc: 5, jfc: 4, jf: 5 },
  skillsByHand: true,
  avoidSystems: ['Jita'],
  avoidRegions: ['Delve'],
  filter: ['station'],
  ansiblex: false,
  outlaw: false,
  maxFatigue: 60,
  bridgeTonnes: null,
  route: null,
};

/** The jump planner's route, kept per account over HTTP, on SQLite and Postgres. */
describeEachDialect('the jump planner route over HTTP', (t) => {
  let app: NestFastifyApplication;
  const cookies: Record<string, string> = {};

  const start = async () => {
    const config = {
      ...parseEnv({ NODE_ENV: 'test', DEMO_MODE: 'true' }),
      secretKey: 'x'.repeat(32),
      dataDir: '/nonexistent',
    };
    app = await createApp(config, { database: t.db, logger: false });
    await app.getHttpAdapter().getInstance().ready();
  };

  const inject = (method: 'GET' | 'PUT' | 'DELETE' | 'POST', who: string | null, body?: unknown) =>
    app
      .getHttpAdapter()
      .getInstance()
      .inject({
        method,
        url: '/api/accounts/me/jump-route',
        headers: who ? { cookie: cookies[who]! } : {},
        ...(body === undefined ? {} : { payload: body as object }),
      });

  const signIn = async (name: string, id: number) => {
    const response = await app
      .getHttpAdapter()
      .getInstance()
      .inject({ method: 'POST', url: '/api/auth/dev', payload: { name, character: { id, name } } });
    cookies[name] = [response.headers['set-cookie']].flat()[0]!.split(';')[0]!;
  };

  beforeEach(async () => {
    await start();
    await signIn('alice', 90000001);
    await signIn('bob', 90000002);
  });

  afterEach(async () => {
    await app.close();
  });

  const read = async (who: string) => {
    const response = await inject('GET', who);
    expect(response.statusCode).toBe(200);
    return JSON.parse(response.body) as JumpPlannerSavedDto;
  };

  it('keeps my route across a restart, for me only, until I clear it', async () => {
    expect(await read('alice')).toEqual({ route: null, updatedAt: null });

    const saved = await inject('PUT', 'alice', ROUTE);
    expect(saved.statusCode).toBe(200);
    expect(JSON.parse(saved.body)).toMatchObject({ route: ROUTE, updatedAt: expect.any(Number) as number });

    // A reload, a new server process: the same route.
    await app.close();
    await start();
    expect((await read('alice')).route).toEqual(ROUTE);

    // Another account sees none of it, and keeps its own.
    expect((await read('bob')).route).toBeNull();
    const bobs = { ...ROUTE, mode: 'travel' as const, origin: 30000142, destination: 30002187, stops: [] };
    expect((await inject('PUT', 'bob', bobs)).statusCode).toBe(200);
    expect((await read('alice')).route).toEqual(ROUTE);
    expect((await read('bob')).route).toEqual(bobs);

    // A change replaces it; the alternative picked is kept with it.
    const changed = { ...ROUTE, stops: [], route: '30002647>30004759' };
    await inject('PUT', 'alice', changed);
    expect((await read('alice')).route).toEqual(changed);

    // Clearing forgets mine only.
    expect((await inject('DELETE', 'alice')).statusCode).toBe(204);
    expect(await read('alice')).toEqual({ route: null, updatedAt: null });
    expect((await read('bob')).route).toEqual(bobs);
    // Clearing nothing is fine.
    expect((await inject('DELETE', 'alice')).statusCode).toBe(204);

    // One row per account in the migrated table.
    const rows = await t.db
      .db<JumpRouteTables>()
      .selectFrom('jump_planner_routes')
      .select(['account_id', 'route', 'updated_at'])
      .execute();
    expect(rows).toHaveLength(1);
    expect(JSON.parse(rows[0]!.route)).toEqual(bobs);
    expect(typeof rows[0]!.updated_at === 'number' || typeof rows[0]!.updated_at === 'string').toBe(true);
  });

  it('needs a signed-in account and a route the planner could have made', async () => {
    expect((await inject('GET', null)).statusCode).toBe(401);
    expect((await inject('PUT', null, ROUTE)).statusCode).toBe(401);
    expect((await inject('DELETE', null)).statusCode).toBe(401);
    expect((await inject('PUT', 'alice', { ...ROUTE, stops: Array(11).fill(30004759) })).statusCode).toBe(
      400,
    );
    expect((await inject('PUT', 'alice', { ...ROUTE, mode: 'warp' })).statusCode).toBe(400);
    expect((await read('alice')).route).toBeNull();
  });
});
