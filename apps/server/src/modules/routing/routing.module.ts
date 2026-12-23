import { readFileSync } from 'node:fs';
import { Inject, Injectable, Logger, Module, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import {
  newId,
  parseStream,
  type Clock,
  type EventBus,
  type EventLog,
  type Leadership,
  type MapAccess,
  type UnitOfWork,
} from '@darkbeacon/core';
import { Database, json } from '@darkbeacon/db';
import { Inbox } from '@darkbeacon/notifications';
import { KyselyShareRepository } from '../../adapters/sharing/kysely-sharing.js';
import { AccountService, CharacterService } from '@darkbeacon/identity';
import { IntelNames } from '@darkbeacon/intel';
import { HubMapUseCases, PingUseCases, type MappingPorts } from '@darkbeacon/mapping';
import {
  StructureScan,
  BridgeAdmin,
  BridgeEdgeSource,
  EVE_SCOUT_POLL_MS,
  ExitsPublisher,
  HubAdmin,
  KnownStructures,
  PublicStructureCatalog,
  RouteQueries,
  Router,
  RoutingSettings,
  RouteWatches,
  sameStructure,
  StructureAlerts,
  StructureAttacks,
  STRUCTURE_ATTACKS_CHECK_MS,
  StructureStatusBook,
  StructureSystems,
  STRUCTURE_STATUS_CHECK_MS,
  TheraFeed,
  TRADE_HUBS,
  WayHomePublisher,
  Waypoints,
  type AccessStructureCache,
  type AccessStructureSearch,
  type AllianceDirectory,
  type BridgeRepository,
  type CharacterStructureSearch,
  type CorporationAlliances,
  type CorporationStructures,
  type CorporationNames,
  type HubRepository,
  type PilotDirectory,
  type PublicStructureRepository,
  type RouteWatchRepository,
  type RoutingSettingsRepository,
  type RoutingUniverse,
  type StationCatalog,
  type WaypointGateway,
} from '@darkbeacon/routing';
import { isEventOfType, LOCAL_INSTANCE, pingPlace, type PlaceMap, type RouteMode } from '@darkbeacon/shared';
import { PluginPortProviders } from '../../plugins/plugin-host.js';
import {
  EsiPilotDirectory,
  HttpWaypointGateway,
  MappingChainSource,
} from '../../adapters/routing/esi-adapters.js';
import {
  EsiAccessStructureSearch,
  EsiErrorLimit,
  EsiPublicStructures,
  EsiStructureReader,
} from '../../adapters/routing/esi-structures.js';
import { EsiAnswerCache } from '../../adapters/routing/esi-answer-cache.js';
import { KyselyEsiResponseStore } from '../../adapters/routing/kysely-esi-responses.js';
import {
  AccountAlliances,
  EsiAnsiblexSearch,
  EsiCorporationAlliances,
  EsiCorporationStructures,
  EsiSovereignty,
  HttpEveScoutClient,
  KspaceDistances,
  StaticInvasionLookup,
  StaticStationCatalog,
} from '../../adapters/routing/external-adapters.js';
import { EsiCorporationStructureReader } from '../../adapters/routing/esi-corporation-structures.js';
import {
  EsiCharacterNotificationReader,
  KyselyToldAttacks,
} from '../../adapters/routing/esi-character-notifications.js';
import {
  KyselyCorporationStructureRepository,
  KyselyStructureAlertState,
} from '../../adapters/routing/kysely-corporation-structures.js';
import { KyselyHubRepository } from '../../adapters/routing/kysely-hub-repository.js';
import { KyselyRouteWatchRepository } from '../../adapters/routing/kysely-route-watch-repository.js';
import {
  KyselyBridgeRepository,
  KyselyAccessStructureCache,
  KyselyPublicStructureRepository,
  KyselyRoutingSettingsRepository,
} from '../../adapters/routing/kysely-routing-repositories.js';
import type { AppConfig } from '../../config/config.js';
import { EventConsumers } from '../../platform/event-consumers.js';
import {
  APP_CONFIG,
  CLOCK,
  EVENT_BUS,
  EVENT_LOG,
  HTTP_FETCH,
  LEADERSHIP,
  MAP_ACCESS,
  UNIT_OF_WORK,
  UNIVERSE_CATALOG,
} from '../../platform/tokens.js';
import { RealtimeRegistry } from '../../realtime/realtime.registry.js';
import { IntelModule } from '../intel/intel.module.js';
import { MappingModule } from '../mapping/mapping.module.js';
import { MAPPING_PORTS } from '../mapping/mapping.tokens.js';
import { RoutingController } from './routing.controller.js';
import { ROUTING_STATIONS } from './routing.tokens.js';

const HUB_REPOSITORY = 'HubRepository';
const BRIDGE_REPOSITORY = 'BridgeRepository';
const ROUTING_SETTINGS_REPOSITORY = 'RoutingSettingsRepository';
const ROUTE_WATCH_REPOSITORY = 'RouteWatchRepository';
const PILOT_DIRECTORY = 'PilotDirectory';
const WAYPOINT_GATEWAY = 'WaypointGateway';
const CORPORATION_STRUCTURES = 'CorporationStructures';
const STRUCTURE_SEARCH = 'CharacterStructureSearch';
const CORPORATION_ALLIANCES = 'CorporationAlliances';
const ALLIANCES = 'AllianceDirectory';
const STATIONS = ROUTING_STATIONS;
const PUBLIC_STRUCTURES = 'PublicStructureRepository';
const ACCESS_STRUCTURES = 'AccessStructureCache';
const ACCESS_SEARCH = 'AccessStructureSearch';
const STRUCTURE_READER = 'EsiStructureReader';
const ESI_ANSWERS = 'EsiAnswerCache';
const CORPORATION_NAMES = 'CorporationNames';

const { version } = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')) as {
  version: string;
};

/** Chain changes are gathered this long before exits are recomputed. */
const DEBOUNCE_MS = 250;
/** Modes whose hub tables are filled in the background after a change. */
const PRECOMPUTED: readonly RouteMode[] = ['safer', 'highsec', 'outlaw'];
/** The sovereignty map is looked at this often (and read again when an hour old). */
const SOVEREIGNTY_CHECK_MS = 10 * 60_000;
/**
 * Whether the public structures are due is looked at this often (they are read about daily): a
 * cheap check, so a catalogue never read starts soon after the first character grants the scope.
 */
const PUBLIC_STRUCTURES_CHECK_MS = 5 * 60_000;
/** The scan of cyno space for each group's structures runs this often (each run takes a few systems). */
const STRUCTURE_SCAN_CHECK_MS = 5 * 60_000;
/** Way-home watches are looked at this often without a change (expiry, a way gone for 5 minutes). */
const WATCH_CHECK_MS = 60_000;

const userAgent = (config: AppConfig) => `Darkbeacon/${version} (+${config.publicUrl})`;

/**
 * Keeps routing current: drops a map's routing state when its chain, bridges or settings change,
 * recomputes and publishes its exits and way home and looks at its way-home watches (debounced;
 * the watches also every minute and when one is set), fills the hub tables of the other
 * modes in the background, adds `exits` to map snapshots, reads EVE-Scout's Thera and Turnur
 * holes and the sovereignty map on timers (not in tests), refreshes the public structures about
 * daily on the leader, and forgets deleted maps.
 */
@Injectable()
export class RoutingRuntime implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Routing');
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly pollers: NodeJS.Timeout[] = [];
  private unsubscribe: (() => void) | undefined;

  constructor(
    @Inject(Router) private readonly router: Router,
    @Inject(RouteQueries) private readonly queries: RouteQueries,
    @Inject(ExitsPublisher) private readonly publisher: ExitsPublisher,
    @Inject(WayHomePublisher) private readonly wayHome: WayHomePublisher,
    @Inject(RouteWatches) private readonly watches: RouteWatches,
    @Inject(HubAdmin) private readonly hubs: HubAdmin,
    @Inject(BridgeAdmin) private readonly bridges: BridgeAdmin,
    @Inject(RoutingSettings) private readonly settings: RoutingSettings,
    @Inject(TheraFeed) private readonly thera: TheraFeed,
    @Inject(HubMapUseCases) private readonly hubMaps: HubMapUseCases,
    @Inject(EsiSovereignty) private readonly sovereignty: EsiSovereignty,
    @Inject(PublicStructureCatalog) private readonly publicStructures: PublicStructureCatalog,
    @Inject(StructureScan) private readonly structureScan: StructureScan,
    @Inject(StructureStatusBook) private readonly structureStatus: StructureStatusBook,
    @Inject(StructureAlerts) private readonly structureAlerts: StructureAlerts,
    @Inject(StructureAttacks) private readonly structureAttacks: StructureAttacks,
    @Inject(RealtimeRegistry) private readonly registry: RealtimeRegistry,
    @Inject(EventConsumers) private readonly consumers: EventConsumers,
    @Inject(EVENT_BUS) private readonly bus: EventBus,
    @Inject(LEADERSHIP) private readonly leadership: Leadership,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private toldNoReaders = false;

  onModuleInit(): void {
    // A public link's visitors get the exits of the map's own chain (nothing shared into it).
    this.registry.registerSnapshot('map', async (mapId, actor) => ({
      exits: await this.queries.sharedExits(mapId, { own: actor?.kind === 'public' }),
    }));
    // Every new map has the trade hubs; added after any an import set first, never twice.
    this.consumers.register({
      name: 'routing.new-maps',
      streams: ['map'],
      types: ['map.created'],
      handle: async (event) => {
        if (!isEventOfType(event, 'map.created')) return;
        // Removed before this ran: nothing to give hubs to.
        if (!(await this.router.chain(event.data.id))) return;
        await this.hubs.addDefaultHubs(event.data.id);
      },
    });
    this.consumers.register({
      name: 'routing.removed-maps',
      streams: ['map'],
      types: ['map.removed'],
      handle: async (event) => {
        if (!isEventOfType(event, 'map.removed')) return;
        await this.hubs.forgetMap(event.data.id);
        await this.bridges.forgetMap(event.data.id);
        await this.settings.forgetMap(event.data.id);
        await this.watches.forgetMap(event.data.id);
        this.router.invalidate(event.data.id);
        this.publisher.forget(event.data.id);
        this.wayHome.forget(event.data.id);
      },
    });
    this.unsubscribe = this.bus.subscribe(
      async (event) => {
        const stream = parseStream(event.stream);
        if (stream?.kind !== 'map') return;
        if (event.type === 'routes.watch_added') {
          // A new watch is looked at now: the way home may be open already.
          if (this.leadership.isLeader()) void this.lookAtWatches(stream.id);
          return;
        }
        if (isEventOfType(event, 'system.updated')) {
          // Moves and notes do not change routes; showing or hiding a system and its status
          // (home) do.
          const chain = await this.router.chain(stream.id).catch(() => null);
          const known = chain?.systems.find((s) => s.solarSystemId === event.data.solarSystemId);
          if (
            chain &&
            chain.visible.has(event.data.solarSystemId) === event.data.visible &&
            (!known || known.status === undefined || known.status === event.data.status)
          )
            return;
        }
        if (event.type === 'routes.bridges_changed') {
          // Composites merging this map route over its bridges too: every routed map looks again.
          const maps = this.router.activeMaps();
          this.router.invalidateAll();
          for (const mapId of new Set([stream.id, ...maps])) this.schedule(mapId);
          return;
        }
        if (event.type !== 'routes.hubs_changed') this.router.invalidate(stream.id);
        else this.router.forgetDerived(stream.id);
        this.schedule(stream.id);
      },
      {
        types: [
          'system.added',
          'system.updated',
          'system.removed',
          'connection.added',
          'connection.updated',
          'connection.removed',
          'routes.hubs_changed',
          'routes.bridges_changed',
          'routes.settings_changed',
          // A composite's sources changed: their bridges with them.
          'map.sources_changed',
          'routes.watch_added',
        ],
      },
    );
    if (this.config.env === 'test') return;
    // The Thera and Turnur maps follow the feed: on the leader, after each answer that changed
    // the holes (and the first one), never from a copy too old to trust.
    let hubMapsSynced = false;
    const syncHubMaps = async () => {
      if (!this.leadership.isLeader()) return;
      try {
        const results = await this.hubMaps.sync(this.thera.connections());
        hubMapsSynced = true;
        const changed = results.filter((r) => r.changed > 0);
        if (changed.length > 0)
          this.logger.log(`hub maps: ${changed.map((r) => `${r.hub} ${r.changed} changes`).join(', ')}`);
      } catch (error) {
        this.logger.warn(`hub maps: ${error instanceof Error ? error.message : String(error)}`);
      }
    };
    let pochvenKept = false;
    const keepPochven = async () => {
      if (pochvenKept || !this.leadership.isLeader()) return;
      try {
        await this.hubMaps.ensurePochven();
        pochvenKept = true;
      } catch (error) {
        this.logger.warn(`Pochven map: ${error instanceof Error ? error.message : String(error)}`);
      }
    };
    const readEveScout = async () => {
      await keepPochven();
      try {
        const changed = await this.thera.refresh();
        if (changed || !hubMapsSynced) await syncHubMaps();
        if (!changed) return;
        // Every map with routing state routes over the new holes; way homes may change.
        const maps = this.router.activeMaps();
        this.router.invalidateAll();
        for (const mapId of maps) this.schedule(mapId);
      } catch (error) {
        this.logger.warn(`EVE-Scout: ${error instanceof Error ? error.message : String(error)}`);
        // Too long without an answer: stop routing through holes nobody can vouch for.
        if (this.thera.dropStale()) {
          const maps = this.router.activeMaps();
          this.router.invalidateAll();
          for (const mapId of maps) this.schedule(mapId);
        }
      }
    };
    const readSovereignty = async () => {
      try {
        if (await this.sovereignty.refresh()) this.router.invalidateAll();
      } catch (error) {
        this.logger.warn(`sovereignty map: ${error instanceof Error ? error.message : String(error)}`);
      }
    };
    // One process reads the shared catalogue; when it was read is in the database, so restarts
    // and a new leader do not read it again before it is due.
    // One read at a time: the first read of the catalogue takes minutes, longer than the check.
    let readingPublic = false;
    const readPublicStructures = async () => {
      if (!this.leadership.isLeader() || readingPublic) return;
      readingPublic = true;
      try {
        const done = await this.publicStructures.refresh();
        if (done)
          this.logger.log(
            `public structures: ${done.listed} listed, ${done.read} read, ${done.removed} dropped` +
              (done.failed > 0 ? `, ${done.failed} not answered` : ''),
          );
        else if ((await this.publicStructures.readers()) === 0 && !this.toldNoReaders) {
          // Said once per start: without such a character no citadel is known but by its owners' search.
          this.toldNoReaders = true;
          this.logger.warn('public structures: no linked character has the Structures permission');
        }
      } catch (error) {
        this.logger.warn(`public structures: ${error instanceof Error ? error.message : String(error)}`);
      } finally {
        readingPublic = false;
      }
    };
    setTimeout(() => void readEveScout(), 2_000).unref();
    setTimeout(() => void readSovereignty(), 5_000).unref();
    setTimeout(() => void readPublicStructures(), 30_000).unref();
    // Each alliance (else corporation) searches the space a cyno can be lit in, a few systems a run.
    let scanning = false;
    const scanStructures = async () => {
      if (!this.leadership.isLeader() || scanning) return;
      scanning = true;
      try {
        const done = await this.structureScan.run();
        if (done.searched > 0 || done.failed)
          this.logger.log(
            `structure scan: ${done.searched} systems searched for ${done.groups} groups` +
              (done.failed ? `, EVE did not answer (${done.reason ?? 'no reason'})` : ''),
          );
      } catch (error) {
        this.logger.warn(`structure scan: ${error instanceof Error ? error.message : String(error)}`);
      } finally {
        scanning = false;
      }
    };
    setTimeout(() => void scanStructures(), 90_000).unref();
    // Fuel, state and timers of our corporations' structures, read with a Station_Manager's login.
    let readingStatus = false;
    const readStructureStatus = async () => {
      if (!this.leadership.isLeader() || readingStatus) return;
      readingStatus = true;
      try {
        const done = await this.structureStatus.refresh();
        if (done.read > 0 || done.failed > 0)
          this.logger.log(
            `structure status: ${done.structures} structures of ${done.read} corporations read` +
              (done.refused ? `, ${done.refused} without a Station_Manager` : '') +
              (done.failed ? `, EVE did not answer for ${done.failed}` : ''),
          );
        const told = await this.structureAlerts.check();
        if (told > 0) this.logger.log(`structure status: ${told} notifications sent`);
      } catch (error) {
        this.logger.warn(`structure status: ${error instanceof Error ? error.message : String(error)}`);
      } finally {
        readingStatus = false;
      }
    };
    setTimeout(() => void readStructureStatus(), 60_000).unref();
    // Attacks on our corporations' structures, from the in-game notifications of their characters.
    let readingAttacks = false;
    const readStructureAttacks = async () => {
      if (!this.leadership.isLeader() || readingAttacks) return;
      readingAttacks = true;
      try {
        const done = await this.structureAttacks.run();
        if (done.sent > 0 || done.failed > 0)
          this.logger.log(
            `structure attacks: ${done.sent} notifications sent from ${done.read} characters` +
              (done.failed ? `, EVE did not answer for ${done.failed}` : ''),
          );
      } catch (error) {
        this.logger.warn(`structure attacks: ${error instanceof Error ? error.message : String(error)}`);
      } finally {
        readingAttacks = false;
      }
    };
    setTimeout(() => void readStructureAttacks(), 75_000).unref();
    const lookAtAllWatches = async () => {
      if (!this.leadership.isLeader()) return;
      try {
        await this.watches.tick();
      } catch (error) {
        this.logger.warn(`way-home watches: ${error instanceof Error ? error.message : String(error)}`);
      }
    };
    this.pollers.push(
      setInterval(() => void lookAtAllWatches(), WATCH_CHECK_MS).unref(),
      setInterval(() => void readEveScout(), EVE_SCOUT_POLL_MS).unref(),
      setInterval(() => void readSovereignty(), SOVEREIGNTY_CHECK_MS).unref(),
      setInterval(() => void readPublicStructures(), PUBLIC_STRUCTURES_CHECK_MS).unref(),
      setInterval(() => void scanStructures(), STRUCTURE_SCAN_CHECK_MS).unref(),
      setInterval(() => void readStructureStatus(), STRUCTURE_STATUS_CHECK_MS).unref(),
      setInterval(() => void readStructureAttacks(), STRUCTURE_ATTACKS_CHECK_MS).unref(),
    );
  }

  onModuleDestroy(): void {
    this.unsubscribe?.();
    for (const timer of this.timers.values()) clearTimeout(timer);
    for (const timer of this.pollers) clearInterval(timer);
    this.timers.clear();
  }

  /** Exits are published by one replica (the leader); every replica drops its routing state. */
  private schedule(mapId: string): void {
    if (!this.leadership.isLeader()) return;
    clearTimeout(this.timers.get(mapId));
    this.timers.set(
      mapId,
      setTimeout(() => {
        this.timers.delete(mapId);
        void this.refresh(mapId);
      }, DEBOUNCE_MS).unref(),
    );
  }

  private async lookAtWatches(mapId: string): Promise<void> {
    try {
      await this.watches.evaluate(mapId);
    } catch (error) {
      this.logger.error(`watches of map ${mapId}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private async refresh(mapId: string): Promise<void> {
    try {
      const exits = await this.publisher.refresh(mapId);
      if (exits === null && !(await this.router.chain(mapId))) return;
      await this.wayHome.refresh(mapId);
      await this.watches.evaluate(mapId);
      const hubIds = [
        ...TRADE_HUBS.map((h) => h.solarSystemId),
        ...(await this.queries.mapHubs(mapId)).map((h) => h.solarSystemId),
      ];
      await this.router.precompute(mapId, hubIds, PRECOMPUTED);
    } catch (error) {
      this.logger.error(`routing of map ${mapId}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

/** Routes over stargates, the chain, jump bridges and Thera, hubs, exits, the way home and in-game waypoints. */
@Module({
  imports: [MappingModule, IntelModule],
  controllers: [RoutingController],
  providers: [
    {
      provide: HUB_REPOSITORY,
      useFactory: (database: Database) => new KyselyHubRepository(database),
      inject: [Database],
    },
    {
      provide: BRIDGE_REPOSITORY,
      useFactory: (database: Database) => new KyselyBridgeRepository(database),
      inject: [Database],
    },
    {
      provide: ROUTING_SETTINGS_REPOSITORY,
      useFactory: (database: Database) => new KyselyRoutingSettingsRepository(database),
      inject: [Database],
    },
    {
      provide: ROUTE_WATCH_REPOSITORY,
      useFactory: (database: Database) => new KyselyRouteWatchRepository(database),
      inject: [Database],
    },
    {
      provide: PILOT_DIRECTORY,
      useFactory: (config: AppConfig, characters: CharacterService, clock: Clock, fetchFn: typeof fetch) =>
        new EsiPilotDirectory({
          characters,
          clock,
          fetch: fetchFn,
          userAgent: userAgent(config),
          baseUrl: config.esiBaseUrl,
        }),
      inject: [APP_CONFIG, CharacterService, CLOCK, HTTP_FETCH],
    },
    {
      provide: WAYPOINT_GATEWAY,
      useFactory: (config: AppConfig, fetchFn: typeof fetch) =>
        new HttpWaypointGateway({ fetch: fetchFn, userAgent: userAgent(config), baseUrl: config.esiBaseUrl }),
      inject: [APP_CONFIG, HTTP_FETCH],
    },
    {
      provide: CORPORATION_STRUCTURES,
      useFactory: (config: AppConfig, characters: CharacterService, fetchFn: typeof fetch) =>
        new EsiCorporationStructures({
          fetch: fetchFn,
          userAgent: userAgent(config),
          baseUrl: config.esiBaseUrl,
          scopes: (id) => characters.scopes(id),
          accessToken: (id) => characters.accessToken(id),
        }),
      inject: [APP_CONFIG, CharacterService, HTTP_FETCH],
    },
    {
      provide: STRUCTURE_SEARCH,
      useFactory: (
        config: AppConfig,
        characters: CharacterService,
        clock: Clock,
        fetchFn: typeof fetch,
        reader: EsiStructureReader,
      ) =>
        new EsiAnsiblexSearch({
          fetch: fetchFn,
          userAgent: userAgent(config),
          baseUrl: config.esiBaseUrl,
          clock,
          scopes: (id) => characters.scopes(id),
          accessToken: (id) => characters.accessToken(id),
          limit: reader.limit,
        }),
      inject: [APP_CONFIG, CharacterService, CLOCK, HTTP_FETCH, STRUCTURE_READER],
    },
    {
      provide: CORPORATION_ALLIANCES,
      useFactory: (config: AppConfig, clock: Clock, fetchFn: typeof fetch, answers: EsiAnswerCache) =>
        new EsiCorporationAlliances({
          fetch: fetchFn,
          userAgent: userAgent(config),
          baseUrl: config.esiBaseUrl,
          clock,
          answers,
        }),
      inject: [APP_CONFIG, CLOCK, HTTP_FETCH, ESI_ANSWERS],
    },
    {
      // ESI answers kept in the database until their Expires (structures, corporations' alliances).
      provide: ESI_ANSWERS,
      useFactory: (database: Database, clock: Clock) =>
        new EsiAnswerCache(new KyselyEsiResponseStore(database), clock),
      inject: [Database, CLOCK],
    },
    {
      provide: ALLIANCES,
      useFactory: (characters: CharacterService, accounts: AccountService) =>
        new AccountAlliances({
          mainCharacterOf: async (id) => (await accounts.names([id])).get(id)?.mainCharacterId ?? null,
          charactersOf: async (id) =>
            (await characters.listForAccount(id)).map((c) => ({ id: c.id, allianceId: c.allianceId })),
        }),
      inject: [CharacterService, AccountService],
    },
    { provide: STATIONS, useFactory: () => StaticStationCatalog.load() },
    {
      provide: PUBLIC_STRUCTURES,
      useFactory: (database: Database) => new KyselyPublicStructureRepository(database),
      inject: [Database],
    },
    {
      provide: ACCESS_STRUCTURES,
      useFactory: (database: Database) => new KyselyAccessStructureCache(database),
      inject: [Database],
    },
    {
      provide: StructureSystems,
      useFactory: (
        publicStructures: KyselyPublicStructureRepository,
        cache: AccessStructureCache,
        pilots: PilotDirectory,
      ) => new StructureSystems({ publicStructures, access: { cache, pilots } }),
      inject: [PUBLIC_STRUCTURES, ACCESS_STRUCTURES, PILOT_DIRECTORY],
    },
    {
      // Every structure read of the server shares one error window.
      provide: STRUCTURE_READER,
      useFactory: (config: AppConfig, clock: Clock, fetchFn: typeof fetch, answers: EsiAnswerCache) =>
        new EsiStructureReader({
          fetch: fetchFn,
          userAgent: userAgent(config),
          baseUrl: config.esiBaseUrl,
          limit: new EsiErrorLimit({ clock }),
          // Searches and reads kept per character until ESI's Expires, across restarts.
          responses: answers,
        }),
      inject: [APP_CONFIG, CLOCK, HTTP_FETCH, ESI_ANSWERS],
    },
    {
      // Corporation names and tickers as intel keeps them (stored, a week fresh).
      provide: CORPORATION_NAMES,
      useFactory: (names: IntelNames, alliances: CorporationAlliances): CorporationNames => {
        return {
          corporations: async (ids) => {
            const [book, allianceOf] = await Promise.all([
              names.lookup(ids, ids),
              alliances.alliancesOf(ids).catch(() => new Map<number, number | null>()),
            ]);
            return new Map(
              ids.flatMap((id) => {
                const known = book.get(id);
                return known
                  ? [
                      [
                        id,
                        {
                          name: known.name,
                          ticker: known.ticker ?? null,
                          allianceId: allianceOf.get(id) ?? null,
                        },
                      ] as const,
                    ]
                  : [];
              }),
            );
          },
        };
      },
      inject: [IntelNames, CORPORATION_ALLIANCES],
    },
    {
      provide: PublicStructureCatalog,
      useFactory: (
        repo: PublicStructureRepository,
        reader: EsiStructureReader,
        characters: CharacterService,
        clock: Clock,
      ) =>
        new PublicStructureCatalog({
          repo,
          source: new EsiPublicStructures(reader),
          characters,
          tokens: characters,
          clock,
        }),
      inject: [PUBLIC_STRUCTURES, STRUCTURE_READER, CharacterService, CLOCK],
    },
    {
      // One search for lookups and the daily refresh, so they share its 15-minute memory.
      provide: ACCESS_SEARCH,
      useFactory: (reader: EsiStructureReader, characters: CharacterService, clock: Clock) =>
        new EsiAccessStructureSearch({
          reader,
          clock,
          scopes: (id) => characters.scopes(id),
          accessToken: (id) => characters.accessToken(id),
        }),
      inject: [STRUCTURE_READER, CharacterService, CLOCK],
    },
    {
      provide: StructureScan,
      useFactory: (
        characters: CharacterService,
        pilots: PilotDirectory,
        search: AccessStructureSearch,
        cache: AccessStructureCache,
        universe: RoutingUniverse,
        clock: Clock,
      ) => new StructureScan({ scanners: characters, pilots, search, cache, universe, clock }),
      inject: [CharacterService, PILOT_DIRECTORY, ACCESS_SEARCH, ACCESS_STRUCTURES, UNIVERSE_CATALOG, CLOCK],
    },
    {
      provide: StructureStatusBook,
      useFactory: (
        config: AppConfig,
        characters: CharacterService,
        pilots: PilotDirectory,
        database: Database,
        clock: Clock,
        fetchFn: typeof fetch,
      ) =>
        new StructureStatusBook({
          reader: new EsiCorporationStructureReader({
            userAgent: userAgent(config),
            scopes: (id) => characters.scopes(id),
            accessToken: (id) => characters.accessToken(id),
            now: () => clock.now(),
            fetch: fetchFn,
            baseUrl: config.esiBaseUrl,
          }),
          repo: new KyselyCorporationStructureRepository(database),
          characters,
          pilots,
          clock,
        }),
      inject: [APP_CONFIG, CharacterService, PILOT_DIRECTORY, Database, CLOCK, HTTP_FETCH],
    },
    {
      provide: StructureAlerts,
      useFactory: (
        database: Database,
        universe: RoutingUniverse,
        inbox: Inbox,
        clock: Clock,
        ports: PluginPortProviders,
      ) => {
        const systemName = (id: number) => universe.getSystem(id)?.name ?? null;
        const notes = database.db<{
          map_structures: { map_id: string; solar_system_id: number; name: string; owner: string | null };
        }>();
        return new StructureAlerts({
          structures: new KyselyCorporationStructureRepository(database),
          state: new KyselyStructureAlertState(database),
          systemName,
          clock,
          raise: (notice) => inbox.raise(notice),
          // The map's own names for its systems, as the app and Discord write them.
          placeNames: async (mapId, ids) => {
            const snapshot = await ports.mapSnapshot?.(mapId);
            if (!snapshot?.systems) return new Map();
            const map: PlaceMap = {
              systems: snapshot.systems,
              connections: snapshot.connections ?? [],
              systemLabels: snapshot.map?.systemLabels ?? [],
              nameOf: (id) => systemName(id) ?? undefined,
            };
            return new Map(ids.map((id) => [id, pingPlace(id, map)]));
          },
          notedOn: async (structures) => {
            const systems = [...new Set(structures.map((s) => s.solarSystemId))];
            if (systems.length === 0) return [];
            const rows = await notes
              .selectFrom('map_structures')
              .select(['map_id', 'solar_system_id', 'name', 'owner'])
              .where('solar_system_id', 'in', systems)
              .execute();
            const found: Array<{ structureId: number; mapId: string }> = [];
            for (const s of structures)
              for (const mapId of new Set(
                rows
                  .filter(
                    (r) =>
                      Number(r.solar_system_id) === s.solarSystemId &&
                      sameStructure(
                        { name: r.name, owner: json.decode<{ id: number | null }>(r.owner) },
                        s,
                        systemName(s.solarSystemId) ?? '',
                      ),
                  )
                  .map((r) => r.map_id),
              ))
                found.push({ structureId: s.structureId, mapId });
            return found;
          },
        });
      },
      inject: [Database, UNIVERSE_CATALOG, Inbox, CLOCK, PluginPortProviders],
    },
    {
      provide: StructureAttacks,
      useFactory: (
        config: AppConfig,
        characters: CharacterService,
        pilots: PilotDirectory,
        database: Database,
        universe: RoutingUniverse,
        inbox: Inbox,
        clock: Clock,
        fetchFn: typeof fetch,
      ) => {
        const systemName = (id: number) => universe.getSystem(id)?.name ?? null;
        const notes = database.db<{
          map_structures: { map_id: string; solar_system_id: number; name: string; owner: string | null };
        }>();
        const structures = new KyselyCorporationStructureRepository(database);
        return new StructureAttacks({
          characters,
          reader: new EsiCharacterNotificationReader({
            userAgent: userAgent(config),
            scopes: (id) => characters.scopes(id),
            accessToken: (id) => characters.accessToken(id),
            fetch: fetchFn,
            baseUrl: config.esiBaseUrl,
          }),
          told: new KyselyToldAttacks(database),
          structure: async (structureId, solarSystemId) =>
            (await structures.inSystems([solarSystemId])).find((s) => s.structureId === structureId) ?? null,
          // By name and owner when its corporation was read, else every structure noted in the
          // system that the character's corporation owns.
          notedOn: async ({ solarSystemId, read, characterId }) => {
            const rows = await notes
              .selectFrom('map_structures')
              .select(['map_id', 'name', 'owner'])
              .where('solar_system_id', '=', solarSystemId)
              .execute();
            const corporationId = read
              ? null
              : ((await pilots.affiliation(characterId).catch(() => null))?.corporationId ?? null);
            return [
              ...new Set(
                rows
                  .filter((r) => {
                    const owner = json.decode<{ id: number | null }>(r.owner);
                    return read
                      ? sameStructure({ name: r.name, owner }, read, systemName(solarSystemId) ?? '')
                      : corporationId !== null && owner?.id === corporationId;
                  })
                  .map((r) => r.map_id),
              ),
            ];
          },
          systemName,
          raise: (notice) => inbox.raise(notice),
          clock,
        });
      },
      inject: [
        APP_CONFIG,
        CharacterService,
        PILOT_DIRECTORY,
        Database,
        UNIVERSE_CATALOG,
        Inbox,
        CLOCK,
        HTTP_FETCH,
      ],
    },
    {
      provide: KnownStructures,
      useFactory: (
        stations: StationCatalog,
        universe: RoutingUniverse,
        publicStructures: PublicStructureRepository,
        search: AccessStructureSearch,
        pilots: PilotDirectory,
        owners: CorporationNames,
        clock: Clock,
        cache: AccessStructureCache,
        status: StructureStatusBook,
      ) =>
        new KnownStructures({
          stations,
          universe,
          publicStructures,
          search,
          pilots,
          owners,
          cache,
          clock,
          status,
        }),
      inject: [
        STATIONS,
        UNIVERSE_CATALOG,
        PUBLIC_STRUCTURES,
        ACCESS_SEARCH,
        PILOT_DIRECTORY,
        CORPORATION_NAMES,
        CLOCK,
        ACCESS_STRUCTURES,
        StructureStatusBook,
      ],
    },
    {
      provide: EsiSovereignty,
      useFactory: (config: AppConfig, clock: Clock, fetchFn: typeof fetch) =>
        new EsiSovereignty({
          fetch: fetchFn,
          userAgent: userAgent(config),
          baseUrl: config.esiBaseUrl,
          clock,
        }),
      inject: [APP_CONFIG, CLOCK, HTTP_FETCH],
    },
    {
      provide: TheraFeed,
      useFactory: (config: AppConfig, universe: RoutingUniverse, clock: Clock, fetchFn: typeof fetch) =>
        new TheraFeed({
          client: new HttpEveScoutClient({ fetch: fetchFn, userAgent: userAgent(config) }),
          universe,
          clock,
        }),
      inject: [APP_CONFIG, UNIVERSE_CATALOG, CLOCK, HTTP_FETCH],
    },
    {
      provide: Router,
      useFactory: (
        universe: RoutingUniverse,
        ports: MappingPorts,
        bridges: BridgeRepository,
        thera: TheraFeed,
        sovereignty: EsiSovereignty,
        database: Database,
      ) => {
        const router = new Router({
          universe,
          chains: new MappingChainSource(ports),
          invasion: StaticInvasionLookup.load(),
          sovereignty,
        });
        // A composite routes over its sources' bridges too (the shares it merges, not hidden).
        const shares = new KyselyShareRepository(database);
        const sourcesOf = async (mapId: string) =>
          (await shares.listActiveForTarget({ instance: LOCAL_INSTANCE, mapId }))
            .filter((share) => !share.hidden && share.source.instance === LOCAL_INSTANCE)
            .map((share) => share.source.mapId);
        router.addEdgeSource(new BridgeEdgeSource(bridges, sourcesOf));
        router.addEdgeSource(thera);
        return router;
      },
      inject: [UNIVERSE_CATALOG, MAPPING_PORTS, BRIDGE_REPOSITORY, TheraFeed, EsiSovereignty, Database],
    },
    {
      provide: RouteQueries,
      useFactory: (
        router: Router,
        universe: RoutingUniverse,
        hubs: HubRepository,
        pilots: PilotDirectory,
        access: MapAccess,
        settings: RoutingSettingsRepository,
        alliances: AllianceDirectory,
        stations: StationCatalog,
        thera: TheraFeed,
        pings: PingUseCases,
      ) =>
        new RouteQueries({
          router,
          universe,
          hubs,
          pilots,
          access,
          settings,
          alliances,
          stations,
          thera,
          // Pinged systems are route targets ahead of the map's hubs.
          pings: { pinged: (mapId) => pings.pinged(mapId) },
        }),
      inject: [
        Router,
        UNIVERSE_CATALOG,
        HUB_REPOSITORY,
        PILOT_DIRECTORY,
        MAP_ACCESS,
        ROUTING_SETTINGS_REPOSITORY,
        ALLIANCES,
        STATIONS,
        TheraFeed,
        PingUseCases,
      ],
    },
    {
      provide: HubAdmin,
      useFactory: (
        hubs: HubRepository,
        queries: RouteQueries,
        universe: RoutingUniverse,
        access: MapAccess,
        events: EventLog,
        uow: UnitOfWork,
        clock: Clock,
      ) => new HubAdmin({ hubs, queries, universe, access, events, uow, clock }),
      inject: [HUB_REPOSITORY, RouteQueries, UNIVERSE_CATALOG, MAP_ACCESS, EVENT_LOG, UNIT_OF_WORK, CLOCK],
    },
    {
      provide: BridgeAdmin,
      useFactory: (
        bridges: BridgeRepository,
        universe: RoutingUniverse,
        structures: CorporationStructures,
        search: CharacterStructureSearch,
        owners: CorporationAlliances,
        pilots: PilotDirectory,
        access: MapAccess,
        events: EventLog,
        uow: UnitOfWork,
        clock: Clock,
      ) =>
        new BridgeAdmin({
          bridges,
          universe,
          structures,
          search,
          owners,
          pilots,
          access,
          events,
          uow,
          clock,
          newId,
          distances: KspaceDistances.load(),
        }),
      inject: [
        BRIDGE_REPOSITORY,
        UNIVERSE_CATALOG,
        CORPORATION_STRUCTURES,
        STRUCTURE_SEARCH,
        CORPORATION_ALLIANCES,
        PILOT_DIRECTORY,
        MAP_ACCESS,
        EVENT_LOG,
        UNIT_OF_WORK,
        CLOCK,
      ],
    },
    {
      provide: RoutingSettings,
      useFactory: (
        settings: RoutingSettingsRepository,
        access: MapAccess,
        events: EventLog,
        uow: UnitOfWork,
        clock: Clock,
      ) => new RoutingSettings({ settings, access, events, uow, clock }),
      inject: [ROUTING_SETTINGS_REPOSITORY, MAP_ACCESS, EVENT_LOG, UNIT_OF_WORK, CLOCK],
    },
    {
      provide: ExitsPublisher,
      useFactory: (queries: RouteQueries, events: EventLog, clock: Clock) =>
        new ExitsPublisher({ queries, events, clock }),
      inject: [RouteQueries, EVENT_LOG, CLOCK],
    },
    {
      provide: WayHomePublisher,
      useFactory: (queries: RouteQueries, events: EventLog, clock: Clock) =>
        new WayHomePublisher({ queries, events, clock }),
      inject: [RouteQueries, EVENT_LOG, CLOCK],
    },
    {
      provide: RouteWatches,
      useFactory: (
        watches: RouteWatchRepository,
        router: Router,
        universe: RoutingUniverse,
        settings: RoutingSettingsRepository,
        accounts: AccountService,
        access: MapAccess,
        events: EventLog,
        uow: UnitOfWork,
        clock: Clock,
        inbox: Inbox,
      ) =>
        new RouteWatches({
          raise: (notice) => inbox.raise(notice),
          watches,
          router,
          universe,
          settings,
          accounts: {
            names: async (ids) =>
              new Map([...(await accounts.names(ids))].map(([id, account]) => [id, account.name])),
          },
          access,
          events,
          uow,
          clock,
          newId,
        }),
      inject: [
        ROUTE_WATCH_REPOSITORY,
        Router,
        UNIVERSE_CATALOG,
        ROUTING_SETTINGS_REPOSITORY,
        AccountService,
        MAP_ACCESS,
        EVENT_LOG,
        UNIT_OF_WORK,
        CLOCK,
        Inbox,
      ],
    },
    {
      provide: Waypoints,
      useFactory: (
        pilots: PilotDirectory,
        gateway: WaypointGateway,
        universe: RoutingUniverse,
        stations: StationCatalog,
      ) => new Waypoints({ pilots, gateway, universe, stations }),
      inject: [PILOT_DIRECTORY, WAYPOINT_GATEWAY, UNIVERSE_CATALOG, STATIONS],
    },
    RoutingRuntime,
  ],
  exports: [Router, HubAdmin, RouteQueries, KnownStructures, RouteWatches],
})
export class RoutingModule {}
