import type {
  ConnectionDto,
  MapRoutingSettingsDto,
  MapSystemDto,
  RoutePreferencesDto,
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
  /** Null when the map does not exist. */
  chain(mapId: string): Promise<{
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
  edges(mapId: string): Promise<RoutedEdge[]>;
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
 * What each character's structure search last found, per system: the structures it may use
 * (access lists included), kept so the jump planner can land at them without searching all of
 * known space. Rows belong to the character.
 */
export interface AccessStructureCache {
  /**
   * What one character's search in one system found now (maybe nothing), in place of what it
   * found before; the search is remembered as made at `seenAt`.
   */
  replace(
    characterId: number,
    solarSystemId: number,
    structures: readonly UpwellStructure[],
    seenAt: number,
  ): Promise<void>;
  /** Which of these characters' searches in these systems were made at `since` or later. */
  lookedUp(
    characterIds: readonly number[],
    solarSystemIds: readonly number[],
    since: number,
  ): Promise<Array<{ characterId: number; solarSystemId: number }>>;
  /** Searches made before `before`, oldest first: they are due to be made again. */
  due(before: number, limit: number): Promise<Array<{ characterId: number; solarSystemId: number }>>;
  /** Forgets a character's search in a system and what it found (it may no longer search). */
  forget(characterId: number, solarSystemId: number): Promise<void>;
  /** Counts a search as made at `at` without changing what it found (its login is out for now). */
  postpone(characterId: number, solarSystemId: number, at: number): Promise<void>;
  /** What these characters last found in these systems (one row per character and structure). */
  inSystems(characterIds: readonly number[], solarSystemIds: readonly number[]): Promise<UpwellStructure[]>;
  /** One entry per system and type among `typeIds` these characters found, in no order. */
  systemsWith(
    characterIds: readonly number[],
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
