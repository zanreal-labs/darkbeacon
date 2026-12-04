import { requireAccount, type Actor, type Clock } from '@darkbeacon/core';
import type { KnownStructureDto, KnownStructuresDto } from '@darkbeacon/shared';
import { EsiStructuresError } from '../domain/bridges.js';
import { STRUCTURE_SCAN_EVERY_MS } from './structure-scan.js';
import type { StructureStatusBook } from './structure-status.js';
import { structureViewer } from './structure-viewer.js';
import {
  mergeKnownStructures,
  STRUCTURE_SEARCH_SCOPE,
  UNIVERSE_STRUCTURES_SCOPE,
  type CorporationBook,
  type UpwellStructure,
} from '../domain/structures.js';
import type {
  AccessStructureCache,
  AccessStructureSearch,
  CorporationNames,
  PilotDirectory,
  PublicStructureRepository,
  PublicStructureSource,
  RoutingUniverse,
  ScopedCharacters,
  SearchGroup,
  StationCatalog,
  StructureViewer,
} from '../ports/index.js';

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

/** ESI's list of public structures is read about once a day (it caches it for an hour). */
export const PUBLIC_STRUCTURES_EVERY_MS = 23 * HOUR;
/** A public structure's details are read again when this old (names and owners change rarely). */
const DETAILS_FOR_MS = 7 * DAY;
/** Characters tried for a working access token before giving up on a refresh. */
const TOKEN_TRIES = 5;

export interface PublicStructureCatalogDeps {
  repo: PublicStructureRepository;
  source: PublicStructureSource;
  /** Linked characters whose grant reads structures. */
  characters: ScopedCharacters;
  tokens: Pick<PilotDirectory, 'accessToken'>;
  clock: Clock;
}

/**
 * The public Upwell structures of New Eden, shared by every account: ESI's
 * `GET /universe/structures` lists their ids (no login), and `GET /universe/structures/{id}`
 * (scope `esi-universe.read_structures.v1`) gives each one's name, system, type and owner. Any
 * linked character holding that scope can read a public structure, so the catalogue borrows the
 * first one that has a working token; without one nothing is read. Run about daily on one
 * process: details are read for new structures and ones a week old, and structures no longer
 * listed are dropped.
 */
export class PublicStructureCatalog {
  constructor(private readonly deps: PublicStructureCatalogDeps) {}

  /** Reads the catalogue when it is due (or `force`); null when it was not read. */
  async refresh(
    options: { force?: boolean } = {},
  ): Promise<{ listed: number; read: number; removed: number; failed: number } | null> {
    const { repo, source, clock } = this.deps;
    const now = clock.now();
    const listedAt = await repo.listedAt();
    if (!options.force && listedAt !== null && now - listedAt < PUBLIC_STRUCTURES_EVERY_MS) return null;
    const token = await this.token();
    if (!token) return null;
    const ids = await source.publicIds();
    const listed = new Set(ids);
    const known = await repo.readTimes();
    const gone = [...known.keys()].filter((id) => !listed.has(id));
    const stale = [...listed].filter((id) => {
      const at = known.get(id);
      return at === undefined || now - at > DETAILS_FOR_MS;
    });
    const reads = stale.length > 0 ? await source.read(stale, token) : { found: [], refused: [], failed: [] };
    await repo.save(reads.found, now);
    // A listed structure ESI refuses or no longer knows is not kept; it is asked for again tomorrow.
    await repo.remove([...gone, ...reads.refused]);
    await repo.markListed(now);
    return {
      listed: listed.size,
      read: reads.found.length,
      removed: gone.length + reads.refused.length,
      failed: reads.failed.length,
    };
  }

  /** Linked characters whose grant reads structures (none: the catalogue cannot be read). */
  async readers(): Promise<number> {
    return (await this.deps.characters.withScopes([UNIVERSE_STRUCTURES_SCOPE])).length;
  }

  private async token(): Promise<string | null> {
    const ids = await this.deps.characters.withScopes([UNIVERSE_STRUCTURES_SCOPE]);
    for (const id of ids.slice(0, TOKEN_TRIES)) {
      const token = await this.deps.tokens.accessToken(id).catch(() => null);
      if (token) return token;
    }
    return null;
  }
}

export interface KnownStructuresDeps {
  stations: Pick<StationCatalog, 'stationsIn'>;
  universe: Pick<RoutingUniverse, 'getSystem'>;
  publicStructures: Pick<PublicStructureRepository, 'inSystems'>;
  /** The structures the viewer's characters may use; without it they are never searched. */
  search?: AccessStructureSearch;
  pilots: Pick<PilotDirectory, 'charactersOf' | 'scopes' | 'affiliation'>;
  /** Owners' names and tickers; without it owners are shown by id. */
  owners?: CorporationNames;
  /**
   * Keeps what each search found, for the jump planner, and stands in for a search EVE does not
   * answer; without it nothing is kept.
   */
  cache?: AccessStructureCache;
  /** Fuel, state and timers of the viewer's corporations' structures; without it none are shown. */
  status?: Pick<StructureStatusBook, 'forAccount' | 'inSystems'>;
  clock?: Clock;
}

/** A structure noted on a map, as far as matching it with EVE's reading goes. */
export interface NotedStructure {
  name: string;
  owner: { id: number | null } | null;
}

const plain = (name: string) => name.trim().toLowerCase();

/**
 * Whether a structure noted on a map is this one read from EVE: the same owner, and the same name
 * with or without EVE's "<System> - " prefix.
 */
export function sameStructure(
  noted: NotedStructure,
  eve: { name: string; ownerCorporationId: number },
  systemName: string,
): boolean {
  if (noted.owner?.id !== eve.ownerCorporationId) return false;
  const prefix = `${plain(systemName)} - `;
  const name = plain(eve.name);
  const bare = name.startsWith(prefix) ? name.slice(prefix.length) : name;
  return plain(noted.name) === name || plain(noted.name) === bare;
}

/** ESI's search wants at least 3 characters (`minLength: 3`, https://esi.evetech.net/meta/openapi.json). */
const SEARCH_MIN = 3;
/** Character and system searches run at once (each reads up to eight structures at a time). */
const SEARCHES = 2;
/** Solar system ids from here on are wormhole space (J-space, Thera, Pochven's are below). */
const WORMHOLE_SPACE = 31_000_000;

/**
 * The stations and Upwell structures of some systems, as EVE says: NPC stations (static data, for
 * everyone), public structures (the shared catalogue) and those on access lists: what the
 * viewer's characters find, and what anyone of their alliance (else corporation) found there in
 * the last day, kept for the jump planner. Ansiblex gates are left out: the map's bridges show them.
 */
export class KnownStructures {
  constructor(private readonly deps: KnownStructuresDeps) {}

  async list(actor: Actor | null, solarSystemIds: readonly number[]): Promise<KnownStructuresDto> {
    const account = requireAccount(actor);
    const systems = [...new Set(solarSystemIds)];
    const stations = systems.flatMap((id) => this.deps.stations.stationsIn(id));
    // EVE's structure search is asked about known space only; in a wormhole the structures worth
    // listing are my corporations' own, read with their fuel and timers.
    const kspace = systems.filter((id) => id < WORMHOLE_SPACE);
    const [publicRows, access, ours] = await Promise.all([
      this.deps.publicStructures.inSystems(systems),
      kspace.length > 0
        ? this.access(account.id, kspace)
        : Promise.resolve({ rows: [] as UpwellStructure[], problem: null }),
      this.deps.status?.forAccount(account.id, systems).catch(() => []) ?? Promise.resolve([]),
    ]);
    // My corporations' structures are there even when no search found them yet.
    const accessRows = [...access.rows, ...ours];
    const owners = await this.owners([...publicRows, ...accessRows]);
    const statuses = new Map(ours.map((s) => [s.structureId, s.status]));
    return {
      structures: mergeKnownStructures({
        stations,
        public: publicRows,
        access: accessRows,
        owners,
        statuses,
      }),
      access: access.problem,
    };
  }

  /**
   * What the account's characters may use in each system: what its alliance (else corporation)
   * found there in the last day, and for the other systems what its characters with both structure
   * scopes find now (shared with their group). Without such a character, what the group found is
   * all there is.
   */
  private async access(
    accountId: string,
    systems: readonly number[],
  ): Promise<{ rows: UpwellStructure[]; problem: KnownStructuresDto['access'] }> {
    const { search, cache, clock } = this.deps;
    const viewer = await structureViewer(this.deps.pilots, accountId);
    const able: number[] = [];
    for (const character of viewer.characters) {
      const scopes = await this.deps.pilots.scopes(character.id);
      if (scopes.includes(STRUCTURE_SEARCH_SCOPE) && scopes.includes(UNIVERSE_STRUCTURES_SCOPE))
        able.push(character.id);
    }
    const rows: UpwellStructure[] = [];
    if (!search || able.length === 0) {
      if (cache) rows.push(...(await cache.inSystems(viewer, systems).catch(() => [])));
      return { rows, problem: 'scope' };
    }
    // Searched by the group less than a day ago (a lookup, or the scan): what it found is kept, so
    // a range of systems looked up at once asks EVE only for the ones nobody searched lately.
    const since = (clock?.now() ?? Date.now()) - STRUCTURE_SCAN_EVERY_MS;
    const recent = new Set(cache ? await cache.lookedUp(viewer, systems, since).catch(() => []) : []);
    if (cache && recent.size > 0) rows.push(...(await cache.inSystems(viewer, [...recent]).catch(() => [])));
    // Structures are named "<System> - <Name>"; a name shorter than the search allows is skipped.
    const named = systems.flatMap((id) => {
      const system = this.deps.universe.getSystem(id);
      return !recent.has(id) && system && system.name.length >= SEARCH_MIN ? [{ id, name: system.name }] : [];
    });
    const queue = able.flatMap((characterId) => named.map((system) => ({ characterId, system })));
    const failed = { any: false };
    const run = async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        try {
          const found = await search.structuresIn(next.characterId, next.system);
          rows.push(...found);
          await this.keep(next.characterId, next.system.id, found, viewer.groupOf(next.characterId));
        } catch (error) {
          // A grant that lost a scope meanwhile is simply not asked; anything else is EVE failing.
          if (error instanceof EsiStructuresError && error.reason === 'no-scope') continue;
          const kept = await this.kept(viewer, next.system.id);
          if (kept.length > 0) rows.push(...kept);
          else failed.any = true;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(SEARCHES, queue.length) }, run));
    return { rows, problem: failed.any ? 'unavailable' : null };
  }

  /** Keeps what a search found; a cache that fails to write loses nothing the viewer sees. */
  private async keep(
    characterId: number,
    systemId: number,
    found: readonly UpwellStructure[],
    group: SearchGroup,
  ): Promise<void> {
    const { cache, clock } = this.deps;
    if (!cache) return;
    await cache
      .replace(characterId, systemId, found, clock?.now() ?? Date.now(), group)
      .catch(() => undefined);
  }

  private async kept(viewer: StructureViewer, systemId: number): Promise<UpwellStructure[]> {
    return (await this.deps.cache?.inSystems(viewer, [systemId]).catch(() => [])) ?? [];
  }

  /**
   * The structures of a system read from EVE (any corporation's, with fuel and timers) that are
   * noted on a map: the same owner and name, with or without EVE's "<System> - " prefix. For the
   * members of that map, whether or not they have a character in the owning corporation; the
   * caller checks that the viewer may read the map's notes.
   */
  async notedOnMap(solarSystemId: number, noted: readonly NotedStructure[]): Promise<KnownStructureDto[]> {
    if (!this.deps.status || noted.length === 0) return [];
    const systemName = this.deps.universe.getSystem(solarSystemId)?.name ?? '';
    const read = await this.deps.status.inSystems([solarSystemId]).catch(() => []);
    const matched = read.filter((s) => noted.some((n) => sameStructure(n, s, systemName)));
    if (matched.length === 0) return [];
    return mergeKnownStructures({
      stations: [],
      public: [],
      access: matched,
      owners: await this.owners(matched),
      statuses: new Map(matched.map((s) => [s.structureId, s.status])),
    });
  }

  private async owners(rows: readonly UpwellStructure[]): Promise<CorporationBook> {
    const ids = [
      ...new Set(rows.flatMap((r) => (r.ownerCorporationId === null ? [] : [r.ownerCorporationId]))),
    ];
    if (ids.length === 0 || !this.deps.owners) return new Map();
    return this.deps.owners.corporations(ids).catch(() => new Map());
  }
}
