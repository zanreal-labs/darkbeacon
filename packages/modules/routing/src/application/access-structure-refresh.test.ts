import { describe, expect, it } from 'vitest';
import { ManualClock } from '@darkbeacon/core';
import type { UniverseSystemDto } from '@darkbeacon/shared';
import { EsiStructuresError } from '../domain/bridges.js';
import type { UpwellStructure } from '../domain/structures.js';
import { ACCESS_LOOKUP_EVERY_MS, AccessStructureRefresh } from './access-structure-refresh.js';

const DAY = ACCESS_LOOKUP_EVERY_MS;
const keep = (id: number, system: number): UpwellStructure => ({
  structureId: id,
  name: `S${system} - Keep`,
  solarSystemId: system,
  typeId: 35834,
  ownerCorporationId: null,
});

class Lookups {
  looked = new Map<string, number>();
  found = new Map<string, UpwellStructure[]>();
  async due(before: number, limit: number) {
    return [...this.looked]
      .filter(([, at]) => at < before)
      .sort((a, b) => a[1] - b[1])
      .slice(0, limit)
      .map(([key]) => {
        const [characterId, solarSystemId] = key.split(':').map(Number);
        return { characterId: characterId!, solarSystemId: solarSystemId! };
      });
  }
  async replace(characterId: number, systemId: number, structures: readonly UpwellStructure[], at: number) {
    this.looked.set(`${characterId}:${systemId}`, at);
    this.found.set(`${characterId}:${systemId}`, [...structures]);
  }
  async forget(characterId: number, systemId: number) {
    this.looked.delete(`${characterId}:${systemId}`);
    this.found.delete(`${characterId}:${systemId}`);
  }
  async postpone(characterId: number, systemId: number, at: number) {
    this.looked.set(`${characterId}:${systemId}`, at);
  }
}

const setup = (answer: (characterId: number, systemId: number) => UpwellStructure[]) => {
  const clock = new ManualClock(10 * DAY);
  const cache = new Lookups();
  const asked: string[] = [];
  const refresh = new AccessStructureRefresh({
    cache,
    clock,
    universe: { getSystem: (id) => (id === 404 ? null : ({ id, name: `S${id}` } as UniverseSystemDto)) },
    search: {
      structuresIn: async (characterId, system) => {
        asked.push(`${characterId}:${system.name}`);
        return answer(characterId, system.id);
      },
    },
  });
  return { clock, cache, asked, refresh };
};

describe('refreshing what my characters found', () => {
  it('searches again what is a day old, oldest first, and keeps what it finds now', async () => {
    const { clock, cache, asked, refresh } = setup((_, system) => (system === 1 ? [] : [keep(9, system)]));
    await cache.replace(7, 1, [keep(5, 1)], 9 * DAY - 10);
    await cache.replace(7, 2, [], 9 * DAY - 20);
    await cache.replace(7, 3, [], 10 * DAY - 1);
    expect(await refresh.run()).toEqual({ searched: 2, forgotten: 0, postponed: 0, failed: false });
    expect(asked).toEqual(['7:S2', '7:S1']);
    // Gone from system 1, newly anchored in system 2; system 3 was searched less than a day ago.
    expect(cache.found.get('7:1')).toEqual([]);
    expect(cache.found.get('7:2')).toEqual([keep(9, 2)]);
    expect(cache.looked.get('7:1')).toBe(clock.now());
    expect(await refresh.run()).toMatchObject({ searched: 0 });
  });

  it('forgets searches a character may no longer make, waits for a login, and stops when EVE is down', async () => {
    const errors: Record<number, EsiStructuresError> = {
      1: new EsiStructuresError('no-scope', 'scope gone'),
      2: new EsiStructuresError('no-token', 'login out'),
      3: new EsiStructuresError('unavailable', 'EVE down'),
    };
    const { clock, cache, refresh } = setup((characterId) => {
      throw errors[characterId]!;
    });
    await cache.replace(1, 30, [keep(1, 30)], 1);
    await cache.replace(2, 30, [keep(2, 30)], 2);
    await cache.replace(3, 30, [keep(3, 30)], 3);
    await cache.replace(4, 30, [keep(4, 30)], 4);
    expect(await refresh.run()).toEqual({ searched: 0, forgotten: 1, postponed: 1, failed: true });
    expect(cache.found.has('1:30')).toBe(false);
    expect(cache.found.get('2:30')).toEqual([keep(2, 30)]);
    expect(cache.looked.get('2:30')).toBe(clock.now());
    // EVE did not answer for character 3: it and those after it wait for the next run.
    expect(cache.looked.get('3:30')).toBe(3);
    expect(cache.looked.get('4:30')).toBe(4);
  });
});
