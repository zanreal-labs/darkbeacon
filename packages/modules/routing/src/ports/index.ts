import type {
  ConnectionDto,
  MapRoutingSettingsDto,
  MapSystemDto,
  RoutePreferencesDto,
  RouteWatchFrom,
  RouteWatchMode,
  RouteWatchRouteDto,
  StationDto,
  UniverseSystemDto,
} from '@darkbeacon/shared';
import type { BridgePilot } from '../domain/bridges.js';
import type { Invasion } from '../domain/modes.js';
import type { RoutedEdge } from '../domain/options.js';
import type { CorporationBook, UpwellStructure } from '../domain/structures.js';
import type { WatchState } from '../domain/watches.js';

export type { Clock, EventLog, MapAccess, UnitOfWork } from '@darkbeacon/core';

/** Static game data the router needs (satisfied by the universe catalog). */
export interface RoutingUniverse {
  getSystem(solarSystemId: number): UniverseSystemDto | null;
  /** Every known system. */
  systems(): Iterable<UniverseSystemDto>;
  gateNeighbours(solarSystemId: number): readonly number[];
}

/** A map's chain as mapping stores it (composed from mapping in the server). */
export interface ChainSource {
  /**
   * Null when the map does not exist. `own`: the map's own rows only, also on a map that merges
   * others (what its public link shows); else the chain its members see.
   */
  chain(
    mapId: string,
    options?: { own?: boolean },
  ): Promise<{
    systems: Array<Pick<MapSystemDto, 'solarSystemId' | 'visible'> & Partial<Pick<MapSystemDto, 'status'>>>;
    connections: ConnectionDto[];
  } | null>;
}

/**
 * More two-way links for a map's routes: its Ansiblex jump bridges, EVE-Scout's Thera and Turnur
 * holes, or a plugin's. Sources are asked on every recompute; edges between systems the stargates
 * already link are ignored. Each edge says what route options look at (`state`, `origin`).
 */
export interface RouteEdgeSource {
  /** `own`: for the map's own chain (see `ChainSource`), so nothing of the maps it merges. */
  edges(mapId: string, options?: { own?: boolean }): Promise<RoutedEdge[]>;
}

/** Hubs chosen by a map's managers and by each account, in their chosen order. */
export interface HubRepository {
  mapHubs(mapId: string): Promise<number[]>;
  setMapHubs(mapId: string, solarSystemIds: readonly number[]): Promise<void>;
  personalHubs(accountId: string): Promise<number[]>;
  setPersonalHubs(accountId: string, solarSystemIds: readonly number[]): Promise<void>;
  forgetMap(mapId: string): Promise<void>;
}

/** Characters as identity and ESI know them. */
export interface PilotDirectory {
  /** Account that owns a linked character, null when it is not linked. */
  ownerOf(characterId: number): Promise<string | null>;
  /** Public security status from ESI, null when ESI does not know the character. */
  securityStatus(characterId: number): Promise<number | null>;
  /** ESI scopes of the character's grant; empty without a working token. */
  scopes(characterId: number): Promise<string[]>;
  accessToken(characterId: number): Promise<string | null>;
  /** The account's linked characters. */
  charactersOf(accountId: string): Promise<Array<{ id: number; name: string }>>;
  /** Corporation and alliance of a linked character (as identity last read them); null when not linked. */
  affiliation(characterId: number): Promise<{ corporationId: number; allianceId: number | null } | null>;
}

/** ESI `POST /ui/autopilot/waypoint`. Throws when ESI refuses. */
export interface WaypointGateway {
  setWaypoint(
    accessToken: string,
    request: { destinationId: number; clearOtherWaypoints: boolean; addToBeginning: boolean },
  ): Promise<void>;
}

/** How the Triglavian invasion left known-space systems (static data). */
export interface InvasionLookup {
  of(solarSystemId: number): Invasion | null;
}

/** An Ansiblex jump bridge as a map keeps it; `a` is the system with the lower id. */
export interface BridgeRecord {
  id: string;
  mapId: string;
  a: number;
  b: number;
  dangerous: boolean;
  source: 'paste' | 'esi';
  structureId: number | null;
  structureName: string | null;
  /** Who owns it, when ESI said (found through ESI); null for bridges pasted by hand. */
  ownerCorporationId: number | null;
  ownerAllianceId: number | null;
  createdAt: number;
}

export type NewBridge = Omit<BridgeRecord, 'id' | 'createdAt'>;

export interface BridgeRepository {
  list(mapId: string): Promise<BridgeRecord[]>;
  find(mapId: string, id: string): Promise<BridgeRecord | null>;
  /** Adds bridges not on the map yet (by their pair) and updates the others; returns both. */
  upsert(
    bridges: readonly NewBridge[],
    options: { id(): string; now: number; keepDangerous: boolean },
  ): Promise<{ added: BridgeRecord[]; updated: BridgeRecord[]; known: number }>;
  setDangerous(mapId: string, id: string, dangerous: boolean): Promise<BridgeRecord | null>;
  remove(mapId: string, ids: readonly string[]): Promise<void>;
  forgetMap(mapId: string): Promise<void>;
}

/** An Ansiblex structure as ESI names it: the system it stands in, its in-game name and owner. */
export interface AnsiblexStructure {
  structureId: number;
  solarSystemId: number;
  name: string | null;
  /** The corporation owning it (`owner_id`, `corporation_id`); null when ESI did not say. */
  ownerCorporationId: number | null;
}

/** An Ansiblex of a corporation, as ESI lists its structures. */
export type CorporationAnsiblex = AnsiblexStructure;

/**
 * ESI `GET /corporations/{corporation_id}/structures` (scope `esi-corporations.read_structures.v1`,
 * in-game role Station_Manager), Ansiblexes only. Throws `EsiStructuresError` (domain).
 */
export interface CorporationStructures {
  ansiblexes(characterId: number): Promise<CorporationAnsiblex[]>;
}

/**
 * The Ansiblexes a character may use, whoever owns them (its alliance's gates of other
 * corporations too): ESI's character structure search (`GET /characters/{id}/search`, scope
 * `esi-search.search_structures.v1`) and `GET /universe/structures/{id}` for each hit (scope
 * `esi-universe.read_structures.v1`). Throws `EsiStructuresError` (domain); `no-scope` when the
 * grant lacks one of the two.
 */
export interface CharacterStructureSearch {
  ansiblexes(characterId: number): Promise<AnsiblexStructure[]>;
}

/**
 * The alliance of each corporation, from ESI's public `GET /corporations/{id}` (`alliance_id`,
 * absent for corporations in none: null). Each corporation is asked once however often it is
 * named; one that could not be read is left out of the answer.
 */
export interface CorporationAlliances {
  alliancesOf(corporationIds: readonly number[]): Promise<Map<number, number | null>>;
}

/** Distances between known-space systems (static data); null when one has no position. */
export interface SystemDistances {
  lightYears(a: number, b: number): number | null;
}

/** Who holds sovereignty over a system (ESI sovereignty map); null when nobody or not known. */
export interface SovereigntyLookup {
  holderOf(solarSystemId: number): number | null;
}

/** One public signature of EVE-Scout's Thera and Turnur lists. */
export interface EveScoutSignature {
  id: string;
  /** The hub side: Thera (31000005) or Turnur (30002086). */
  hubSystemId: number;
  hubSignature: string | null;
  solarSystemId: number;
  signature: string | null;
  whType: string | null;
  /** True when the `whType` side is the hub's (the far side is a K162); null when not told. */
  whExitsOutward?: boolean | null;
  maxShipSize: string | null;
  remainingHours: number | null;
  expiresAt: number | null;
  /** When a scout last reported on the hole (`updated_at`). */
  updatedAt?: number | null;
  /** EVE-Scout's `completed`: false while the report is still being written (not checked). */
  completed?: boolean;
}

/** EVE-Scout's public API (`GET /v2/public/signatures`). Throws when it does not answer. */
export interface EveScoutClient {
  signatures(): Promise<EveScoutSignature[]>;
}

/** NPC stations (static data). */
export interface StationCatalog {
  stationsIn(solarSystemId: number): StationDto[];
  station(stationId: number): StationDto | null;
  /** Stations of a Routes By kind that has stations. */
  places(kind: 'securityOffice' | 'blueLoot' | 'redLoot' | 'tradeHubs'): StationDto[];
}

/** Systems with an active ping on a map: temporary route targets (mapping's rally pings). */
export interface PingTargets {
  pinged(mapId: string): Promise<number[]>;
}

/** The viewer's alliance (that of the main character), for which bridges they may use. */
export interface AllianceDirectory {
  /**
   * The alliance of the account's pilot: `characterId`'s when it is one of the account's own
   * characters (the pilot a route is planned for), else the main character's. Null when the
   * account has no character; `allianceId` null when the pilot is in no alliance.
   */
  pilotOf(accountId: string, characterId?: number): Promise<BridgePilot>;
}

/** Route preferences of accounts and routing settings of maps. */
export interface RoutingSettingsRepository {
  preferences(accountId: string): Promise<RoutePreferencesDto | null>;
  setPreferences(accountId: string, preferences: RoutePreferencesDto, now: number): Promise<void>;
  mapSettings(mapId: string): Promise<MapRoutingSettingsDto | null>;
  setMapSettings(mapId: string, settings: MapRoutingSettingsDto, now: number): Promise<void>;
  forgetMap(mapId: string): Promise<void>;
}

/**
 * The catalogue of public Upwell structures, shared by every account (one row per structure;
 * `listedAt` is when ESI's list was last read).
 */
export interface PublicStructureRepository {
  inSystems(solarSystemIds: readonly number[]): Promise<UpwellStructure[]>;
  /** When each stored structure's details were read. */
  readTimes(): Promise<Map<number, number>>;
  /** Adds or replaces structures, their details read at `readAt`. */
  save(structures: readonly UpwellStructure[], readAt: number): Promise<void>;
  remove(structureIds: readonly number[]): Promise<void>;
  /** Stamps every stored structure as listed at `now`. */
  markListed(now: number): Promise<void>;
  /** When ESI's list was last read; null before the first time. */
  listedAt(): Promise<number | null>;
}

/** The public catalogue by structure type: where structures of some types stand. */
export interface PublicStructuresByType {
  /** One entry per system and type among `typeIds`, in no order. */
  systemsWith(typeIds: readonly number[]): Promise<Array<{ solarSystemId: number; typeId: number }>>;
}

/** What reading structures' details through ESI gave. */
export interface StructureReads {
  found: UpwellStructure[];
  /** Refused (403) or gone (404): not readable with that token. */
  refused: number[];
  /** EVE did not answer for these (try again later). */
  failed: number[];
}

/**
 * ESI's public structures: `GET /universe/structures` (no login; ids only) and
 * `GET /universe/structures/{id}` (scope `esi-universe.read_structures.v1`). Throws
 * `EsiStructuresError` when the list cannot be read.
 */
export interface PublicStructureSource {
  publicIds(): Promise<number[]>;
  read(structureIds: readonly number[], accessToken: string): Promise<StructureReads>;
}

/**
 * The structures in a system a character may use, public or not: its structure search for the
 * system's name (structures are named "<System> - <Name>"), then each hit's details, keeping
 * those standing in that system. Throws `EsiStructuresError` (domain); `no-scope` when the grant
 * lacks the search or the structure reads.
 */
export interface AccessStructureSearch {
  structuresIn(characterId: number, system: { id: number; name: string }): Promise<UpwellStructure[]>;
}

/**
 * Who reads what characters' structure searches found: an account's characters, and the
 * corporations and alliances they are in. A search is shared with the searcher's alliance, else
 * its corporation.
 */
export interface StructureViewer {
  characterIds: readonly number[];
  corporationIds: readonly number[];
  allianceIds: readonly number[];
}

/** The corporation and alliance a character searched for (null: not known). */
export interface SearchGroup {
  corporationId: number | null;
  allianceId: number | null;
}

/**
 * What characters' structure searches last found, per character and system: the structures each
 * may use (access lists included), kept so the jump planner can land at them without searching
 * all of known space, and shared with the searcher's alliance (else corporation).
 */
export interface AccessStructureCache {
  /**
   * What one character's search in one system found now (maybe nothing), in place of what it
   * found before; the search is remembered as made at `seenAt`, for `group`.
   */
  replace(
    characterId: number,
    solarSystemId: number,
    structures: readonly UpwellStructure[],
    seenAt: number,
    group?: SearchGroup,
  ): Promise<void>;
  /** Which of these systems a search the viewer reads was made in at `since` or later. */
  lookedUp(viewer: StructureViewer, solarSystemIds: readonly number[], since: number): Promise<number[]>;
  /** What the searches the viewer reads found in these systems (a structure may come more than once). */
  inSystems(viewer: StructureViewer, solarSystemIds: readonly number[]): Promise<UpwellStructure[]>;
  /** One entry per system and type among `typeIds` the searches the viewer reads found, in no order. */
  systemsWith(
    viewer: StructureViewer,
    typeIds: readonly number[],
  ): Promise<Array<{ solarSystemId: number; typeId: number }>>;
}

/** Linked characters of the whole instance whose grant holds every one of `scopes`. */
export interface ScopedCharacters {
  withScopes(scopes: readonly string[]): Promise<number[]>;
}

/** Names and tickers of corporations (cached); unknown or unreadable ones are left out. */
export interface CorporationNames {
  corporations(corporationIds: readonly number[]): Promise<CorporationBook>;
}

/** A way-home watch as a map keeps it, with what it remembers between looks. */
export interface RouteWatchRecord {
  id: string;
  mapId: string;
  accountId: string;
  targetSystemId: number;
  maxJumps: number;
  mode: RouteWatchMode;
  /** Where the jumps count from: Home (the whole trip) or the nearest system of the chain. */
  from: RouteWatchFrom;
  /** `ROUTE_WATCH_KEPT_UNTIL` for one kept until removed. */
  expiresAt: number;
  createdAt: number;
  state: WatchState;
  /** The way announced and still standing (what the list shows); null while waiting. */
  route: RouteWatchRouteDto | null;
}

export interface RouteWatchRepository {
  list(mapId: string): Promise<RouteWatchRecord[]>;
  find(mapId: string, id: string): Promise<RouteWatchRecord | null>;
  insert(watch: RouteWatchRecord): Promise<void>;
  /** Stores what the watch remembers (`state`, `route`). */
  save(watch: RouteWatchRecord): Promise<void>;
  remove(mapId: string, id: string): Promise<void>;
  /** Maps with at least one watch. */
  mapsWithWatches(): Promise<string[]>;
  forgetMap(mapId: string): Promise<void>;
}

/** Account names as identity keeps them; unknown accounts are left out. */
export interface AccountNames {
  names(accountIds: readonly string[]): Promise<Map<string, string>>;
}
