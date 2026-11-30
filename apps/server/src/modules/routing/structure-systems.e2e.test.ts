import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { describeEachDialect } from '@darkbeacon/db/testing';
import { CharacterService } from '@darkbeacon/identity';
import {
  PublicStructureCatalog,
  STRUCTURE_SEARCH_SCOPE,
  UNIVERSE_STRUCTURES_SCOPE,
} from '@darkbeacon/routing';
import { DOCK_STRUCTURE_TYPES, type MeDto, type StructureSystemsDto } from '@darkbeacon/shared';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createApp } from '../../app.js';
import { parseEnv } from '../../config/config.js';

const PILOT = 90000001;
const PERIMETER = 30000144;
const AMAMAKE = 30002537;
const TAMA = 30002813;
const CORP = 98000001;

/** ESI's public structures: a Keepstar and a Raitaru in Perimeter, a faction Fortizar in Amamake. */
const STRUCTURES: Record<number, object> = {
  1035466617946: {
    name: 'Perimeter - Trading Tower',
    owner_id: CORP,
    solar_system_id: PERIMETER,
    type_id: 35834,
  },
  1035466617947: { name: 'Perimeter - Home', owner_id: CORP, solar_system_id: PERIMETER, type_id: 35825 },
  1035466617948: { name: 'Amamake - Fort', owner_id: CORP, solar_system_id: AMAMAKE, type_id: 47514 },
  1035466617949: { name: 'Tama - Palace', owner_id: CORP, solar_system_id: TAMA, type_id: 40340 },
  1035466617950: { name: 'Tama - Other Keepstar', owner_id: CORP, solar_system_id: TAMA, type_id: 35834 },
};

/** Where public structures of some types stand, for the jump planner's landings. */
describeEachDialect('systems with public structures of some types over HTTP', (t) => {
  let app: NestFastifyApplication;
  let cookie = '';

  const fakeFetch = async (url: string): Promise<Response> => {
    const { pathname } = new URL(url);
    if (pathname === '/universe/structures') return Response.json(Object.keys(STRUCTURES).map(Number));
    const structure = /^\/universe\/structures\/(\d+)$/.exec(pathname);
    if (structure) {
      const body = STRUCTURES[Number(structure[1])];
      return body ? Response.json(body) : Response.json({ error: 'Forbidden' }, { status: 403 });
    }
    return Response.json({ error: 'Not found' }, { status: 404 });
  };

  const get = async (url: string, as = cookie) => {
    const response = await app
      .getHttpAdapter()
      .getInstance()
      .inject({ method: 'GET', url, headers: as ? { cookie: as } : {} });
    return { status: response.statusCode, body: JSON.parse(response.body) as StructureSystemsDto };
  };

  beforeEach(async () => {
    const config = {
      ...parseEnv({ NODE_ENV: 'test', DEMO_MODE: 'true' }),
      secretKey: 'x'.repeat(32),
      dataDir: '/nonexistent',
    };
    app = await createApp(config, { database: t.db, logger: false, fetch: fakeFetch });
    await app.getHttpAdapter().getInstance().ready();
    cookie = '';
    const response = await app
      .getHttpAdapter()
      .getInstance()
      .inject({
        method: 'POST',
        url: '/api/auth/dev',
        payload: { name: 'alice', character: { id: PILOT, name: 'Pilot' } },
      });
    expect((JSON.parse(response.body) as MeDto).account).toBeTruthy();
    cookie = [response.headers['set-cookie']].flat()[0]!.split(';')[0]!;
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await app.close();
  });

  const grant = (scopes: string[]) => {
    const characters = app.get(CharacterService);
    vi.spyOn(characters, 'scopes').mockResolvedValue(scopes);
    vi.spyOn(characters, 'accessToken').mockResolvedValue('token');
    vi.spyOn(characters, 'withScopes').mockResolvedValue(scopes.length > 0 ? [PILOT] : []);
  };

  const keepstars = DOCK_STRUCTURE_TYPES.keepstar.join(',');

  it('wants a signed-in account and at least one type', async () => {
    expect((await get(`/api/universe/structures/systems?types=${keepstars}`, '')).status).toBe(401);
    expect((await get('/api/universe/structures/systems')).status).toBe(400);
    expect((await get('/api/universe/structures/systems?types=x')).status).toBe(400);
  });

  it('says that no structure is known while nobody granted the structure reads', async () => {
    grant([]);
    expect(await app.get(PublicStructureCatalog).refresh()).toBeNull();
    const { status, body } = await get(`/api/universe/structures/systems?types=${keepstars}`);
    expect(status).toBe(200);
    expect(body).toEqual({ systems: [], access: 'scope' });
  });

  it('lists the systems with a structure of the asked types, each type once', async () => {
    // Every linked character may search for structures; the structure reads are the extra.
    grant([STRUCTURE_SEARCH_SCOPE, UNIVERSE_STRUCTURES_SCOPE]);
    expect(await app.get(PublicStructureCatalog).refresh()).toMatchObject({ listed: 5, read: 5 });

    const kept = await get(`/api/universe/structures/systems?types=${keepstars}`);
    expect(kept.status).toBe(200);
    expect(kept.body).toEqual({
      systems: [
        { solarSystemId: PERIMETER, typeIds: [35834] },
        { solarSystemId: TAMA, typeIds: [35834, 40340] },
      ],
      access: null,
    });

    const capitals = [...DOCK_STRUCTURE_TYPES.keepstar, ...DOCK_STRUCTURE_TYPES.fortizar].join(',');
    const both = await get(`/api/universe/structures/systems?types=${capitals}`);
    expect(both.body.systems.map((s) => s.solarSystemId)).toEqual(
      [PERIMETER, AMAMAKE, TAMA].sort((a, b) => a - b),
    );
    expect(both.body.systems.find((s) => s.solarSystemId === AMAMAKE)?.typeIds).toEqual([47514]);

    // A type nobody anchored publicly: no system, but the catalogue is known.
    const none = await get('/api/universe/structures/systems?types=35827');
    expect(none.body).toEqual({ systems: [], access: null });
  });
});
