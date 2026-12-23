import { readFileSync } from 'node:fs';
import {
  Body,
  Controller,
  Get,
  Global,
  HttpCode,
  Put,
  HttpException,
  Optional,
  Res,
  Inject,
  Injectable,
  Logger,
  Module,
  Param,
  Post,
  Query,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import {
  mapStream,
  NotFoundError,
  parseStream,
  type Actor,
  type Clock,
  type EventBus,
  type EventLog,
  type Leadership,
  type MapAccess,
  type Signals,
} from '@darkbeacon/core';
import { Database } from '@darkbeacon/db';
import {
  asChatReport,
  ChatReports,
  DEFAULT_KILL_DAYS,
  IntelJobs,
  IntelNames,
  IntelQueries,
  Standings,
  type IntelRepository,
} from '@darkbeacon/intel';
import { AccountService, CharacterService } from '@darkbeacon/identity';
import type { MappingPorts } from '@darkbeacon/mapping';
import type { DomainTelemetry } from '@darkbeacon/observability';
import { MapPublishing } from '@darkbeacon/publishing';
import {
  EveId,
  MapKillsQuery,
  SendChatLinesRequest,
  SystemsIntelQuery,
  nestPath,
  routes,
  SetStandingRequest,
  type MapIntelDto,
} from '@darkbeacon/shared';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import {
  EsiActivitySource,
  EsiContactsSource,
  EsiNameResolver,
  EsiPublicClient,
  EsiSovereigntySource,
} from '../../adapters/intel/esi-intel-http.js';
import { KyselyContactListStore } from '../../adapters/intel/kysely-contact-lists.js';
import { KyselyIntelRepository } from '../../adapters/intel/kysely-intel-repository.js';
import {
  asIntelChange,
  CatalogIntelUniverse,
  HubIntelPublisher,
  IdentityStandingPilots,
  INTEL_CHANGED,
  MappingIntelSystems,
  SignalIntelChanges,
  TelemetryIntelMetrics,
} from '../../adapters/intel/server-ports.js';
import { R2z2KillFeed, ZkillHistory } from '../../adapters/intel/zkill-http.js';
import type { StaticUniverseCatalog } from '../../adapters/universe/static-universe-catalog.js';
import type { AppConfig } from '../../config/config.js';
import { ClientIp, CurrentActor } from '../../platform/actor.js';
import { LIMITS, RateLimiter } from '../../platform/rate-limiter.js';
import { ZodPipe } from '../../platform/http.js';
import {
  APP_CONFIG,
  CLOCK,
  EVENT_BUS,
  EVENT_LOG,
  HTTP_FETCH,
  LEADERSHIP,
  MAP_ACCESS,
  OBSERVABILITY,
  SIGNALS,
  UNIVERSE_CATALOG,
} from '../../platform/tokens.js';
import { RealtimeHub } from '../../realtime/realtime.hub.js';
import { MappingModule } from '../mapping/mapping.module.js';
import { MAPPING_PORTS } from '../mapping/mapping.tokens.js';

/** The signal topic reports from in-game chat travel on. */
const CHAT_REPORTED = 'intel.chat';
const INTEL_REPOSITORY = 'IntelRepository';
const INTEL_OPTIONS = 'IntelOptions';
/** Whether the live feed runs: the jobs know, the queries ask (the jobs are built after them). */
const INTEL_LIVE = 'IntelLive';
interface LiveFlag {
  current(): boolean;
}

const { version } = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')) as {
  version: string;
};

export type IntelSourceName = 'esi' | 'zkill' | 'r2z2';

export interface IntelOptions {
  /** Outside sources that are asked; none in tests. */
  sources: ReadonlySet<IntelSourceName>;
  killDays: number;
}

/**
 * Operational switches, like the OTEL_* variables (read where they are used, not part of the
 * first-login configuration): `INTEL_SOURCES` lists the sources to ask (`esi`: sovereignty and
 * hourly figures, `zkill`: history of systems new to the maps, `r2z2`: zKillboard's live feed;
 * default all three, `none` for none), `INTEL_KILL_DAYS` how long killmails are kept (1-30,
 * default 7). Tests ask nothing.
 */
export function intelOptions(env: NodeJS.ProcessEnv, config: Pick<AppConfig, 'env'>): IntelOptions {
  const all: IntelSourceName[] = ['esi', 'zkill', 'r2z2'];
  const raw = env.INTEL_SOURCES?.trim().toLowerCase();
  const listed =
    raw === undefined || raw === ''
      ? config.env === 'test'
        ? []
        : all
      : raw.split(',').map((s) => s.trim());
  const unknown = listed.filter((s) => s !== 'none' && !all.includes(s as IntelSourceName));
  if (unknown.length > 0)
    throw new Error(`INTEL_SOURCES: unknown source ${unknown.join(', ')} (use ${all.join(', ')} or none)`);
  const days = env.INTEL_KILL_DAYS ? Number(env.INTEL_KILL_DAYS) : DEFAULT_KILL_DAYS;
  if (!Number.isInteger(days) || days < 1 || days > 30)
    throw new Error('INTEL_KILL_DAYS: a whole number of days from 1 to 30');
  return {
    sources: new Set(listed.filter((s): s is IntelSourceName => all.includes(s as IntelSourceName))),
    killDays: days,
  };
}

@Controller()
export class IntelController {
  constructor(
    @Inject(IntelQueries) private readonly queries: IntelQueries,
    @Inject(Standings) private readonly standings: Standings,
    @Inject(ChatReports) private readonly reports: ChatReports,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
  ) {}

  @Get(nestPath(routes.intel.reports.path))
  chatReports(@CurrentActor() actor: Actor | null, @Param('mapId') mapId: string) {
    return this.reports.list(actor, mapId);
  }

  @Post(nestPath(routes.intel.sendReports.path))
  @HttpCode(204)
  async sendChatLines(
    @CurrentActor() actor: Actor | null,
    @Param('mapId') mapId: string,
    @Body(new ZodPipe(SendChatLinesRequest)) body: SendChatLinesRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    const limit = this.limiter.take(`chat:${actor?.id ?? 'unknown'}`, LIMITS.chatLines);
    if (!limit.ok) {
      reply.header('retry-after', String(limit.retryAfterSeconds));
      throw new HttpException('Too many requests; slow down', 429);
    }
    await this.reports.send(actor, mapId, body.lines);
  }

  @Get(nestPath(routes.intel.standings.path))
  myStandings(@CurrentActor() actor: Actor | null) {
    return this.standings.forAccount(actor);
  }

  @Put(nestPath(routes.intel.setStanding.path))
  setStanding(
    @CurrentActor() actor: Actor | null,
    @Param('entityId', new ZodPipe(z.coerce.number().pipe(EveId))) entityId: number,
    @Body(new ZodPipe(SetStandingRequest)) body: SetStandingRequest,
  ) {
    return this.standings.set(actor, entityId, body.standing);
  }

  @Get(nestPath(routes.intel.systems.path))
  systems(
    @CurrentActor() actor: Actor | null,
    @Query(new ZodPipe(SystemsIntelQuery)) query: SystemsIntelQuery,
  ) {
    return this.queries.systemsIntel(actor, query.ids);
  }

  @Get(nestPath(routes.intel.threats.path))
  threats(@CurrentActor() actor: Actor | null) {
    return this.queries.allThreats(actor);
  }

  @Get(nestPath(routes.intel.evictions.path))
  evictions(@CurrentActor() actor: Actor | null) {
    return this.queries.evictions(actor);
  }

  @Get(nestPath(routes.intel.map.path))
  map(@CurrentActor() actor: Actor | null, @Param('mapId') mapId: string) {
    return this.queries.mapIntel(actor, mapId);
  }

  @Get(nestPath(routes.intel.system.path))
  system(
    @CurrentActor() actor: Actor | null,
    @Param('mapId') mapId: string,
    @Param('solarSystemId', new ZodPipe(z.coerce.number().pipe(EveId))) solarSystemId: number,
  ) {
    return this.queries.systemActivity(actor, mapId, solarSystemId);
  }

  @Get(nestPath(routes.intel.kills.path))
  kills(
    @CurrentActor() actor: Actor | null,
    @Param('mapId') mapId: string,
    @Query(new ZodPipe(MapKillsQuery)) query: MapKillsQuery,
  ) {
    return this.queries.mapKills(actor, mapId, query);
  }
}

/** `GET /api/public/maps/:token/intel`: public data of the systems a public link shows. */
@Controller()
export class PublicIntelController {
  constructor(
    @Inject(IntelQueries) private readonly queries: IntelQueries,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Optional() @Inject(MapPublishing) private readonly publishing?: MapPublishing | null,
  ) {}

  @Get(nestPath(routes.intel.publicMap.path))
  async map(
    @Param('token') token: string,
    @ClientIp() ip: string | null,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<MapIntelDto> {
    const limit = this.limiter.take(`public:${ip ?? 'unknown'}`, LIMITS.publicReads);
    if (!limit.ok) {
      reply.header('retry-after', String(limit.retryAfterSeconds));
      throw new HttpException('Too many requests; slow down', 429);
    }
    reply.header('cache-control', 'no-store');
    const access = this.publishing ? await this.publishing.resolve(token) : null;
    if (!access || !this.publishing) throw new NotFoundError('Public map');
    const view = await this.publishing.view(access);
    return this.queries.publicIntel(view.snapshot.systems.map((s) => s.solarSystemId));
  }
}

/** Every few seconds whatever job is due; systems added to or removed from maps re-scope the feed. */
const TICK_MS = 5_000;
const SYSTEMS_DEBOUNCE_MS = 1_000;

/**
 * Runs intel's jobs on one replica (the leader): ESI's sovereignty and hourly figures, zKillboard's
 * history and R2Z2 feed, pruning. Every replica pushes the changes the jobs announce to its own
 * viewers, and the others read whether the feed is live from what the leader writes.
 */
@Injectable()
export class IntelRuntime implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Intel');
  private timer: NodeJS.Timeout | undefined;
  private unsubscribe: (() => void) | undefined;
  private unsubscribeChanges: (() => void) | undefined;
  private unsubscribeReports: (() => void) | undefined;
  private readonly pending = new Map<string, NodeJS.Timeout>();
  private leading = false;

  constructor(
    @Inject(IntelJobs) private readonly jobs: IntelJobs,
    @Inject(EVENT_BUS) private readonly bus: EventBus,
    @Inject(INTEL_OPTIONS) private readonly options: IntelOptions,
    @Inject(LEADERSHIP) private readonly leadership: Leadership,
    @Inject(SIGNALS) private readonly signals: Signals,
    @Inject(ChatReports) private readonly reports: ChatReports,
    @Inject(RealtimeHub) private readonly hub: RealtimeHub,
  ) {}

  async onModuleInit(): Promise<void> {
    this.unsubscribeReports = this.signals.subscribe(CHAT_REPORTED, (payload) => {
      const said = asChatReport(payload);
      if (!said || !this.reports.receive(said.mapId, said.report)) return;
      const stream = mapStream(said.mapId);
      this.hub.broadcastToMembers(stream, { op: 'report', stream, report: said.report });
    });
    this.unsubscribeChanges = this.signals.subscribe(INTEL_CHANGED, (payload) => {
      const change = asIntelChange(payload);
      if (change) this.jobs.changed(change).catch((error: unknown) => this.logger.warn(String(error)));
    });
    if (this.options.sources.size === 0) return;
    this.logger.log(
      `following ${[...this.options.sources].join(', ')}; killmails kept ${this.options.killDays} days`,
    );
    if (this.leadership.isLeader()) await this.lead();
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
    void this.tick();
    this.unsubscribe = this.bus.subscribe(
      (event) => {
        const stream = parseStream(event.stream);
        if (stream?.kind !== 'map') return;
        clearTimeout(this.pending.get(stream.id));
        this.pending.set(
          stream.id,
          setTimeout(() => {
            this.pending.delete(stream.id);
            this.jobs.systemsChanged(stream.id).catch((error: unknown) => this.logger.warn(String(error)));
          }, SYSTEMS_DEBOUNCE_MS).unref(),
        );
      },
      { types: ['system.added', 'system.removed', 'system.updated', 'map.removed', 'map.sources_changed'] },
    );
  }

  /** The jobs run where the leader is; a replica that stops leading stops them (and its feed). */
  private async tick(): Promise<void> {
    try {
      if (this.leadership.isLeader()) {
        if (!this.leading) await this.lead();
        await this.jobs.tick();
      } else {
        if (this.leading) {
          this.leading = false;
          await this.jobs.stop();
        }
        await this.jobs.observe();
      }
    } catch (error) {
      this.logger.warn(String(error));
    }
  }

  private async lead(): Promise<void> {
    this.leading = true;
    await this.jobs.start();
  }

  async onModuleDestroy(): Promise<void> {
    clearInterval(this.timer);
    this.unsubscribe?.();
    this.unsubscribeChanges?.();
    this.unsubscribeReports?.();
    for (const timer of this.pending.values()) clearTimeout(timer);
    await this.jobs.stop();
  }
}

/** How often stored contact lists nobody may read any more are dropped (affiliation's own pace). */
const STANDINGS_PRUNE_MS = 10 * 60_000;

/**
 * On the leader, drops stored contact lists no linked character with a working token and the
 * scope may read any more: unlinked or revoked characters, members who left a corporation or
 * alliance. Reads never serve such lists in the meantime; this only clears them from the database.
 */
@Injectable()
export class StandingsRuntime implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Intel');
  private timer: NodeJS.Timeout | undefined;

  constructor(
    @Inject(Standings) private readonly standings: Standings,
    @Inject(LEADERSHIP) private readonly leadership: Leadership,
  ) {}

  onModuleInit(): void {
    this.timer = setInterval(() => {
      if (!this.leadership.isLeader()) return;
      this.standings
        .prune()
        .catch((error: unknown) => this.logger.warn(`standings: prune failed: ${String(error)}`));
    }, STANDINGS_PRUNE_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }
}

/**
 * System intel: sovereignty and ESI's hourly figures, zKillboard's killmails of systems on maps,
 * names from ESI; `GET /api/maps/:mapId/intel`, `.../intel/systems/:id`, `.../kills`,
 * `GET /api/intel/threats` and `.../evictions`, pushes to the maps' viewers and `kill.reported` events.
 */
@Global()
@Module({
  imports: [MappingModule],
  controllers: [IntelController, PublicIntelController],
  providers: [
    { provide: INTEL_LIVE, useFactory: (): LiveFlag => ({ current: () => false }) },
    {
      provide: INTEL_OPTIONS,
      useFactory: (config: AppConfig) => intelOptions(process.env, config),
      inject: [APP_CONFIG],
    },
    {
      provide: INTEL_REPOSITORY,
      useFactory: (database: Database) => new KyselyIntelRepository(database),
      inject: [Database],
    },
    {
      provide: EsiPublicClient,
      useFactory: (config: AppConfig, clock: Clock, fetchFn: typeof fetch) =>
        new EsiPublicClient({
          clock,
          fetch: fetchFn,
          userAgent: `Darkbeacon/${version} (+${config.publicUrl})`,
          baseUrl: config.esiBaseUrl,
        }),
      inject: [APP_CONFIG, CLOCK, HTTP_FETCH],
    },
    {
      provide: IntelNames,
      useFactory: (repo: IntelRepository, client: EsiPublicClient, clock: Clock) => {
        const logger = new Logger('Intel');
        return new IntelNames({
          repo,
          resolver: new EsiNameResolver(client),
          clock,
          onError: (error) => logger.warn(`names: ${error instanceof Error ? error.message : String(error)}`),
        });
      },
      inject: [INTEL_REPOSITORY, EsiPublicClient, CLOCK],
    },
    {
      provide: MappingIntelSystems,
      useFactory: (database: Database, ports: MappingPorts) => new MappingIntelSystems(database, ports),
      inject: [Database, MAPPING_PORTS],
    },
    {
      provide: IntelQueries,
      useFactory: (
        repo: IntelRepository,
        names: IntelNames,
        systems: MappingIntelSystems,
        universe: StaticUniverseCatalog,
        access: MapAccess,
        clock: Clock,
        live: LiveFlag,
      ) =>
        new IntelQueries({
          repo,
          names,
          systems,
          universe: new CatalogIntelUniverse(universe),
          access,
          clock,
          live: () => live.current(),
        }),
      inject: [
        INTEL_REPOSITORY,
        IntelNames,
        MappingIntelSystems,
        UNIVERSE_CATALOG,
        MAP_ACCESS,
        CLOCK,
        INTEL_LIVE,
      ],
    },
    {
      provide: ChatReports,
      useFactory: (
        access: MapAccess,
        clock: Clock,
        universe: StaticUniverseCatalog,
        signals: Signals,
        ports: MappingPorts,
      ) =>
        new ChatReports({
          access,
          clock,
          systems: () => universe.systems(),
          openMapSystems: async (mapId) =>
            (await ports.maps.findById(mapId))?.kind === 'hub'
              ? new Set(
                  (await ports.systems.list(mapId)).filter((s) => s.visible).map((s) => s.solarSystemId),
                )
              : null,
          announce: (mapId, report) => signals.publish(CHAT_REPORTED, { mapId, report }),
        }),
      inject: [MAP_ACCESS, CLOCK, UNIVERSE_CATALOG, SIGNALS, MAPPING_PORTS],
    },
    {
      provide: IntelJobs,
      useFactory: (
        options: IntelOptions,
        config: AppConfig,
        repo: IntelRepository,
        queries: IntelQueries,
        systems: MappingIntelSystems,
        universe: StaticUniverseCatalog,
        hub: RealtimeHub,
        events: EventLog,
        client: EsiPublicClient,
        clock: Clock,
        fetchFn: typeof fetch,
        live: LiveFlag,
        signals: Signals,
        telemetry?: DomainTelemetry | null,
      ) => {
        const logger = new Logger('Intel');
        const metrics = telemetry ? new TelemetryIntelMetrics(telemetry) : null;
        const zkill = {
          clock,
          fetch: fetchFn,
          metrics,
          userAgent: `Darkbeacon/${version} (+${config.publicUrl}; self-hosted wormhole mapper)`,
        };
        const has = (s: IntelSourceName) => options.sources.has(s);
        const jobs = new IntelJobs({
          repo,
          queries,
          systems,
          universe: new CatalogIntelUniverse(universe),
          publisher: new HubIntelPublisher(hub),
          // Replicas: the leader runs the jobs and every replica pushes to its own viewers.
          ...(config.cluster === 'postgres' ? { changes: new SignalIntelChanges(signals) } : {}),
          events,
          clock,
          metrics,
          killDays: options.killDays,
          ...(has('esi')
            ? { activity: new EsiActivitySource(client), sovereignty: new EsiSovereigntySource(client) }
            : {}),
          ...(has('zkill') ? { history: new ZkillHistory(zkill) } : {}),
          ...(has('r2z2')
            ? {
                feed: new R2z2KillFeed({
                  ...zkill,
                  load: () => repo.state('r2z2'),
                  save: (position) => repo.setState('r2z2', position),
                }),
              }
            : {}),
          onError: (job, error) =>
            logger.warn(`${job}: ${error instanceof Error ? error.message : String(error)}`),
        });
        live.current = () => jobs.live();
        return jobs;
      },
      inject: [
        INTEL_OPTIONS,
        APP_CONFIG,
        INTEL_REPOSITORY,
        IntelQueries,
        MappingIntelSystems,
        UNIVERSE_CATALOG,
        RealtimeHub,
        EVENT_LOG,
        EsiPublicClient,
        CLOCK,
        HTTP_FETCH,
        INTEL_LIVE,
        SIGNALS,
        { token: OBSERVABILITY, optional: true },
      ],
    },
    {
      provide: Standings,
      useFactory: (
        accounts: AccountService,
        characters: CharacterService,
        client: EsiPublicClient,
        clock: Clock,
        repo: IntelRepository,
        database: Database,
      ) =>
        new Standings({
          pilots: new IdentityStandingPilots({
            main: async (accountId) => (await accounts.find(accountId))?.mainCharacterId ?? null,
            listForAccount: (accountId) => characters.listForAccount(accountId),
            scopes: (characterId) => characters.scopes(characterId),
            accessToken: (characterId) => characters.accessToken(characterId),
            withGrants: () => characters.withGrants(),
          }),
          contacts: new EsiContactsSource(client),
          clock,
          store: new KyselyContactListStore(database),
          overrides: repo,
          onError: (message) => new Logger('Intel').warn(message),
        }),
      inject: [AccountService, CharacterService, EsiPublicClient, CLOCK, INTEL_REPOSITORY, Database],
    },
    IntelRuntime,
    StandingsRuntime,
  ],
  exports: [IntelQueries, IntelJobs, IntelNames],
})
export class IntelModule {}
