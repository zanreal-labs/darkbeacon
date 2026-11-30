import { requireAccount, type Actor } from '@darkbeacon/core';
import type { StructureSystemsDto } from '@darkbeacon/shared';
import type {
  AccessStructureCache,
  PilotDirectory,
  PublicStructureRepository,
  PublicStructuresByType,
} from '../ports/index.js';

export interface StructureSystemsDeps {
  publicStructures: PublicStructuresByType & Pick<PublicStructureRepository, 'listedAt'>;
  /**
   * The structures the viewer's characters found when systems were looked up (access lists
   * included); without it only the public catalogue counts.
   */
  access?: {
    cache: Pick<AccessStructureCache, 'systemsWith'>;
    pilots: Pick<PilotDirectory, 'charactersOf'>;
  };
}

/**
 * Where Upwell structures of some types stand, for the jump planner's landings (a pilot who docks
 * at Keepstars lights cynos where one is): the shared public catalogue, plus what the viewer's
 * own characters found in systems someone looked up (System info, hovering or adding a system),
 * since searching every system of known space for the structures they may use does not scale. A
 * map's own structure notes are read through the map.
 */
export class StructureSystems {
  constructor(private readonly deps: StructureSystemsDeps) {}

  async list(actor: Actor | null, typeIds: readonly number[]): Promise<StructureSystemsDto> {
    const account = requireAccount(actor);
    const types = [...new Set(typeIds)];
    const [rows, mine, listedAt] = await Promise.all([
      this.deps.publicStructures.systemsWith(types),
      this.mine(account.id, types),
      this.deps.publicStructures.listedAt(),
    ]);
    const bySystem = new Map<number, Set<number>>();
    for (const row of [...rows, ...mine]) {
      const set = bySystem.get(row.solarSystemId);
      if (set) set.add(row.typeId);
      else bySystem.set(row.solarSystemId, new Set([row.typeId]));
    }
    return {
      systems: [...bySystem]
        .sort(([a], [b]) => a - b)
        .map(([solarSystemId, set]) => ({ solarSystemId, typeIds: [...set].sort((a, b) => a - b) })),
      // Never read: no linked character holds the scope the details need.
      access: listedAt === null && mine.length === 0 ? 'scope' : null,
    };
  }

  private async mine(accountId: string, types: readonly number[]) {
    const access = this.deps.access;
    if (!access || types.length === 0) return [];
    const characters = await access.pilots.charactersOf(accountId);
    return access.cache.systemsWith(
      characters.map((c) => c.id),
      types,
    );
  }
}
