import { requireAccount, type Actor } from '@darkbeacon/core';
import type { StructureSystemsDto } from '@darkbeacon/shared';
import type { PublicStructureRepository, PublicStructuresByType } from '../ports/index.js';

export interface StructureSystemsDeps {
  publicStructures: PublicStructuresByType & Pick<PublicStructureRepository, 'listedAt'>;
}

/**
 * Where public Upwell structures of some types stand, for the jump planner's landings (a pilot
 * who docks at Keepstars lights cynos where one is). Only the shared public catalogue: structures
 * a viewer's characters may use are found by searching one system at a time, which does not
 * scale to all of known space, and a map's own structure notes are read through the map.
 */
export class StructureSystems {
  constructor(private readonly deps: StructureSystemsDeps) {}

  async list(actor: Actor | null, typeIds: readonly number[]): Promise<StructureSystemsDto> {
    requireAccount(actor);
    const types = [...new Set(typeIds)];
    const [rows, listedAt] = await Promise.all([
      this.deps.publicStructures.systemsWith(types),
      this.deps.publicStructures.listedAt(),
    ]);
    const bySystem = new Map<number, Set<number>>();
    for (const row of rows) {
      const set = bySystem.get(row.solarSystemId);
      if (set) set.add(row.typeId);
      else bySystem.set(row.solarSystemId, new Set([row.typeId]));
    }
    return {
      systems: [...bySystem]
        .sort(([a], [b]) => a - b)
        .map(([solarSystemId, set]) => ({ solarSystemId, typeIds: [...set].sort((a, b) => a - b) })),
      // Never read: no linked character holds the scope the details need.
      access: listedAt === null ? 'scope' : null,
    };
  }
}
