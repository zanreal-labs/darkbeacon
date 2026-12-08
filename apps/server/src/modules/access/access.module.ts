import { Global, Inject, Module, type OnModuleInit } from '@nestjs/common';
import {
  AccessRules,
  AccessService,
  InstanceSettingsService,
  type AccessRuleRepository,
  type AccessSubjectsSource,
} from '@darkbeacon/access';
import { hasMapRole, type Clock, type EventBus, type EventLog, type UnitOfWork } from '@darkbeacon/core';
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
      provide: AccessService,
      // Identity's AccountService is this module's AccessSubjectsSource. Rules, subjects and
      // owners are read through the cache: every request and socket re-check authorizes.
      useFactory: (
        rules: AccessRuleRepository,
        subjects: AccessSubjectsSource,
        ownership: MapOwnershipRegistry,
        cache: AccessCache,
      ) =>
        new AccessService({
          rules,
          subjects: cache.subjectsSource(subjects),
          ownership: cache.ownership(ownership),
        }),
      inject: [RULES, AccountService, MapOwnershipRegistry, AccessCache],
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
