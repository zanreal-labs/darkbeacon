import { Global, Inject, Logger, Module, type OnModuleInit } from '@nestjs/common';
import {
  AccessRules,
  AccessService,
  InstanceSettingsService,
  type AccessRuleRepository,
  type AccessSubjectsSource,
} from '@darkbeacon/access';
import {
  hasMapRole,
  isRestrictedMapEvent,
  mayReadMapEvent,
  withoutAdminView,
  type Clock,
  type EventBus,
  type EventLog,
  type UnitOfWork,
} from '@darkbeacon/core';
import { Database } from '@darkbeacon/db';
import { AccountService, DiscordBotService, EveDirectoryService } from '@darkbeacon/identity';
import { isEventOfType } from '@darkbeacon/shared';
import {
  KyselyAccessRuleRepository,
  KyselyInstanceSettingsRepository,
} from '../../adapters/access/kysely-access.js';
import { AccessCache } from '../../adapters/access/cached-access.js';
import { IdentitySubjectDirectory } from '../../adapters/access/subject-directory.js';
import type { AppConfig } from '../../config/config.js';
import { ActorResolverRegistry } from '../../platform/actor.js';
import { EventConsumers } from '../../platform/event-consumers.js';
import { APP_CONFIG, CLOCK, EVENT_BUS, EVENT_LOG, MAP_ACCESS, UNIT_OF_WORK } from '../../platform/tokens.js';
import { RealtimeRegistry } from '../../realtime/realtime.registry.js';
import { AccessRulesController, InstanceSettingsController } from './access.controller.js';
import { AdminViewAudit } from './admin-view-audit.js';
import { MapOwnershipRegistry } from './map-ownership.registry.js';

const RULES = 'access.AccessRuleRepository';

/**
 * Map roles, access rules and instance settings. Provides MAP_ACCESS (the authorization
 * service every module checks map roles with) and authorizes `map:<id>` realtime streams.
 * The mapping module feeds map ownership through `MapOwnershipRegistry.use(...)`.
 */
@Global()
@Module({
  controllers: [AccessRulesController, InstanceSettingsController],
  providers: [
    {
      provide: AccessCache,
      useFactory: (db: Database, clock: Clock, bus: EventBus) => {
        const cache = new AccessCache({ clock, inTransaction: () => db.inTransaction });
        // Every process hears every change through the bus, its own and (clustered) the others'.
        bus.subscribe((event) => cache.onEvent(event));
        return cache;
      },
      inject: [Database, CLOCK, EVENT_BUS],
    },
    {
      provide: RULES,
      useFactory: (db: Database, cache: AccessCache) =>
        cache.ruleRepository(new KyselyAccessRuleRepository(db)),
      inject: [Database, AccessCache],
    },
    MapOwnershipRegistry,
    {
      provide: AdminViewAudit,
      useFactory: (db: Database, log: EventLog, clock: Clock) =>
        new AdminViewAudit({
          log,
          clock,
          transactions: db,
          onError: (error) =>
            new Logger('Audit').error(
              `could not record an admin view: ${error instanceof Error ? error.message : String(error)}`,
            ),
          mapName: async (mapId) =>
            (
              await db
                .db<{ maps: { id: string; name: string } }>()
                .selectFrom('maps')
                .select('name')
                .where('id', '=', mapId)
                .executeTakeFirst()
            )?.name ?? null,
        }),
      inject: [Database, EVENT_LOG, CLOCK],
    },
    {
      provide: AccessService,
      // Identity's AccountService is this module's AccessSubjectsSource. Rules, subjects and
      // owners are read through the cache: every request and socket re-check authorizes.
      useFactory: (
        rules: AccessRuleRepository,
        subjects: AccessSubjectsSource,
        ownership: MapOwnershipRegistry,
        cache: AccessCache,
        adminViews: AdminViewAudit,
      ) =>
        new AccessService({
          rules,
          subjects: cache.subjectsSource(subjects),
          ownership: cache.ownership(ownership),
          // An admin's read-only view of a map is recorded before it is granted.
          recordAdminView: (admin, mapId) => adminViews.record(admin, mapId),
        }),
      inject: [RULES, AccountService, MapOwnershipRegistry, AccessCache, AdminViewAudit],
    },
    { provide: MAP_ACCESS, useExisting: AccessService },
    {
      provide: AccessRules,
      useFactory: (
        rules: AccessRuleRepository,
        access: AccessService,
        uow: UnitOfWork,
        events: EventLog,
        clock: Clock,
        eve: EveDirectoryService,
        accounts: AccountService,
        bot: DiscordBotService,
      ) =>
        new AccessRules({
          rules,
          access,
          uow,
          events,
          clock,
          directory: new IdentitySubjectDirectory(eve, accounts, bot),
          subjects: accounts,
        }),
      inject: [
        RULES,
        AccessService,
        UNIT_OF_WORK,
        EVENT_LOG,
        CLOCK,
        EveDirectoryService,
        AccountService,
        DiscordBotService,
      ],
    },
    {
      provide: InstanceSettingsService,
      useFactory: (
        db: Database,
        rules: AccessRuleRepository,
        uow: UnitOfWork,
        events: EventLog,
        clock: Clock,
        config: AppConfig,
      ) =>
        new InstanceSettingsService({
          settings: new KyselyInstanceSettingsRepository(db),
          rules,
          uow,
          events,
          clock,
          discordConfigured: config.discord !== null,
          // An account without a Discord login that has an EVE character came in with EVE (accounts
          // made by hand or by the dev sign-in have neither and say nothing).
          eveAccountsExist: async () =>
            (await db
              .db<{
                account: { id: string; discord_id: string | null };
                eve_character: { id: number; account_id: string };
              }>()
              .selectFrom('account')
              .innerJoin('eve_character', 'eve_character.account_id', 'account.id')
              .select('account.id')
              .where('account.discord_id', 'is', null)
              .limit(1)
              .executeTakeFirst()) !== undefined,
        }),
      inject: [Database, RULES, UNIT_OF_WORK, EVENT_LOG, CLOCK, APP_CONFIG],
    },
  ],
  exports: [MAP_ACCESS, AccessService, AccessRules, MapOwnershipRegistry, InstanceSettingsService],
})
export class AccessModule implements OnModuleInit {
  constructor(
    @Inject(RealtimeRegistry) private readonly realtime: RealtimeRegistry,
    @Inject(AccessService) private readonly access: AccessService,
    @Inject(AccessRules) private readonly rules: AccessRules,
    @Inject(EventConsumers) private readonly consumers: EventConsumers,
    @Inject(ActorResolverRegistry) private readonly actors: ActorResolverRegistry,
    @Inject(InstanceSettingsService) private readonly settings: InstanceSettingsService,
  ) {}

  onModuleInit(): void {
    // The instance API switch: keys and OAuth tokens work while `apiAccess` is on (the default).
    this.actors.useApiSwitch(async () => (await this.settings.current()).apiAccess ?? true);
    this.realtime.registerStream('map', {
      authorize: async (actor, mapId) =>
        actor !== null && hasMapRole(await this.access.roleOf(actor, mapId), 'viewer'),
      // Presence is sent only on the account's own access: an admin viewing a map read-only
      // receives its updates and shows up for nobody.
      mayPublish: async (actor, mapId) =>
        hasMapRole(await this.access.roleOf(withoutAdminView(actor), mapId), 'viewer'),
      // Only those who may edit the map say what they change on it; a viewer changes nothing.
      mayEdit: async (actor, mapId) =>
        hasMapRole(await this.access.roleOf(withoutAdminView(actor), mapId), 'member'),
    });
    // Access rules, shares, the public link and others' route alerts go only to those who may
    // read them over REST, on the WebSocket, SSE and the map's event log alike.
    this.realtime.registerEventFilter('map', async (actor, mapId, event) => {
      if (!isRestrictedMapEvent(event.type)) return event;
      const role = actor ? await this.access.roleOf(withoutAdminView(actor), mapId) : null;
      return mayReadMapEvent(event, role, actor) ? event : null;
    });
    this.consumers.register({
      name: 'access.removed-maps',
      streams: ['map'],
      types: ['map.removed'],
      handle: async (event) => {
        if (isEventOfType(event, 'map.removed')) await this.rules.forgetMap(event.data.id);
      },
    });
  }
}
