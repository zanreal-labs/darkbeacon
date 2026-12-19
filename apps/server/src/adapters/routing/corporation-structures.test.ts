import { describe, expect, it } from 'vitest';
import { describeEachDialect } from '@darkbeacon/db/testing';
import { CORPORATION_STRUCTURES_READ_SCOPE, EsiStructuresError } from '@darkbeacon/routing';
import { EsiCorporationStructureReader, toCorporationStructure } from './esi-corporation-structures.js';
import {
  KyselyCorporationStructureRepository,
  KyselyStructureAlertState,
} from './kysely-corporation-structures.js';

const NOW = Date.parse('2026-12-04T12:00:00Z');
const JITA = 30000142;

/** A row as ESI `GET /corporations/{id}/structures` answers it (per its spec). */
const ROW = {
  structure_id: 1035000000001,
  type_id: 35832,
  system_id: JITA,
  corporation_id: 98000001,
  name: 'Jita - Home',
  fuel_expires: '2026-12-10T12:00:00Z',
  state: 'armor_reinforce',
  state_timer_start: '2026-12-04T10:00:00Z',
  state_timer_end: '2026-12-05T18:00:00Z',
  reinforce_hour: 18,
  services: [
    { name: 'Manufacturing (Standard)', state: 'online' },
    { name: 'Clone Bay', state: 'offline' },
  ],
  profile_id: 1,
};

function reader(answers: Record<string, () => Response>, scopes = [CORPORATION_STRUCTURES_READ_SCOPE]) {
  const asked: string[] = [];
  const esi = new EsiCorporationStructureReader({
    userAgent: 'test',
    scopes: async () => scopes,
    accessToken: async () => 'token',
    now: () => NOW,
    baseUrl: 'https://esi.test',
    fetch: (async (url: string) => {
      const path = new URL(url).pathname + new URL(url).search;
      asked.push(path);
      const answer = answers[path];
      return answer ? answer() : new Response('no', { status: 404 });
    }) as typeof fetch,
  });
  return { esi, asked };
}

describe('EsiCorporationStructureReader', () => {
  it("reads every page of the character's corporation's structures with their fuel, state and timers", async () => {
    const { esi, asked } = reader({
      '/characters/7': () => Response.json({ corporation_id: 98000001 }),
      '/corporations/98000001/structures?page=1': () => Response.json([ROW], { headers: { 'x-pages': '2' } }),
      '/corporations/98000001/structures?page=2': () =>
        Response.json([
          { ...ROW, structure_id: 1035000000002, state: 'something_new', fuel_expires: undefined },
        ]),
    });
    const answer = await esi.structures(7);
    expect(asked).toHaveLength(3);
    expect(answer.corporationId).toBe(98000001);
    expect(answer.structures[0]).toEqual({
      structureId: 1035000000001,
      name: 'Jita - Home',
      solarSystemId: JITA,
      typeId: 35832,
      ownerCorporationId: 98000001,
      status: {
        fuelExpires: Date.parse('2026-12-10T12:00:00Z'),
        state: 'armor_reinforce',
        stateTimerStart: Date.parse('2026-12-04T10:00:00Z'),
        stateTimerEnd: Date.parse('2026-12-05T18:00:00Z'),
        reinforceHour: 18,
        services: [
          { name: 'Manufacturing (Standard)', online: true },
          { name: 'Clone Bay', online: false },
        ],
        unanchorsAt: null,
        readAt: NOW,
      },
    });
    // A state ESI adds later reads as unknown; no fuel is low power.
    expect(answer.structures[1]?.status).toMatchObject({ state: 'unknown', fuelExpires: null });
  });

  it('says forbidden without the Station_Manager role and no-token without the scope', async () => {
    const forbidden = reader({
      '/characters/7': () => Response.json({ corporation_id: 98000001 }),
      '/corporations/98000001/structures?page=1': () =>
        Response.json({ error: 'Forbidden' }, { status: 403 }),
    });
    await expect(forbidden.esi.structures(7)).rejects.toMatchObject({ reason: 'forbidden' });
    const unscoped = reader({}, []);
    await expect(unscoped.esi.structures(7)).rejects.toBeInstanceOf(EsiStructuresError);
    expect(unscoped.asked).toEqual([]);
  });

  it('names a structure ESI left unnamed by its id', () => {
    expect(toCorporationStructure({ ...ROW, name: undefined }, 98000001, NOW).name).toBe(
      'Structure 1035000000001',
    );
  });
});

describeEachDialect('KyselyCorporationStructureRepository', (t) => {
  it('replaces a corporation whole and answers by corporation and system', async () => {
    const repo = new KyselyCorporationStructureRepository(t.db);
    const home = toCorporationStructure(ROW, 98000001, NOW);
    const away = toCorporationStructure(
      { ...ROW, structure_id: 1035000000002, system_id: 30000144, name: 'Perimeter - Away' },
      98000001,
      NOW,
    );
    const other = toCorporationStructure(
      { ...ROW, structure_id: 1035000000003, corporation_id: 98000002 },
      98000002,
      NOW,
    );
    await repo.replace(98000001, [home, away], NOW);
    await repo.replace(98000002, [other], NOW + 1);
    expect(await repo.ofCorporations([98000001])).toEqual([home, away]);
    expect(await repo.ofCorporations([98000001], [JITA])).toEqual([home]);
    expect(await repo.ofCorporations([98000001], [])).toEqual([]);
    expect(await repo.inSystems([JITA])).toEqual([home, other]);
    expect(await repo.inSystems([])).toEqual([]);
    expect(await repo.readTimes([98000001, 98000002, 98000003])).toEqual(
      new Map([
        [98000001, NOW],
        [98000002, NOW + 1],
      ]),
    );
    // Gone from EVE: gone here, and the read is still remembered.
    await repo.replace(98000001, [], NOW + 2);
    expect(await repo.ofCorporations([98000001])).toEqual([]);
    expect((await repo.readTimes([98000001])).get(98000001)).toBe(NOW + 2);
  });
});

describeEachDialect('KyselyStructureAlertState', (t) => {
  it('keeps what was told and the fuel of each structure, and forgets them', async () => {
    const state = new KyselyStructureAlertState(t.db);
    await state.set(1035000000001, { key: null, fuelExpires: NOW + 86_400_000 }, NOW);
    await state.set(1035000000002, { key: 'fuel-low', fuelExpires: null }, NOW);
    await state.set(1035000000001, { key: 'fuel-low', fuelExpires: NOW + 3_600_000 }, NOW);
    expect(await state.all()).toEqual(
      new Map([
        [1035000000001, { key: 'fuel-low', fuelExpires: NOW + 3_600_000 }],
        [1035000000002, { key: 'fuel-low', fuelExpires: null }],
      ]),
    );
    await state.forget([1035000000002]);
    expect([...(await state.all()).keys()]).toEqual([1035000000001]);
  });
});
