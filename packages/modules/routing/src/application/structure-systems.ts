import { requireAccount, type Actor } from '@darkbeacon/core';
import type { StructureSystemsDto } from '@darkbeacon/shared';
import type {
  AccessStructureCache,
  PilotDirectory,
  PublicStructureRepository,
  PublicStructuresByType,
} from '../ports/index.js';
import { STRUCTURE_SEARCH_SCOPE, UNIVERSE_STRUCTURES_SCOPE } from '../domain/structures.js';

export interface StructureSystemsDeps {
  publicStructures: PublicStructuresByType & Pick<PublicStructureRepository, 'listedAt'>;
  /**
   * The structures the viewer's characters found when systems were looked up (access lists
   * included); without it only the public catalogue counts.
   */
  access?: {
    cache: Pick<AccessStructureCache, 'systemsWith'>;
    /** With `scopes`, `access` says whether any of my characters may search for structures. */
    pilots: Pick<PilotDirectory, 'charactersOf'> & Partial<Pick<PilotDirectory, 'scopes'>>;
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
    const [rows, mine, listedAt, searching] = await Promise.all([
      this.deps.publicStructures.systemsWith(types),
      this.mine(account.id, types),
      this.deps.publicStructures.listedAt(),
      this.searching(account.id),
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
      // None of my characters may search for the structures they may use (or, without a way to
      // tell, nothing is known yet: the catalogue was never read and they found none).
      access: (searching ?? (listedAt !== null || mine.length > 0)) ? null : 'scope',
    };
  }

  /** Whether any of my characters holds both structure scopes; null when that cannot be told. */
  private async searching(accountId: string): Promise<boolean | null> {
    const pilots = this.deps.access?.pilots;
    if (!pilots?.scopes) return null;
    const characters = await pilots.charactersOf(accountId);
    for (const c of characters) {
      const scopes = await pilots.scopes(c.id).catch(() => [] as string[]);
      if (scopes.includes(STRUCTURE_SEARCH_SCOPE) && scopes.includes(UNIVERSE_STRUCTURES_SCOPE)) return true;
    }
    return false;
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
