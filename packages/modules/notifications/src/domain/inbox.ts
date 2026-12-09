import type { AlertLevel, NotificationKind, NotificationSeverity, PingFields } from '@darkbeacon/shared';

/**
 * A notification kept for a map: its members see it in the bell and get it on their devices, or
 * only the one account it is for (a route alert someone set for themselves).
 */
export interface MapNotification {
  id: string;
  mapId: string;
  kind: NotificationKind;
  severity: NotificationSeverity;
  title: string;
  body: string;
  /** Where it leads (a path); null: the map's page. */
  url: string | null;
  /** Who sent an alert; null for what the server raised. */
  author: string | null;
  /** An alert's level (a ping); absent for what the server raised. */
  level?: AlertLevel | null;
  /** The system an alert is about. */
  solarSystemId?: number | null;
  /** A ping's details (FC, Formup, Comms, Doctrine); null or absent for a plain message. */
  fields?: PingFields | null;
  /** The one account it is for; null or absent: everyone who may view the map. */
  accountId?: string | null;
  /** What it is about, for whatever passes it on (a route alert: the exit and the jumps). */
  data?: Record<string, unknown> | null;
  /** Who sent an alert (`kind:id` of the actor), so they alone may take it back; null otherwise. */
  sentBy?: string | null;
  createdAt: number;
}

/** One browser's Web Push subscription, for one account. */
export interface PushSubscription {
  accountId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

/**
 * One native app's device (docs/native.md): its APNs token, for one account. A token belongs to
 * the account that signed in on the device last.
 */
export interface NativeDevice {
  accountId: string;
  /** The APNs device token, hex in lower case. */
  token: string;
  platform: 'ios' | 'macos';
  /** Apple's sandbox for development builds, production for the stores. */
  environment: 'sandbox' | 'production';
}

/** Notifications in the bell at most, newest first. */
export const NOTIFICATIONS_SHOWN = 50;
/** How long notifications are kept. */
export const KEEP_NOTIFICATIONS_MS = 30 * 24 * 60 * 60_000;

/** What a device shows for a notification, the same in a browser (Web Push) and the native apps. */
export interface PushContent {
  title: string;
  body: string;
  /** The page a tap opens (a path). */
  url: string;
  /** The notification's id: a newer one with the same tag replaces it on the device. */
  tag: string;
  severity: MapNotification['severity'];
}

export function pushContent(n: MapNotification, map: { name: string; slug: string }): PushContent {
  return {
    title: n.title,
    body: n.body ? `${n.body}\n${map.name}` : map.name,
    url: n.url ?? `/m/${map.slug}`,
    tag: n.id,
    severity: n.severity,
  };
}

/** What a device shows for a notification (the service worker reads this JSON). */
export function pushPayload(n: MapNotification, map: { name: string; slug: string }): string {
  return JSON.stringify(pushContent(n, map));
}
