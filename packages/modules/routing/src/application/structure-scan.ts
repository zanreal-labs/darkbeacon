import type { Clock } from '@darkbeacon/core';
import { EsiStructuresError } from '../domain/bridges.js';
import { STRUCTURE_SEARCH_SCOPE, UNIVERSE_STRUCTURES_SCOPE } from '../domain/structures.js';
import type {
  AccessStructureCache,
  AccessStructureSearch,
  PilotDirectory,
  RoutingUniverse,
  ScopedCharacters,
  SearchGroup,
} from '../ports/index.js';
import { groupViewer } from './structure-viewer.js';

/** A group's search of a system is made again when this old. */
export const STRUCTURE_SCAN_EVERY_MS = 24 * 60 * 60_000;
/** Systems each group searches per run (each search reads its hits; ESI's limits are shared). */
const PER_GROUP = 60;
/** Searches of one group at once. */
const AT_ONCE = 2;
/** EVE failing this many times in a row stops the run (once is a system's bad luck). */
const FAILURES_IN_A_ROW = 3;
/** ESI's search wants at least 3 characters. */
const SEARCH_MIN = 3;

/** Known space where a cyno can be lit: not high-sec, not Pochven, not Zarzakh. */
function cynoSpace(universe: Pick<RoutingUniverse, 'systems'>): Array<{ id: number; name: string }> {
  const out: Array<{ id: number; name: string }> = [];
  for (const s of universe.systems()) {
    if (s.id < 30_000_000 || s.id >= 31_000_000 || s.id === 30_100_000) continue;
    if (s.security >= 0.45 || s.regionName === 'Pochven' || s.name.length < SEARCH_MIN) continue;
    out.push({ id: s.id, name: s.name });
  }
  return out.sort((a, b) => a.id - b.id);
}

export interface StructureScanDeps {
  /** Linked characters with both structure scopes, of the whole instance. */
  scanners: ScopedCharacters;
  pilots: Pick<PilotDirectory, 'affiliation'>;
  search: AccessStructureSearch;
  cache: Pick<AccessStructureCache, 'replace' | 'lookedUp'>;
  universe: Pick<RoutingUniverse, 'systems'>;
  clock: Clock;
}

/**
 * Fills in the structures each alliance (else corporation) may use across the space a cyno can be
 * lit in, so the jump planner's filter knows them before anyone looks a system up: one character
 * of each group with both structure scopes searches the systems its group has not searched for a
 * day, a few each run. What it finds is shared with its group. A character EVE refuses gives way
 * to the next of its group; a system EVE does not answer for waits for the next run, and three in
 * a row stop the run.
 */
export class StructureScan {
  private space: Array<{ id: number; name: string }> | null = null;

  constructor(private readonly deps: StructureScanDeps) {}

  async run(): Promise<{ groups: number; searched: number; failed: boolean; reason?: string }> {
    const { scanners, pilots, search, cache, clock } = this.deps;
    const space = (this.space ??= cynoSpace(this.deps.universe));
    const groups = new Map<string, { group: SearchGroup; characters: number[] }>();
    for (const id of await scanners.withScopes([STRUCTURE_SEARCH_SCOPE, UNIVERSE_STRUCTURES_SCOPE])) {
      const a = await pilots.affiliation(id).catch(() => null);
      if (!a) continue;
      const key = a.allianceId !== null ? `a${a.allianceId}` : `c${a.corporationId}`;
      const entry = groups.get(key) ?? {
        group: { corporationId: a.allianceId !== null ? null : a.corporationId, allianceId: a.allianceId },
        characters: [],
      };
      entry.characters.push(id);
      groups.set(key, entry);
    }
    let searched = 0;
    for (const { group, characters } of groups.values()) {
      const now = clock.now();
      const fresh = new Set(
        await cache.lookedUp(
          groupViewer(group),
          space.map((s) => s.id),
          now - STRUCTURE_SCAN_EVERY_MS,
        ),
      );
      const queue = space.filter((s) => !fresh.has(s.id)).slice(0, PER_GROUP);
      const scanners = [...characters];
      let down: string | null = null;
      let failures = 0;
      const work = async () => {
        for (
          let system = queue.shift();
          system && down === null && scanners.length > 0;
          system = queue.shift()
        ) {
          const characterId = scanners[0]!;
          try {
            const found = await search.structuresIn(characterId, system);
            await cache.replace(characterId, system.id, found, clock.now(), {
              corporationId: group.corporationId,
              allianceId: group.allianceId,
            });
            searched++;
            failures = 0;
          } catch (error) {
            if (error instanceof EsiStructuresError && error.reason !== 'unavailable') {
              // This character may not search (scope, login): the next of its group takes over.
              if (scanners[0] === characterId) scanners.shift();
              queue.unshift(system);
              continue;
            }
            // EVE did not answer for this system: it is searched again next run.
            if (++failures >= FAILURES_IN_A_ROW)
              down = error instanceof Error ? error.message : String(error);
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(AT_ONCE, queue.length) }, work));
      if (down !== null) return { groups: groups.size, searched, failed: true, reason: down };
    }
    return { groups: groups.size, searched, failed: false };
  }
}
