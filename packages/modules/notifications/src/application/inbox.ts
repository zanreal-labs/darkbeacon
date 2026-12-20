import {
  ConflictError,
  ForbiddenError,
  hasMapRole,
  newId,
  NotFoundError,
  RateLimitedError,
  requireAccount,
  requireMapRole,
  type Actor,
  type Clock,
  type MapAccess,
} from '@darkbeacon/core';
import {
  hasPingFields,
  mayPing,
  pingRefusal,
  PING_UNDO_MS,
  PINGS_PER_MINUTE,
  STRATEGIC_PINGS_PER_MINUTE,
  type NotificationDto,
  type NativePushRequest,
  type NotificationsDto,
  type PingRoles,
  type PushSubscriptionRequest,
  type SendAlertInput,
} from '@darkbeacon/shared';
import {
  KEEP_NOTIFICATIONS_MS,
  NOTIFICATIONS_SHOWN,
  pushContent,
  type MapNotification,
} from '../domain/inbox.js';
import { PingLimit } from '../domain/ping-limit.js';
import type { Notification } from '../domain/notification.js';
import type {
  MapNames,
  NativeDeviceRepository,
  NativePushSender,
  NotificationRepository,
  PushSender,
  PushSubscriptionRepository,
} from '../ports/inbox.js';
import type { Notifier } from '../ports/notifier.js';

export interface InboxDeps {
  notifications: NotificationRepository;
  subscriptions: PushSubscriptionRepository;
  /** Web Push; without it browsers get nothing on their devices. */
  push?: PushSender;
  /** The native apps' devices (docs/native.md); without it none can sign up. */
  devices?: NativeDeviceRepository;
  /** APNs; without it (APNS_* not set) the native apps get nothing on their devices. */
  nativePush?: NativePushSender;
  access: MapAccess;
  maps: MapNames;
  /** The name an alert is signed with (the account's main character). */
  authorName(actor: Actor): Promise<string | null>;
  clock: Clock;
  onPushError?: (error: unknown) => void;
  /** Tells everyone on the map an alert went out (the map's stream); without it only the bell knows. */
  announce?: (actor: Actor, alert: NotificationDto) => Promise<void>;
  /** Tells everyone on the map an alert was taken back (the map's stream). */
  announceRetracted?: (actor: Actor, alert: { id: string; mapId: string }) => Promise<void>;
  /** Tells the account's own tabs and devices its bell changed (its `bell:` stream). */
  announceBell?: (actor: Actor, change: { dismissed?: string[]; restored?: string[] }) => Promise<void>;
  /** Who may ping the map (its `settings.pings`); absent or null: every member. */
  pingRoles?: (mapId: string) => Promise<PingRoles | null | undefined>;
  /**
   * Puts the kept notification on the map's stream (`notification.raised`), so channels outside
   * the app (the Discord notifier) read it durably from the event log.
   */
  publish?: (notification: MapNotification) => Promise<void>;
  /** True for an FC of the map (`MapFcs.isFc`); without it nobody is. */
  isFc?: (actor: Actor, mapId: string) => Promise<boolean>;
}

/** What a map notification is raised with; the inbox stamps the rest. */
export type RaisedNotification = Omit<MapNotification, 'id' | 'createdAt'>;

/** How many of a map's newest notifications `raiseOnce` looks through. */
const ONCE_LOOK_BACK = 200;

/**
 * The bell: notifications of a map are kept for it, every account that may view the map sees
 * them (no list of recipients: what an account sees follows its access) unless one is for a single
 * account (`accountId`, still only while it may view the map), and each of their devices that
 * subscribed gets them: browsers through Web Push, the native apps through APNs, with the same
 * content. A notifier like the others, so plugins and the
 * server raise them through the registry.
 */
export class Inbox implements Notifier {
  readonly id = 'inbox';
  private readonly pings = new PingLimit(PINGS_PER_MINUTE);
  private readonly strategicPings = new PingLimit(STRATEGIC_PINGS_PER_MINUTE);

  constructor(private readonly deps: InboxDeps) {}

  /** Raises a notification for everyone on its map (through the notifier registry). */
  async send(notification: Notification): Promise<void> {
    if (!notification.mapId) return;
    await this.raise({
      mapId: notification.mapId,
      kind: 'alert',
      severity: 'info',
      title: notification.title,
      body: notification.body,
      url: notification.url ?? null,
      author: null,
    });
  }

  /** Keeps a map notification and pushes it to the devices of the accounts that may view the map. */
  async raise(raised: RaisedNotification): Promise<MapNotification> {
    const notification: MapNotification = { ...raised, id: newId(), createdAt: this.deps.clock.now() };
    await this.deps.notifications.insert(notification);
    await this.deps.publish?.(notification);
    await this.pushOut(notification).catch((error: unknown) => this.deps.onPushError?.(error));
    return notification;
  }

  /**
   * Raises it unless the map's recent notifications (the newest `ONCE_LOOK_BACK`, for everyone)
   * hold one `same` says is it already: a site scanned again, renamed or moved stays one notice.
   * Null when it was raised before.
   */
  async raiseOnce(
    raised: RaisedNotification,
    same: (earlier: MapNotification) => boolean,
  ): Promise<MapNotification | null> {
    const recent = await this.deps.notifications.listForMaps([raised.mapId], ONCE_LOOK_BACK, '');
    if (recent.some((n) => n.kind === raised.kind && same(n))) return null;
    return this.raise(raised);
  }

  /**
   * An alert to everyone on the map (a ping), from whoever may ping it: every member unless its
   * admins chose managers or admins (`settings.pings`, with a stricter role for strategic pings
   * if they like). One account pings one map at most `PINGS_PER_MINUTE` times a minute, strategic
   * ones `STRATEGIC_PINGS_PER_MINUTE`. Everyone on the map hears it at once on the map's stream
   * (`alert.sent`), the bell and their devices too. An FC of the map leads the pings they send
   * (FC) unless they name another; other pings have an FC only when the sender names one.
   */
  async alert(actor: Actor | null, mapId: string, request: SendAlertInput): Promise<NotificationDto> {
    const role = await requireMapRole(this.deps.access, actor, mapId, 'viewer');
    const level = request.level ?? 'peacetime';
    const roles = await this.deps.pingRoles?.(mapId);
    const fc = (await this.deps.isFc?.(actor!, mapId)) ?? false;
    if (!mayPing(role, roles, 'peacetime', fc)) throw new ForbiddenError(pingRefusal(roles, 'peacetime'));
    if (!mayPing(role, roles, level, fc)) throw new ForbiddenError(pingRefusal(roles, level));
    this.limit(actor!, mapId, level);
    const author = await this.deps.authorName(actor!);
    // An FC of the map leads what they send unless they name another; nobody else gets an FC.
    const given = hasPingFields(request.fields) ? request.fields : {};
    const led = !given.fc && fc && author ? { ...given, fc: author } : given;
    const fields = hasPingFields(led) ? led : null;
    const notification = await this.raise({
      mapId,
      kind: 'alert',
      severity: request.severity ?? 'danger',
      title: request.title,
      body: request.body ?? '',
      url: null,
      author,
      level,
      solarSystemId: request.solarSystemId ?? null,
      fields,
      sentBy: senderKey(actor!),
    });
    const names = await this.deps.maps.namesOf([mapId]);
    const dto = toDto(notification, names, null, false);
    await this.deps.announce?.(actor!, dto);
    return { ...dto, unread: false };
  }

  /**
   * Takes a ping back (the Undo after sending): its sender only, for `PING_UNDO_MS` after it went
   * out. It leaves every bell and map at once; a push already shown on a device stays there.
   */
  async retract(actor: Actor | null, mapId: string, notificationId: string): Promise<void> {
    await requireMapRole(this.deps.access, actor, mapId, 'viewer');
    const alert = await this.deps.notifications.find(notificationId);
    if (!alert || alert.mapId !== mapId || alert.kind !== 'alert') throw new NotFoundError('Ping');
    if (!alert.sentBy || alert.sentBy !== senderKey(actor!))
      throw new ForbiddenError('Only who sent a ping may take it back');
    if (this.deps.clock.now() - alert.createdAt > PING_UNDO_MS)
      throw new ConflictError('Too late to take this ping back');
    await this.deps.notifications.remove(notificationId);
    await this.deps.announceRetracted?.(actor!, { id: notificationId, mapId });
  }

  /** Counts a ping of the actor to the map, or refuses it while they sent too many in a minute. */
  private limit(actor: Actor, mapId: string, level: 'strategic' | 'peacetime'): void {
    const key = `${actor.kind}:${actor.id}:${mapId}`;
    const now = this.deps.clock.now();
    const strategic = level === 'strategic' ? this.strategicPings.wait(key, now) : 0;
    if (strategic > 0)
      throw new RateLimitedError(
        `Too many strategic pings: wait ${strategic} s before the next one`,
        strategic,
      );
    const any = this.pings.wait(key, now);
    if (any > 0) throw new RateLimitedError(`Too many pings: wait ${any} s before the next one`, any);
    this.pings.record(key, now);
    if (level === 'strategic') this.strategicPings.record(key, now);
  }

  /** The notifications of the maps the viewer may see, newest first, with what is new to them. */
  async list(actor: Actor | null): Promise<NotificationsDto> {
    const account = requireAccount(actor);
    const maps = (await this.deps.access.mapsFor(account)).map((m) => m.mapId);
    if (maps.length === 0) return { notifications: [], unread: 0 };
    const [rows, seenAt] = await Promise.all([
      this.deps.notifications.listForMaps(maps, NOTIFICATIONS_SHOWN, account.id),
      this.deps.notifications.seenAt(account.id),
    ]);
    const names = await this.deps.maps.namesOf([...new Set(rows.map((r) => r.mapId))]);
    const notifications = rows.map((n) => toDto(n, names, seenAt, false));
    return { notifications, unread: notifications.filter((n) => n.unread).length };
  }

  /**
   * Takes notifications out of the viewer's bell for good, on every device at once (a ping's
   * Acknowledge, an X, Clear all; a strategic ping goes off their map with it). Only
   * notifications of maps they may see count.
   */
  async dismiss(actor: Actor | null, ids: readonly string[]): Promise<void> {
    const account = requireAccount(actor);
    const visible = await this.visibleIds(account, ids);
    if (visible.length === 0) return;
    await this.deps.notifications.dismiss(account.id, visible, this.deps.clock.now());
    await this.deps.announceBell?.(account, { dismissed: visible });
  }

  /** Puts dismissed notifications back (Clear all's Undo). */
  async restore(actor: Actor | null, ids: readonly string[]): Promise<void> {
    const account = requireAccount(actor);
    await this.deps.notifications.restore(account.id, ids);
    if (ids.length > 0) await this.deps.announceBell?.(account, { restored: [...ids] });
  }

  private async visibleIds(account: Actor, ids: readonly string[]): Promise<string[]> {
    const maps = new Set((await this.deps.access.mapsFor(account)).map((m) => m.mapId));
    const found = await Promise.all(ids.map((id) => this.deps.notifications.find(id)));
    return found.filter((n): n is MapNotification => !!n && maps.has(n.mapId)).map((n) => n.id);
  }

  async markSeen(actor: Actor | null): Promise<void> {
    const account = requireAccount(actor);
    await this.deps.notifications.markSeen(account.id, this.deps.clock.now());
  }

  publicKey(): string | null {
    return this.deps.push?.publicKey ?? null;
  }

  async subscribe(actor: Actor | null, request: PushSubscriptionRequest): Promise<void> {
    const account = requireAccount(actor);
    await this.deps.subscriptions.save(
      {
        accountId: account.id,
        endpoint: request.endpoint,
        p256dh: request.keys.p256dh,
        auth: request.keys.auth,
      },
      this.deps.clock.now(),
    );
  }

  async unsubscribe(actor: Actor | null, endpoint: string): Promise<void> {
    const account = requireAccount(actor);
    await this.deps.subscriptions.remove(account.id, endpoint);
  }

  /** Whether the native apps get notifications on their devices (APNs is configured). */
  nativePushOn(): boolean {
    return !!this.deps.nativePush;
  }

  /** A native app's device token for the signed-in account (kept even while APNs is off). */
  async subscribeDevice(actor: Actor | null, request: NativePushRequest): Promise<void> {
    const account = requireAccount(actor);
    if (!this.deps.devices) throw new ConflictError('This server does not keep native devices');
    await this.deps.devices.save(
      {
        accountId: account.id,
        token: request.token.toLowerCase(),
        platform: request.platform,
        environment: request.environment,
      },
      this.deps.clock.now(),
    );
  }

  async unsubscribeDevice(actor: Actor | null, token: string): Promise<void> {
    const account = requireAccount(actor);
    await this.deps.devices?.remove(account.id, token.toLowerCase());
  }

  prune(): Promise<void> {
    return this.deps.notifications.prune(this.deps.clock.now() - KEEP_NOTIFICATIONS_MS);
  }

  /**
   * Sends a notification to every device of the accounts that may view its map (or of the one
   * account it is for): browsers through Web Push, native apps through APNs, the same content.
   * A subscription or token its push service no longer knows is forgotten.
   */
  private async pushOut(notification: MapNotification): Promise<void> {
    const { push, nativePush, devices: deviceRepository } = this.deps;
    const [subscriptions, devices] = await Promise.all([
      push ? this.deps.subscriptions.all() : [],
      nativePush && deviceRepository ? deviceRepository.all() : [],
    ]);
    if (subscriptions.length === 0 && devices.length === 0) return;
    const map = (await this.deps.maps.namesOf([notification.mapId])).get(notification.mapId);
    const content = pushContent(notification, map ?? { name: 'Darkbeacon', slug: '' });
    const payload = JSON.stringify(content);
    const mayView = new Map<string, Promise<boolean>>();
    const allowed = (accountId: string) => {
      let answer = mayView.get(accountId);
      if (!answer) {
        answer = this.deps.access
          .roleOf({ kind: 'account', id: accountId, instanceRole: 'user' }, notification.mapId)
          .then((role) => hasMapRole(role, 'viewer'))
          .catch(() => false);
        mayView.set(accountId, answer);
      }
      return answer;
    };
    const recipient = notification.accountId ?? null;
    const deliver = async (
      accountId: string,
      send: () => Promise<'sent' | 'gone'>,
      forget: () => Promise<void>,
    ) => {
      if (recipient !== null && accountId !== recipient) return;
      if (!(await allowed(accountId))) return;
      try {
        if ((await send()) === 'gone') await forget();
      } catch (error) {
        this.deps.onPushError?.(error);
      }
    };
    await Promise.all([
      ...subscriptions.map((subscription) =>
        deliver(
          subscription.accountId,
          () => push!.send(subscription, payload),
          () => this.deps.subscriptions.forget(subscription.endpoint),
        ),
      ),
      ...devices.map((device) =>
        deliver(
          device.accountId,
          () => nativePush!.send(device, content),
          () => deviceRepository!.forget(device.token),
        ),
      ),
    ]);
  }
}

function toDto(
  n: MapNotification,
  names: Map<string, { name: string; slug: string }>,
  seenAt: number | null,
  seen: boolean,
): NotificationDto {
  return {
    id: n.id,
    mapId: n.mapId,
    mapName: names.get(n.mapId)?.name ?? 'Map',
    kind: n.kind,
    severity: n.severity,
    title: n.title,
    body: n.body,
    url: n.url ?? (names.has(n.mapId) ? `/m/${names.get(n.mapId)!.slug}` : null),
    author: n.author,
    ...(n.level ? { level: n.level } : {}),
    ...(n.solarSystemId ? { solarSystemId: n.solarSystemId } : {}),
    ...(hasPingFields(n.fields) ? { fields: n.fields } : {}),
    data: n.data ?? null,
    createdAt: n.createdAt,
    unread: !seen && (seenAt === null || n.createdAt > seenAt),
  };
}

/** Who sent an alert, as kept with it: the kind and id of the actor. */
function senderKey(actor: Actor): string {
  return `${actor.kind}:${actor.id}`;
}
