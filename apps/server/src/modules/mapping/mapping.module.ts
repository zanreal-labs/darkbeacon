import { Inject, Logger, Module, type OnApplicationBootstrap, type OnModuleInit } from '@nestjs/common';
import { HttpAdapterHost, ModuleRef } from '@nestjs/core';
import type { FastifyInstance } from 'fastify';
import {
  hasMapRole,
  parseStream,
  type Clock,
  type DomainEvent,
  type EventLog,
  type MapAccess,
  type UnitOfWork,
} from '@darkbeacon/core';
import { Database } from '@darkbeacon/db';
import { AccessRules, InstanceSettingsService } from '@darkbeacon/access';
import { AccountService } from '@darkbeacon/identity';
import { InstanceMapDirectory } from '../../adapters/mapping/map-directory.js';
import {
  CHAIN_EVENT_TYPES,
  ChainOverlaySlot,
  ChainPresenceUseCases,
  BookmarkNumberUseCases,
  CommentUseCases,
  ConnectionIntelQuery,
  ConnectionUseCases,
  MapPreferenceUseCases,
  MapSnapshotQuery,
  PassageRecorder,
  MapTransfer,
  MapBatchUseCases,
  ClipboardUseCases,
  PingUseCases,
  LinkedMapQueries,
  HubMapUseCases,
  PassageUseCases,
  MapUseCases,
  SignatureUseCases,
  StructureUseCases,
  SystemUseCases,
  eolNoticeText,
  type EolNotice,
  type MapRepository,
  type MappingPorts,
  type UniverseCatalog,
} from '@darkbeacon/mapping';
import {
  KyselyChangeStamps,
  KyselyConnectionRepository,
  KyselyMapRepository,
  KyselyPassageRepository,
  KyselySignatureRepository,
  KyselySystemRepository,
} from '../../adapters/mapping/kysely-repositories.js';
import { KyselyMapPreferenceRepository } from '../../adapters/mapping/kysely-preferences.js';
import { KyselyChainPresenceRepository } from '../../adapters/mapping/kysely-chain-presence.js';
import { DirectoryAuthors } from '../../adapters/mapping/author-directory.js';
import { KyselyCommentRepository, KyselyStructureRepository } from '../../adapters/mapping/kysely-intel.js';
import { KyselyPilotDirectory } from '../../adapters/mapping/pilot-directory.js';
import { KyselyPingRepository } from '../../adapters/mapping/kysely-pings.js';
import { charactersOfAccount, KyselyMapFcRepository } from '../../adapters/notifications/kysely-map-fcs.js';
import { Inbox, MapFcs } from '@darkbeacon/notifications';
import { MappingMapOwnership } from '../../adapters/mapping/map-ownership.js';
import { KyselyShareRepository } from '../../adapters/sharing/kysely-sharing.js';
import { isEventOfType, LOCAL_INSTANCE } from '@darkbeacon/shared';
import { AsyncAuditScope, AuditDirectoryRegistry } from '../../platform/audit.js';
import { EventConsumers } from '../../platform/event-consumers.js';
import { CLOCK, EVENT_LOG, MAP_ACCESS, UNIT_OF_WORK, UNIVERSE_CATALOG } from '../../platform/tokens.js';
import { MapOwnershipRegistry } from '../access/map-ownership.registry.js';
import { RealtimeRegistry } from '../../realtime/realtime.registry.js';
import {
  BookmarkNumbersController,
  ConnectionsController,
  MapPreferencesController,
  MapsController,
  SignaturesController,
  SystemsController,
} from './mapping.controllers.js';
import { CommentsController, StructuresController } from './intel.controllers.js';
import { SignatureSweep } from './signature-sweep.js';
import { tellSiteAlert } from './site-alerts.js';
import { MergedWriteRouter } from './merged-writes.js';
import { AdminMapsController, MapLifecycleController } from './lifecycle.controllers.js';
import { MAP_FILE_LIMIT, MAP_FILE_TYPE, MapFilesController } from './transfer.controller.js';
import { MapApiController } from './map-api.controller.js';
import { CanvasController } from './canvas.controller.js';
import { SweeperRuntime } from './sweeper.runtime.js';
import { CHAIN_OVERLAY, MAP_OWNERSHIP, MAP_REPOSITORY, MAPPING_PORTS } from './mapping.tokens.js';

const eolLogger = new Logger('EolNotices');

/**
 * Notify when EOL is personal: each account that set it on the connection gets the change in its
 * own bell (and a Discord direct message with Discord linked, through `notification.raised`),
 * while it may still see the map. No channel ever gets it.
 */
async function tellEol(
  notices: EolNotice[],
  deps: { universe: UniverseCatalog; access: MapAccess; modules: ModuleRef },
): Promise<void> {
  let inbox: Inbox;
  try {
    inbox = deps.modules.get(Inbox, { strict: false });
  } catch {
    return;
  }
  const name = (id: number) => deps.universe.getSystem(id)?.name ?? String(id);
  for (const notice of notices) {
    try {
      const role = await deps.access.roleOf(
        { kind: 'account', id: notice.accountId, instanceRole: 'user' },
        notice.mapId,
      );
      if (!hasMapRole(role, 'viewer')) continue;
      const { title, body } = eolNoticeText(notice, name);
      await inbox.raise({
        mapId: notice.mapId,
        kind: 'eol',
        severity: 'warning',
        title,
        body,
        url: null,
        author: null,
        solarSystemId: notice.target,
        accountId: notice.accountId,
        data: { connectionId: notice.connectionId, what: notice.what },
      });
    } catch (error) {
      eolLogger.warn(
        `could not tell ${notice.accountId}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}

const useCase = <T>(type: new (ports: MappingPorts) => T) => ({
  provide: type,
  useFactory: (ports: MappingPorts) => new type(ports),
  inject: [MAPPING_PORTS],
});

/**
 * Maps, systems, connections, signatures and labels: REST under /api/maps and the mapping part
 * of the `map:<id>` snapshot.
 */
@Module({
  controllers: [
    MapsController,
    MapLifecycleController,
    AdminMapsController,
    MapFilesController,
    MapApiController,
    CanvasController,
    MapPreferencesController,
    SystemsController,
    ConnectionsController,
    BookmarkNumbersController,
    SignaturesController,
    CommentsController,
    StructuresController,
  ],
  providers: [
    {
      provide: MAP_REPOSITORY,
      useFactory: (db: Database) => new KyselyMapRepository(db),
      inject: [Database],
    },
    {
      provide: MAP_OWNERSHIP,
      useFactory: (maps: MapRepository) => new MappingMapOwnership(maps),
      inject: [MAP_REPOSITORY],
    },
    { provide: CHAIN_OVERLAY, useFactory: () => new ChainOverlaySlot() },
    {
      provide: MAPPING_PORTS,
      useFactory: (
        database: Database,
        maps: MapRepository,
        universe: UniverseCatalog,
        events: EventLog,
        uow: UnitOfWork,
        clock: Clock,
        access: MapAccess,
        overlay: ChainOverlaySlot,
        directory: AuditDirectoryRegistry,
        accounts: AccountService,
        settings: InstanceSettingsService,
        rules: AccessRules,
        modules: ModuleRef,
      ): MappingPorts => ({
        maps,
        systems: new KyselySystemRepository(database),
        connections: new KyselyConnectionRepository(database),
        signatures: new KyselySignatureRepository(database),
        passages: new KyselyPassageRepository(database),
        pilots: new KyselyPilotDirectory(database),
        stamps: new KyselyChangeStamps(database),
        overlay,
        presence: new KyselyChainPresenceRepository(database),
        universe,
        authors: new DirectoryAuthors(directory),
        structures: new KyselyStructureRepository(database),
        comments: new KyselyCommentRepository(database),
        access,
        events,
        uow,
        clock,
        directory: new InstanceMapDirectory(accounts, settings, rules),
        pings: new KyselyPingRepository(database),
        pingAuthors: directory,
        pingFcs: new MapFcs({
          fcs: new KyselyMapFcRepository(database),
          access,
          clock,
          charactersOf: charactersOfAccount(database),
        }),
        eolNotices: (notices) => tellEol(notices, { universe, access, modules }),
      }),
      inject: [
        Database,
        MAP_REPOSITORY,
        UNIVERSE_CATALOG,
        EVENT_LOG,
        UNIT_OF_WORK,
        CLOCK,
        MAP_ACCESS,
        CHAIN_OVERLAY,
        AuditDirectoryRegistry,
        AccountService,
        InstanceSettingsService,
        AccessRules,
        ModuleRef,
      ],
    },
    MergedWriteRouter,
    SweeperRuntime,
    useCase(MapUseCases),
    useCase(MapTransfer),
    useCase(MapBatchUseCases),
    useCase(ClipboardUseCases),
    useCase(PingUseCases),
    {
      provide: LinkedMapQueries,
      useFactory: (ports: MappingPorts, database: Database) => {
        // A merged map's own sources are on it already: not "elsewhere" from there.
        const shares = new KyselyShareRepository(database);
        return new LinkedMapQueries(ports, async (mapId) =>
          (await shares.listActiveForTarget({ instance: LOCAL_INSTANCE, mapId }))
            .filter((share) => !share.hidden && share.source.instance === LOCAL_INSTANCE)
            .map((share) => share.source.mapId),
        );
      },
      inject: [MAPPING_PORTS, Database],
    },
    useCase(HubMapUseCases),
    useCase(ChainPresenceUseCases),
    useCase(SystemUseCases),
    useCase(ConnectionUseCases),
    useCase(SignatureUseCases),
    useCase(BookmarkNumberUseCases),
    useCase(MapSnapshotQuery),
    useCase(ConnectionIntelQuery),
    useCase(PassageRecorder),
    useCase(PassageUseCases),
    {
      provide: CommentUseCases,
      useFactory: (ports: MappingPorts, database: Database) =>
        new CommentUseCases({ ...ports, comments: new KyselyCommentRepository(database) }),
      inject: [MAPPING_PORTS, Database],
    },
    {
      provide: StructureUseCases,
      useFactory: (ports: MappingPorts, database: Database) =>
        new StructureUseCases({ ...ports, structures: new KyselyStructureRepository(database) }),
      inject: [MAPPING_PORTS, Database],
    },
    SignatureSweep,
    {
      provide: MapPreferenceUseCases,
      useFactory: (database: Database, access: MapAccess, clock: Clock) =>
        new MapPreferenceUseCases({
          preferences: new KyselyMapPreferenceRepository(database),
          access,
          clock,
        }),
      inject: [Database, MAP_ACCESS, CLOCK],
    },
  ],
  exports: [
    CHAIN_OVERLAY,
    MAP_REPOSITORY,
    MAP_OWNERSHIP,
    MAPPING_PORTS,
    MapUseCases,
    SystemUseCases,
    ConnectionUseCases,
    SignatureUseCases,
    BookmarkNumberUseCases,
    ChainPresenceUseCases,
    CommentUseCases,
    StructureUseCases,
    PassageUseCases,
    PingUseCases,
    SweeperRuntime,
    ConnectionIntelQuery,
    MergedWriteRouter,
    HubMapUseCases,
  ],
})
export class MappingModule implements OnModuleInit, OnApplicationBootstrap {
  private readonly logger = new Logger('Mapping');

  constructor(
    @Inject(RealtimeRegistry) private readonly registry: RealtimeRegistry,
    @Inject(MapSnapshotQuery) private readonly snapshots: MapSnapshotQuery,
    @Inject(MapOwnershipRegistry) private readonly ownershipRegistry: MapOwnershipRegistry,
    @Inject(MAP_OWNERSHIP) private readonly ownership: MappingMapOwnership,
    @Inject(EventConsumers) private readonly consumers: EventConsumers,
    @Inject(PassageRecorder) private readonly passages: PassageRecorder,
    @Inject(EVENT_LOG) private readonly log: EventLog,
    @Inject(BookmarkNumberUseCases) private readonly numbers: BookmarkNumberUseCases,
    @Inject(ChainPresenceUseCases) private readonly presence: ChainPresenceUseCases,
    @Inject(AsyncAuditScope) private readonly audit: AsyncAuditScope,
    @Inject(HttpAdapterHost) private readonly http: HttpAdapterHost,
    @Inject(MAPPING_PORTS) private readonly ports: MappingPorts,
    @Inject(ModuleRef) private readonly modules: ModuleRef,
  ) {}

  /** Wormholes mapped before bookmark numbers existed get theirs once, as the server. */
  async onApplicationBootstrap(): Promise<void> {
    const maps = await this.audit.run(
      { channel: { kind: 'system', id: 'bookmark-numbers' }, origin: undefined },
      () => this.numbers.backfill(),
    );
    if (maps.length > 0) this.logger.log(`numbered the wormholes of ${maps.length} map(s)`);
    // Maps without a chain record get one from their history, the others are brought up to date.
    const replayed = await this.presence.backfillAll();
    if (replayed.length > 0) this.logger.log(`recorded the chain history of ${replayed.length} map(s)`);
  }

  onModuleInit(): void {
    // Map files can be larger than the 1 MB a JSON body may be.
    const fastify = this.http.httpAdapter.getInstance<FastifyInstance>();
    if (!fastify.hasContentTypeParser(MAP_FILE_TYPE)) {
      fastify.addContentTypeParser(
        MAP_FILE_TYPE,
        { parseAs: 'string', bodyLimit: MAP_FILE_LIMIT },
        (_req, body, done) => {
          try {
            done(null, JSON.parse(String(body)) as unknown);
          } catch (error) {
            done(Object.assign(error as Error, { statusCode: 400 }), undefined);
          }
        },
      );
    }
    this.registry.registerSnapshot('map', (mapId, actor) => this.snapshots.snapshot(actor, mapId));
    // Jumps through a connection become passages. Auto-mapping adds the connection only after the
    // jump that found it, so a new connection also looks back for the jumps just before it.
    this.consumers.register({
      name: 'mapping.passages',
      streams: ['map'],
      types: ['character.jumped', 'connection.added'],
      handle: async (event) => {
        if (isEventOfType(event, 'character.jumped')) await this.recordJump(event);
        else if (isEventOfType(event, 'connection.added')) {
          const { source, target } = event.data;
          const earlier = await this.log.readSince(
            event.stream,
            Math.max(0, event.seq - 1 - LOOK_BACK),
            LOOK_BACK,
          );
          for (const jump of earlier) {
            if (jump.seq >= event.seq || !isEventOfType(jump, 'character.jumped')) continue;
            const pair = new Set([jump.data.from, jump.data.to]);
            if (pair.has(source) && pair.has(target)) await this.recordJump(jump);
          }
        }
      },
    });
    // When systems were last in the chain from home: recorded after every change that may move it,
    // the map's own and (on maps that merge others) the merge's.
    this.consumers.register({
      name: 'mapping.chain-presence',
      streams: ['map'],
      types: CHAIN_EVENT_TYPES,
      handle: async (event) => {
        const stream = parseStream(event.stream);
        if (stream?.kind !== 'map' || !this.presence.moves(stream.id, event.type, event.data)) return;
        await this.presence.record(stream.id);
      },
    });
    // A site the map's admins asked about, scanned on the map: everyone on it hears once.
    this.consumers.register({
      name: 'mapping.site-alerts',
      streams: ['map'],
      types: ['signature.added', 'signature.updated'],
      // After the commit, as the bell and Discord are told: a failure never holds up the map.
      handle: async (event) => async () => {
        let inbox: Inbox;
        try {
          inbox = this.modules.get(Inbox, { strict: false });
        } catch {
          return;
        }
        await tellSiteAlert(event, { ports: this.ports, inbox }).catch((error: unknown) =>
          this.logger.warn(
            `site alert not raised: ${error instanceof Error ? error.message : String(error)}`,
          ),
        );
      },
    });
    // Access answers map roles from map ownership; it cannot inject mapping directly (DI cycle).
    this.ownershipRegistry.use(this.ownership);
  }

  private async recordJump(event: DomainEvent): Promise<void> {
    const stream = parseStream(event.stream);
    if (stream?.kind !== 'map' || !isEventOfType(event, 'character.jumped')) return;
    await this.passages.record({
      mapId: stream.id,
      eventId: event.id,
      characterId: event.data.characterId,
      shipTypeId: event.data.shipTypeId,
      from: event.data.from,
      to: event.data.to,
      occurredAt: event.occurredAt,
    });
  }
}

/** How many events before a new connection the jump that discovered it may lie. */
const LOOK_BACK = 50;
