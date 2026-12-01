import type { Clock } from '@darkbeacon/core';
import { EsiStructuresError } from '../domain/bridges.js';
import type { AccessStructureCache, AccessStructureSearch, RoutingUniverse } from '../ports/index.js';

/** A character's search in a system is made again when this old. */
export const ACCESS_LOOKUP_EVERY_MS = 24 * 60 * 60_000;
/** Searches made again per run (each reads a few structures; ESI's error limit is shared). */
const PER_RUN = 60;

export interface AccessStructureRefreshDeps {
  cache: Pick<AccessStructureCache, 'due' | 'replace' | 'forget' | 'postpone'>;
  search: AccessStructureSearch;
  universe: Pick<RoutingUniverse, 'getSystem'>;
  clock: Clock;
}

/**
 * Keeps what characters' structure searches found from going stale: every search a day old is
 * made again (a run takes the oldest few), so a structure unanchored, renamed or newly anchored
 * in a system someone looked up shows within a day. A character that may no longer search (scope
 * gone, refused) has its search there forgotten; one whose login is out keeps what it found for
 * another day; when EVE does not answer the run stops and the rest wait for the next one.
 */
export class AccessStructureRefresh {
  constructor(private readonly deps: AccessStructureRefreshDeps) {}

  async run(): Promise<{ searched: number; forgotten: number; postponed: number; failed: boolean }> {
    const { cache, search, universe, clock } = this.deps;
    const now = clock.now();
    const due = await cache.due(now - ACCESS_LOOKUP_EVERY_MS, PER_RUN);
    let searched = 0;
    let forgotten = 0;
    let postponed = 0;
    for (const { characterId, solarSystemId } of due) {
      const system = universe.getSystem(solarSystemId);
      if (!system) {
        await cache.forget(characterId, solarSystemId);
        forgotten++;
        continue;
      }
      try {
        const found = await search.structuresIn(characterId, { id: solarSystemId, name: system.name });
        await cache.replace(characterId, solarSystemId, found, clock.now());
        searched++;
      } catch (error) {
        if (error instanceof EsiStructuresError && error.reason === 'no-token') {
          await cache.postpone(characterId, solarSystemId, clock.now());
          postponed++;
          continue;
        }
        if (error instanceof EsiStructuresError && error.reason !== 'unavailable') {
          await cache.forget(characterId, solarSystemId);
          forgotten++;
          continue;
        }
        return { searched, forgotten, postponed, failed: true };
      }
    }
    return { searched, forgotten, postponed, failed: false };
  }
}
