import { json, type Database } from '@darkbeacon/db';
import type {
  MapNotification,
  NativeDevice,
  NativeDeviceRepository,
  NotificationRepository,
  PushSubscription,
  PushSubscriptionRepository,
} from '@darkbeacon/notifications';
import {
  hasPingFields,
  type AlertLevel,
  type NotificationKind,
  type NotificationSeverity,
  type PingFields,
} from '@darkbeacon/shared';
import type { SecretBox } from './secret-box.js';

interface InboxTables {
  notification: {
    id: string;
    map_id: string;
    kind: string;
    severity: string;
    title: string;
    body: string;
    url: string | null;
    author: string | null;
    level: string | null;
    solar_system_id: number | string | null;
    /** JSON (`PingFields`); null for a plain message. */
    fields: string | null;
    /** For one account only (notifications/0005); null: everyone on the map. */
    account_id: string | null;
    data: string | null;
    /** Who sent an alert (`kind:id`); null for what the server raised and older alerts. */
    sent_by: string | null;
    created_at: number;
  };
  notification_seen: { account_id: string; seen_at: number };
  notification_dismissed: { account_id: string; notification_id: string; dismissed_at: number };
  notification_push_subscription: {
    account_id: string;
    endpoint: string;
    p256dh: string;
    auth: string;
    created_at: number;
  };
  notification_push_key: { id: number; public_key: string; private_key: string; created_at: number };
  /** The native apps' APNs tokens (notifications/0011). */
  notification_native_device: {
    account_id: string;
    token: string;
    platform: string;
    environment: string;
    created_at: number;
  };
}

type NotificationRow = InboxTables['notification'];

const toNotification = (r: NotificationRow): MapNotification => ({
  id: r.id,
  mapId: r.map_id,
  kind: r.kind as NotificationKind,
  severity: r.severity as NotificationSeverity,
  title: r.title,
  body: r.body,
  url: r.url,
  author: r.author,
  level: (r.level as AlertLevel | null) ?? null,
  solarSystemId: r.solar_system_id == null ? null : Number(r.solar_system_id),
  fields: json.decode<PingFields>(r.fields),
  accountId: r.account_id,
  data: json.decode<Record<string, unknown>>(r.data),
  sentBy: r.sent_by ?? null,
  createdAt: Number(r.created_at),
});

/** Map notifications and when each account last opened the list. */
export class KyselyNotificationRepository implements NotificationRepository {
  constructor(private readonly database: Database) {}

  private get db() {
    return this.database.db<InboxTables>();
  }

  async insert(n: MapNotification): Promise<void> {
    await this.db
      .insertInto('notification')
      .values({
        id: n.id,
        map_id: n.mapId,
        kind: n.kind,
        severity: n.severity,
        title: n.title,
        body: n.body,
        url: n.url,
        author: n.author,
        level: n.level ?? null,
        solar_system_id: n.solarSystemId ?? null,
        fields: hasPingFields(n.fields) ? json.encode(n.fields) : null,
        account_id: n.accountId ?? null,
        data: n.data ? json.encode(n.data) : null,
        sent_by: n.sentBy ?? null,
        created_at: n.createdAt,
      })
      .execute();
  }

  async listForMaps(mapIds: readonly string[], limit: number, accountId: string): Promise<MapNotification[]> {
    if (mapIds.length === 0) return [];
    const query = this.db
      .selectFrom('notification')
      .selectAll()
      .where('map_id', 'in', [...mapIds])
      .where((eb) => eb.or([eb('account_id', 'is', null), eb('account_id', '=', accountId)]))
      // None this account took out of its bell.
      .where(({ not, exists, selectFrom }) =>
        not(
          exists(
            selectFrom('notification_dismissed')
              .select('notification_dismissed.notification_id')
              .whereRef('notification_dismissed.notification_id', '=', 'notification.id')
              .where('notification_dismissed.account_id', '=', accountId),
          ),
        ),
      );
    const rows = await query.orderBy('created_at', 'desc').orderBy('id', 'desc').limit(limit).execute();
    return rows.map(toNotification);
  }

  async find(id: string): Promise<MapNotification | null> {
    const row = await this.db.selectFrom('notification').selectAll().where('id', '=', id).executeTakeFirst();
    return row ? toNotification(row) : null;
  }

  async remove(id: string): Promise<void> {
    await this.db.deleteFrom('notification').where('id', '=', id).execute();
    await this.db.deleteFrom('notification_dismissed').where('notification_id', '=', id).execute();
  }

  async dismiss(accountId: string, ids: readonly string[], at: number): Promise<void> {
    if (ids.length === 0) return;
    await this.db
      .insertInto('notification_dismissed')
      .values(ids.map((id) => ({ account_id: accountId, notification_id: id, dismissed_at: at })))
      .onConflict((oc) => oc.columns(['account_id', 'notification_id']).doNothing())
      .execute();
  }

  async restore(accountId: string, ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return;
    await this.db
      .deleteFrom('notification_dismissed')
      .where('account_id', '=', accountId)
      .where('notification_id', 'in', [...ids])
      .execute();
  }

  async seenAt(accountId: string): Promise<number | null> {
    const row = await this.db
      .selectFrom('notification_seen')
      .select('seen_at')
      .where('account_id', '=', accountId)
      .executeTakeFirst();
    return row ? Number(row.seen_at) : null;
  }

  async markSeen(accountId: string, at: number): Promise<void> {
    await this.db
      .insertInto('notification_seen')
      .values({ account_id: accountId, seen_at: at })
      .onConflict((oc) => oc.column('account_id').doUpdateSet({ seen_at: at }))
      .execute();
  }

  async prune(before: number): Promise<void> {
    await this.db.deleteFrom('notification').where('created_at', '<', before).execute();
    // A dismissal outlives no notification it hid (they are dismissed after they were made).
    await this.db.deleteFrom('notification_dismissed').where('dismissed_at', '<', before).execute();
  }
}

/** The browsers subscribed to Web Push, per account. */
export class KyselyPushSubscriptionRepository implements PushSubscriptionRepository {
  constructor(private readonly database: Database) {}

  private get db() {
    return this.database.db<InboxTables>();
  }

  async save(s: PushSubscription, at: number): Promise<void> {
    await this.db
      .insertInto('notification_push_subscription')
      .values({
        account_id: s.accountId,
        endpoint: s.endpoint,
        p256dh: s.p256dh,
        auth: s.auth,
        created_at: at,
      })
      .onConflict((oc) =>
        oc.columns(['account_id', 'endpoint']).doUpdateSet({ p256dh: s.p256dh, auth: s.auth }),
      )
      .execute();
  }

  async remove(accountId: string, endpoint: string): Promise<void> {
    await this.db
      .deleteFrom('notification_push_subscription')
      .where('account_id', '=', accountId)
      .where('endpoint', '=', endpoint)
      .execute();
  }

  async forget(endpoint: string): Promise<void> {
    await this.db.deleteFrom('notification_push_subscription').where('endpoint', '=', endpoint).execute();
  }

  async all(): Promise<PushSubscription[]> {
    const rows = await this.db.selectFrom('notification_push_subscription').selectAll().execute();
    return rows.map((r) => ({
      accountId: r.account_id,
      endpoint: r.endpoint,
      p256dh: r.p256dh,
      auth: r.auth,
    }));
  }
}

/** The native apps' devices (APNs tokens), per account: a token belongs to its latest account. */
export class KyselyNativeDeviceRepository implements NativeDeviceRepository {
  constructor(private readonly database: Database) {}

  private get db() {
    return this.database.db<InboxTables>();
  }

  async save(d: NativeDevice, at: number): Promise<void> {
    // Someone else signed in on the device: it stops getting the previous account's notifications.
    await this.db
      .deleteFrom('notification_native_device')
      .where('token', '=', d.token)
      .where('account_id', '!=', d.accountId)
      .execute();
    await this.db
      .insertInto('notification_native_device')
      .values({
        account_id: d.accountId,
        token: d.token,
        platform: d.platform,
        environment: d.environment,
        created_at: at,
      })
      .onConflict((oc) =>
        oc.columns(['account_id', 'token']).doUpdateSet({ platform: d.platform, environment: d.environment }),
      )
      .execute();
  }

  async remove(accountId: string, token: string): Promise<void> {
    await this.db
      .deleteFrom('notification_native_device')
      .where('account_id', '=', accountId)
      .where('token', '=', token)
      .execute();
  }

  async forget(token: string): Promise<void> {
    await this.db.deleteFrom('notification_native_device').where('token', '=', token).execute();
  }

  async all(): Promise<NativeDevice[]> {
    const rows = await this.db.selectFrom('notification_native_device').selectAll().execute();
    return rows.map((r) => ({
      accountId: r.account_id,
      token: r.token,
      platform: r.platform === 'macos' ? 'macos' : 'ios',
      environment: r.environment === 'production' ? 'production' : 'sandbox',
    }));
  }
}

/**
 * The server's VAPID key pair: made once (by the first process that needs it) and kept, sealed,
 * so subscriptions stay valid across restarts and replicas.
 */
export async function vapidKeys(
  database: Database,
  secrets: SecretBox,
  make: () => { publicKey: string; privateKey: string },
  now: number,
): Promise<{ publicKey: string; privateKey: string }> {
  const db = database.db<InboxTables>();
  const read = () =>
    db.selectFrom('notification_push_key').selectAll().where('id', '=', 1).executeTakeFirst();
  let row = await read();
  if (!row) {
    const made = make();
    await db
      .insertInto('notification_push_key')
      .values({
        id: 1,
        public_key: made.publicKey,
        private_key: secrets.seal(made.privateKey),
        created_at: now,
      })
      .onConflict((oc) => oc.column('id').doNothing())
      .execute();
    row = await read();
  }
  if (!row) throw new Error('no VAPID key pair');
  return { publicKey: row.public_key, privateKey: secrets.open(row.private_key) };
}
