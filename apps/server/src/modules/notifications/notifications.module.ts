import {
  Global,
  Inject,
  Injectable,
  Logger,
  Module,
  type OnApplicationShutdown,
  type OnModuleInit,
} from '@nestjs/common';
import { InstanceSettingsService } from '@darkbeacon/access';
import {
  actorRef,
  BELL_STREAM_KIND,
  bellStream,
  mapStream,
  newEvent,
  personalStream,
  type Clock,
  type EventLog,
  type Leadership,
  type MapAccess,
  type UnitOfWork,
} from '@darkbeacon/core';
import { Database, json } from '@darkbeacon/db';
import {
  AlertPresets,
  Inbox,
  MapFcs,
  NotifierRegistry,
  WebhookAdmin,
  WebhookDispatcher,
} from '@darkbeacon/notifications';
import type { DomainTelemetry } from '@darkbeacon/observability';
import { isEventOfType, isMergedCopy, PingRoles } from '@darkbeacon/shared';
import { countingDeliveries, HttpWebhookSender } from '../../adapters/notifications/http-webhook-sender.js';
import { KyselyAlertPresetRepository } from '../../adapters/notifications/kysely-alert-presets.js';
import { charactersOfAccount, KyselyMapFcRepository } from '../../adapters/notifications/kysely-map-fcs.js';
import { loadApnsSender } from '../../adapters/notifications/apns-sender.js';
import {
  KyselyNativeDeviceRepository,
  KyselyNotificationRepository,
  KyselyPushSubscriptionRepository,
  vapidKeys,
} from '../../adapters/notifications/kysely-inbox.js';
import { KyselyWebhookRepository } from '../../adapters/notifications/kysely-webhook-repository.js';
import { makeVapidKeys, WebPushSender } from '../../adapters/notifications/web-push-sender.js';
import { AuditDirectoryRegistry } from '../../platform/audit.js';
import { SecretBox } from '../../adapters/notifications/secret-box.js';
import type { AppConfig } from '../../config/config.js';
import { EventConsumers } from '../../platform/event-consumers.js';
import { RealtimeRegistry } from '../../realtime/realtime.registry.js';
import { MaintenanceMode } from '../../platform/maintenance.js';
import {
  APP_CONFIG,
  CLOCK,
  EVENT_LOG,
  LEADERSHIP,
  MAP_ACCESS,
  OBSERVABILITY,
  UNIT_OF_WORK,
} from '../../platform/tokens.js';
import { NotificationsController } from './notifications.controller.js';
import { WebhooksController } from './webhooks.controller.js';

const RETRY_EVERY_MS = 5_000;

/** Who may ping a map: its `settings.pings`, null when it has none (every member). */
function pingRolesOf(database: Database) {
  return async (mapId: string): Promise<PingRoles | null> => {
    const row = await database
      .db<{ maps: { id: string; settings: string } }>()
      .selectFrom('maps')
      .select('settings')
      .where('id', '=', mapId)
      .executeTakeFirst();
    const parsed = PingRoles.safeParse(json.decode<{ pings?: unknown }>(row?.settings)?.pings);
    return parsed.success ? parsed.data : null;
  };
}

/** Who `notification.raised` is from: the bell, on behalf of whoever raised the notification. */
const NOTIFICATIONS_ACTOR = { kind: 'system', id: 'notifications' } as const;
const PRUNE_EVERY_MS = 60 * 60_000;
const KEEP_DELIVERIES_MS = 30 * 24 * 60 * 60_000;

/**
 * Queues deliveries from a durable event-log consumer, so a crash or restart between a commit
 * and its deliveries loses nothing, and resends failed deliveries on a timer.
 */
@Injectable()
export class WebhookWorker implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger('Webhooks');
  private readonly cleanups: Array<() => void> = [];

  constructor(
    @Inject(WebhookDispatcher) private readonly dispatcher: WebhookDispatcher,
    @Inject(WebhookAdmin) private readonly admin: WebhookAdmin,
    @Inject(KyselyWebhookRepository) private readonly webhooks: KyselyWebhookRepository,
    @Inject(EventConsumers) private readonly consumers: EventConsumers,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(LEADERSHIP) private readonly leadership: Leadership,
    @Inject(MaintenanceMode) private readonly maintenance: MaintenanceMode,
  ) {}

  onModuleInit(): void {
    this.consumers.register({
      name: 'webhooks',
      streams: ['map'],
      handle: async (event) => {
        // No webhook outlives its map, and none is told about the deletion.
        if (isEventOfType(event, 'map.removed')) return this.admin.forgetMap(event.data.id);
        // A map that merges others: its webhooks hear its own changes, not the merged copies.
        if (isMergedCopy(event)) return;
        const queued = await this.dispatcher.queue(event);
        return queued.length > 0 ? () => this.dispatcher.send(queued) : undefined;
      },
    });
    this.cleanups.push(
      every(
        RETRY_EVERY_MS,
        // Retries go out from one replica only (the leader), never twice.
        () =>
          this.maintenance.active || !this.leadership.isLeader()
            ? Promise.resolve()
            : this.dispatcher.retryDue(),
        this.logger,
      ),
      every(
        PRUNE_EVERY_MS,
        () =>
          this.leadership.isLeader()
            ? this.webhooks.pruneDeliveries(this.clock.now() - KEEP_DELIVERIES_MS)
            : Promise.resolve(),
        this.logger,
      ),
    );
  }

  onApplicationShutdown(): void {
    for (const cleanup of this.cleanups.splice(0)) cleanup();
  }
}

/** Old notifications are dropped daily (by the leader). */
@Injectable()
export class InboxWorker implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger('Notifications');
  private stop: (() => void) | null = null;

  constructor(
    @Inject(Inbox) private readonly inbox: Inbox,
    @Inject(NotifierRegistry) private readonly notifiers: NotifierRegistry,
    @Inject(LEADERSHIP) private readonly leadership: Leadership,
    @Inject(RealtimeRegistry) private readonly realtime: RealtimeRegistry,
  ) {}

  onModuleInit(): void {
    // An account's bell (what it acknowledged or cleared) reaches its own tabs and devices alone.
    this.realtime.registerStream(BELL_STREAM_KIND, {
      authorize: (actor, accountId) => actor?.kind === 'account' && actor.id === accountId,
    });
    // Plugins and the server's own notices reach the bell (and devices) of the map's members.
    const remove = this.notifiers.add(this.inbox);
    const prune = every(
      PRUNE_EVERY_MS,
      () => (this.leadership.isLeader() ? this.inbox.prune() : Promise.resolve()),
      this.logger,
    );
    this.stop = () => {
      remove();
      prune();
    };
  }

  onApplicationShutdown(): void {
    this.stop?.();
  }
}

function every(ms: number, work: () => Promise<unknown>, logger: Logger): () => void {
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    work()
      .catch((error: unknown) => logger.error(error instanceof Error ? error.message : String(error)))
      .finally(() => (running = false));
  }, ms);
  timer.unref();
  return () => clearInterval(timer);
}

/**
 * The Notifier registry (global, plugins add channels to it) and per-map webhooks: a durable
 * consumer of the event log that signs, sends and retries deliveries.
 */
@Global()
@Module({
  controllers: [WebhooksController, NotificationsController],
  providers: [
    {
      provide: NotifierRegistry,
      useFactory: () => {
        const logger = new Logger('Notifier');
        return new NotifierRegistry((error, notifier) =>
          logger.error(`${notifier.id}: ${error instanceof Error ? error.message : String(error)}`),
        );
      },
    },
    {
      provide: KyselyWebhookRepository,
      useFactory: (database: Database, config: AppConfig) =>
        new KyselyWebhookRepository(database, new SecretBox(config.secretKey, 'webhook-secret')),
      inject: [Database, APP_CONFIG],
    },
    {
      provide: WebhookDispatcher,
      useFactory: (
        webhooks: KyselyWebhookRepository,
        clock: Clock,
        settings: InstanceSettingsService,
        events: EventLog,
        telemetry?: DomainTelemetry | null,
      ) => {
        const http = new HttpWebhookSender({
          allowPrivate: async () => (await settings.current()).webhooksToPrivateNetworks,
        });
        const sender = telemetry
          ? countingDeliveries(http, (ok) => telemetry.notificationDelivered('webhook', ok))
          : http;
        return new WebhookDispatcher({
          webhooks,
          sender,
          clock,
          events,
          enabled: async () => (await settings.current()).webhooksEnabled ?? true,
        });
      },
      inject: [
        KyselyWebhookRepository,
        CLOCK,
        InstanceSettingsService,
        EVENT_LOG,
        { token: OBSERVABILITY, optional: true },
      ],
    },
    {
      provide: WebhookAdmin,
      useFactory: (
        webhooks: KyselyWebhookRepository,
        dispatcher: WebhookDispatcher,
        clock: Clock,
        access: MapAccess,
        events: EventLog,
        uow: UnitOfWork,
      ) => new WebhookAdmin({ webhooks, dispatcher, clock, access, events, uow }),
      inject: [KyselyWebhookRepository, WebhookDispatcher, CLOCK, MAP_ACCESS, EVENT_LOG, UNIT_OF_WORK],
    },
    WebhookWorker,
    {
      provide: Inbox,
      useFactory: async (
        database: Database,
        config: AppConfig,
        clock: Clock,
        access: MapAccess,
        directory: AuditDirectoryRegistry,
        events: EventLog,
        uow: UnitOfWork,
        fcs: MapFcs,
      ) => {
        const logger = new Logger('Notifications');
        const keys = await vapidKeys(
          database,
          new SecretBox(config.secretKey, 'vapid-private-key'),
          makeVapidKeys,
          clock.now(),
        ).catch((error: unknown) => {
          logger.warn(`Web Push off: ${error instanceof Error ? error.message : String(error)}`);
          return null;
        });
        // APNs for the native apps: off unless APNS_KEY_ID, APNS_TEAM_ID and APNS_KEY_PATH are set
        // and the key file reads as a .p8 key (docs/native.md).
        if (config.apnsMissing?.length)
          logger.warn(`APNs off: set ${config.apnsMissing.join(', ')} too (or none of APNS_*)`);
        const apns = config.apns ? await loadApnsSender(config.apns, (m) => logger.warn(m)) : null;
        if (apns) logger.log(`APNs on for ${config.apns!.topic}`);
        const maps = database.db<{ maps: { id: string; name: string; slug: string } }>();
        return new Inbox({
          notifications: new KyselyNotificationRepository(database),
          subscriptions: new KyselyPushSubscriptionRepository(database),
          ...(keys ? { push: new WebPushSender(keys, config.publicUrl) } : {}),
          devices: new KyselyNativeDeviceRepository(database),
          ...(apns ? { nativePush: apns } : {}),
          access,
          clock,
          maps: {
            namesOf: async (ids) => {
              if (ids.length === 0) return new Map();
              const rows = await maps
                .selectFrom('maps')
                .select(['id', 'name', 'slug'])
                .where('id', 'in', [...ids])
                .execute();
              return new Map(rows.map((r) => [r.id, { name: r.name, slug: r.slug }]));
            },
          },
          authorName: async (actor) => {
            if (actor.kind !== 'account') return null;
            const account = await directory.account(actor.id).catch(() => null);
            return account?.mainCharacterName ?? account?.name ?? null;
          },
          pingRoles: pingRolesOf(database),
          isFc: (actor, mapId) => fcs.isFc(actor, mapId),
          onPushError: (error) =>
            logger.warn(`push: ${error instanceof Error ? error.message : String(error)}`),
          announceBell: async (actor, change) => {
            await uow.transaction(() =>
              events.append([
                newEvent({
                  stream: bellStream(actor.id),
                  type: 'bell.changed',
                  actor: actorRef(actor),
                  data: change,
                  occurredAt: clock.now(),
                }),
              ]),
            );
          },
          announceRetracted: async (actor, alert) => {
            await uow.transaction(() =>
              events.append([
                newEvent({
                  stream: mapStream(alert.mapId),
                  type: 'alert.retracted',
                  actor: actorRef(actor),
                  data: alert,
                  occurredAt: clock.now(),
                }),
              ]),
            );
          },
          announce: async (actor, alert) => {
            await uow.transaction(() =>
              events.append([
                newEvent({
                  stream: mapStream(alert.mapId),
                  type: 'alert.sent',
                  actor: actorRef(actor),
                  data: alert,
                  occurredAt: alert.createdAt,
                }),
              ]),
            );
          },
          // Channels outside the app (the Discord notifier) read what the bell kept from the log.
          // One for a single member never goes on the map's stream (its viewers, webhooks): it
          // goes on the map's personal stream, which only plugins' durable consumers read.
          publish: async (n) => {
            await uow.transaction(() =>
              events.append([
                newEvent({
                  stream: n.accountId ? personalStream(n.mapId) : mapStream(n.mapId),
                  type: 'notification.raised',
                  actor: NOTIFICATIONS_ACTOR,
                  data: {
                    id: n.id,
                    mapId: n.mapId,
                    kind: n.kind,
                    severity: n.severity,
                    title: n.title,
                    body: n.body,
                    url: n.url,
                    author: n.author,
                    level: n.level ?? null,
                    solarSystemId: n.solarSystemId ?? null,
                    accountId: n.accountId ?? null,
                    data: n.data ?? null,
                    fields: n.fields ?? null,
                    createdAt: n.createdAt,
                  },
                  occurredAt: n.createdAt,
                }),
              ]),
            );
          },
        });
      },
      inject: [
        Database,
        APP_CONFIG,
        CLOCK,
        MAP_ACCESS,
        AuditDirectoryRegistry,
        EVENT_LOG,
        UNIT_OF_WORK,
        MapFcs,
      ],
    },
    InboxWorker,
    {
      provide: MapFcs,
      useFactory: (database: Database, clock: Clock, access: MapAccess) =>
        new MapFcs({
          fcs: new KyselyMapFcRepository(database),
          access,
          clock,
          charactersOf: charactersOfAccount(database),
        }),
      inject: [Database, CLOCK, MAP_ACCESS],
    },
    {
      provide: AlertPresets,
      useFactory: (database: Database, clock: Clock, access: MapAccess, uow: UnitOfWork, fcs: MapFcs) =>
        new AlertPresets({
          presets: new KyselyAlertPresetRepository(database),
          access,
          clock,
          uow,
          pingRoles: pingRolesOf(database),
          isFc: (actor, mapId) => fcs.isFc(actor, mapId),
        }),
      inject: [Database, CLOCK, MAP_ACCESS, UNIT_OF_WORK, MapFcs],
    },
  ],
  exports: [NotifierRegistry, WebhookAdmin, Inbox, MapFcs],
})
export class NotificationsModule {}
