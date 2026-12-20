import type { Clock } from '@darkbeacon/core';
import type { StructureStatusDto } from '@darkbeacon/shared';
import { EsiStructuresError } from '../domain/bridges.js';
import type { UpwellStructure } from '../domain/structures.js';
import type { PilotDirectory, ScopedCharacters } from '../ports/index.js';

/** The ESI scope of `GET /corporations/{corporation_id}/structures` (with the Station_Manager role). */
export const CORPORATION_STRUCTURES_READ_SCOPE = 'esi-corporations.read_structures.v1';

/** ESI caches a corporation's structures for an hour: read each corporation about that often. */
export const STRUCTURE_STATUS_EVERY_MS = 55 * 60_000;
/** How often the server looks for corporations due a read. */
export const STRUCTURE_STATUS_CHECK_MS = 5 * 60_000;
/** Characters of one corporation tried (a token, the role) before giving up until the next round. */
const TRIES = 5;
/** NPC corporations' ids lie below this; they own no structures, and asking ESI is a 403. */
const PLAYER_CORPORATIONS = 2_000_000;

/** One of a corporation's structures with how it stands. */
export interface CorporationStructure extends UpwellStructure {
  ownerCorporationId: number;
  status: StructureStatusDto;
}

/**
 * ESI `GET /corporations/{corporation_id}/structures` of the character's corporation, every
 * structure with its fuel, state and timers. Throws `EsiStructuresError`: `forbidden` without
 * the Station_Manager role, `no-token` without a working grant of the scope.
 */
export interface CorporationStructureReader {
  structures(characterId: number): Promise<{ corporationId: number; structures: CorporationStructure[] }>;
}

/** The structures of corporations as last read, replaced whole at each read. */
export interface CorporationStructureRepository {
  replace(corporationId: number, structures: readonly CorporationStructure[], readAt: number): Promise<void>;
  /** When each of these corporations was last read (left out: never). */
  readTimes(corporationIds: readonly number[]): Promise<Map<number, number>>;
  /** The structures of these corporations, in these systems when given. */
  ofCorporations(
    corporationIds: readonly number[],
    solarSystemIds?: readonly number[],
  ): Promise<CorporationStructure[]>;
  /** The structures of every corporation read, in these systems. */
  inSystems(solarSystemIds: readonly number[]): Promise<CorporationStructure[]>;
  /** Every structure read. */
  all(): Promise<CorporationStructure[]>;
}

export interface StructureStatusDeps {
  reader: CorporationStructureReader;
  repo: CorporationStructureRepository;
  /** Linked characters whose grant reads corporation structures. */
  characters: ScopedCharacters;
  pilots: Pick<PilotDirectory, 'affiliation' | 'charactersOf'>;
  clock: Clock;
}

/** How long the fuel's history goes back. */
export const FUEL_HISTORY_MS = 90 * 24 * 60 * 60_000;
/** A move of when fuel runs out smaller than this is ESI rounding, not news for the history. */
const FUEL_MOVE_MS = 60 * 60_000;

/**
 * The fuel's history after a read: the last one carried on, with this read's fuel end added when
 * it moved (or when there is none yet), trimmed to `FUEL_HISTORY_MS` (the last entry before the
 * window stays, to draw from).
 */
export function fuelHistory(
  previous: StructureStatusDto | undefined,
  now: StructureStatusDto,
  at: number,
): NonNullable<StructureStatusDto['fuelHistory']> {
  const history = [
    ...(previous?.fuelHistory ??
      (previous ? [{ at: previous.readAt, fuelExpires: previous.fuelExpires }] : [])),
  ];
  const last = history.at(-1);
  const moved =
    !last ||
    (last.fuelExpires === null) !== (now.fuelExpires === null) ||
    (last.fuelExpires !== null &&
      now.fuelExpires !== null &&
      Math.abs(last.fuelExpires - now.fuelExpires) >= FUEL_MOVE_MS);
  if (moved) history.push({ at, fuelExpires: now.fuelExpires });
  const keepFrom = history.findIndex((h) => h.at >= at - FUEL_HISTORY_MS);
  if (keepFrom === -1) return history.slice(-1);
  return keepFrom === 0 ? history : history.slice(keepFrom - 1);
}

/**
 * Fuel, state and timers of my corporations' structures. Optional: a corporation is read only
 * while one of its linked characters granted corporation structures (the scope the jump bridges
 * use) and has the Station_Manager role in game; each is read about hourly (ESI's cache) by the
 * first such character with a working token. Only accounts with a character in the corporation
 * see its structures.
 */
export class StructureStatusBook {
  constructor(private readonly deps: StructureStatusDeps) {}

  /**
   * When each corporation nobody could read was last tried: asked again only as often as one that
   * answers, since every refusal (403) counts against ESI's error limit.
   */
  private readonly refusedAt = new Map<number, number>();

  /** Reads the corporations that are due; what it did, for the log. */
  async refresh(): Promise<{ read: number; structures: number; refused: number; failed: number }> {
    const { characters, pilots, repo, clock } = this.deps;
    const ids = await characters.withScopes([CORPORATION_STRUCTURES_READ_SCOPE]);
    const byCorporation = new Map<number, number[]>();
    for (const id of ids) {
      const corporationId = (await pilots.affiliation(id).catch(() => null))?.corporationId;
      if (!corporationId || corporationId < PLAYER_CORPORATIONS) continue;
      byCorporation.set(corporationId, [...(byCorporation.get(corporationId) ?? []), id]);
    }
    const now = clock.now();
    const read = await repo.readTimes([...byCorporation.keys()]);
    const result = { read: 0, structures: 0, refused: 0, failed: 0 };
    for (const [corporationId, members] of byCorporation) {
      const at = read.get(corporationId);
      if (at !== undefined && now - at < STRUCTURE_STATUS_EVERY_MS) continue;
      const refused = this.refusedAt.get(corporationId);
      if (refused !== undefined && now - refused < STRUCTURE_STATUS_EVERY_MS) continue;
      const outcome = await this.readCorporation(corporationId, members.slice(0, TRIES));
      if (outcome === 'refused') {
        result.refused++;
        this.refusedAt.set(corporationId, now);
      } else if (outcome === 'failed') result.failed++;
      else {
        this.refusedAt.delete(corporationId);
        result.read++;
        result.structures += outcome;
      }
    }
    return result;
  }

  /** The structures of the account's characters' corporations, in these systems when given. */
  async forAccount(accountId: string, solarSystemIds?: readonly number[]): Promise<CorporationStructure[]> {
    const corporations = await this.corporationsOf(accountId);
    if (corporations.length === 0) return [];
    return this.deps.repo.ofCorporations(corporations, solarSystemIds);
  }

  /**
   * The structures read in these systems, whatever corporation owns them: for the members of a map
   * on which they are noted (see `KnownStructures.notedOnMap`).
   */
  inSystems(solarSystemIds: readonly number[]): Promise<CorporationStructure[]> {
    return solarSystemIds.length === 0 ? Promise.resolve([]) : this.deps.repo.inSystems(solarSystemIds);
  }

  private async corporationsOf(accountId: string): Promise<number[]> {
    const characters = await this.deps.pilots.charactersOf(accountId);
    const found = new Set<number>();
    for (const c of characters) {
      const corporationId = (await this.deps.pilots.affiliation(c.id).catch(() => null))?.corporationId;
      if (corporationId) found.add(corporationId);
    }
    return [...found];
  }

  /**
   * Reads a corporation with the first of its characters that may: the number of structures read,
   * `refused` when none has the role or a token, `failed` when EVE did not answer.
   */
  private async readCorporation(
    corporationId: number,
    members: readonly number[],
  ): Promise<number | 'refused' | 'failed'> {
    for (const characterId of members) {
      try {
        const answer = await this.deps.reader.structures(characterId);
        // A character that moved corporation since identity last looked answers for its new one.
        if (answer.corporationId !== corporationId) continue;
        const now = this.deps.clock.now();
        const before = new Map(
          (await this.deps.repo.ofCorporations([corporationId])).map((s) => [s.structureId, s.status]),
        );
        const structures = answer.structures.map((s) => ({
          ...s,
          status: { ...s.status, fuelHistory: fuelHistory(before.get(s.structureId), s.status, now) },
        }));
        await this.deps.repo.replace(corporationId, structures, now);
        return answer.structures.length;
      } catch (error) {
        if (error instanceof EsiStructuresError && error.reason !== 'unavailable') continue;
        return 'failed';
      }
    }
    return 'refused';
  }
}
