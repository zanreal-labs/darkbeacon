import { describe, expect, it } from 'vitest';
import { ManualClock } from '@darkbeacon/core';
import type { UniverseSystemDto } from '@darkbeacon/shared';
import { EsiStructuresError } from '../domain/bridges.js';
import type { SearchGroup, StructureViewer } from '../ports/index.js';
import { STRUCTURE_SCAN_EVERY_MS, StructureScan } from './structure-scan.js';

const system = (id: number, name: string, security: number, regionName = 'Delve') =>
  ({ id, name, security, regionName }) as UniverseSystemDto;
const SPACE = [
  system(30004759, '1DQ1-A', -0.4),
  system(30004760, 'T5ZI-S', -0.3),
  system(30000142, 'Jita', 0.95, 'The Forge'),
  system(30045328, 'Ignebaener', -1, 'Pochven'),
  system(30100000, 'Zarzakh', -1, 'Zarzakh'),
  system(31000005, 'J100005', -1, 'B-R00005'),
  system(30001372, 'Ex', -0.2),
];

class Lookups {
  made: Array<{ characterId: number; systemId: number; at: number } & SearchGroup> = [];
  async replace(characterId: number, systemId: number, _found: unknown, at: number, group?: SearchGroup) {
    this.made.push({ characterId, systemId, at, ...(group ?? { corporationId: null, allianceId: null }) });
  }
  async lookedUp(v: StructureViewer, systemIds: readonly number[], since: number) {
    return this.made
      .filter(
        (l) =>
          l.at >= since &&
          systemIds.includes(l.systemId) &&
          ((l.allianceId !== null && v.allianceIds.includes(l.allianceId)) ||
            (l.corporationId !== null && v.corporationIds.includes(l.corporationId))),
      )
      .map((l) => l.systemId);
  }
}

const setup = (options: {
  characters: Record<number, { corporationId: number; allianceId: number | null }>;
  fail?: (characterId: number) => EsiStructuresError | null;
}) => {
  const clock = new ManualClock(10 * STRUCTURE_SCAN_EVERY_MS);
  const cache = new Lookups();
  const asked: string[] = [];
  const scan = new StructureScan({
    scanners: { withScopes: async () => Object.keys(options.characters).map(Number) },
    pilots: { affiliation: async (id) => options.characters[id] ?? null },
    search: {
      structuresIn: async (characterId, s) => {
        const error = options.fail?.(characterId);
        if (error) throw error;
        asked.push(`${characterId}:${s.name}`);
        return [];
      },
    },
    cache,
    universe: { systems: () => SPACE },
    clock,
  });
  return { scan, cache, asked, clock };
};

describe('scanning cyno space for each group', () => {
  it('searches the cyno space once per alliance, never high-sec, Pochven, Zarzakh, wormholes or short names', async () => {
    const { scan, asked, cache } = setup({
      characters: {
        1: { corporationId: 98000001, allianceId: 99000001 },
        2: { corporationId: 98000002, allianceId: 99000001 },
        3: { corporationId: 98000003, allianceId: null },
      },
    });
    expect(await scan.run()).toEqual({ groups: 2, searched: 4, failed: false });
    // One character of the alliance searches for it, the corporation without one for itself.
    expect(asked.sort()).toEqual(['1:1DQ1-A', '1:T5ZI-S', '3:1DQ1-A', '3:T5ZI-S']);
    expect(cache.made.find((m) => m.characterId === 1)).toMatchObject({
      allianceId: 99000001,
      corporationId: null,
    });
    expect(cache.made.find((m) => m.characterId === 3)).toMatchObject({
      allianceId: null,
      corporationId: 98000003,
    });
    // Searched: nothing due until a day on.
    expect(await scan.run()).toMatchObject({ searched: 0 });
  });

  it('hands over to the next character of the group when EVE refuses one, and skips what EVE does not answer', async () => {
    const refused = setup({
      characters: {
        1: { corporationId: 98000001, allianceId: 99000001 },
        2: { corporationId: 98000001, allianceId: 99000001 },
      },
      fail: (id) => (id === 1 ? new EsiStructuresError('forbidden', 'no') : null),
    });
    expect(await refused.scan.run()).toMatchObject({ searched: 2, failed: false });
    expect(refused.asked.sort()).toEqual(['2:1DQ1-A', '2:T5ZI-S']);

    // A system EVE does not answer for is skipped and searched again next run.
    let calls = 0;
    const flaky = setup({
      characters: { 1: { corporationId: 98000001, allianceId: null } },
      fail: () => (++calls === 1 ? new EsiStructuresError('unavailable', 'once') : null),
    });
    expect(await flaky.scan.run()).toMatchObject({ searched: 1, failed: false });
    const down = setup({
      characters: { 1: { corporationId: 98000001, allianceId: null } },
      fail: () => new EsiStructuresError('unavailable', 'down'),
    });
    // Both systems failed, fewer than three in a row: the run ends without stopping early.
    expect(await down.scan.run()).toEqual({ groups: 1, searched: 0, failed: false });
    expect(down.cache.made).toEqual([]);
  });
});
