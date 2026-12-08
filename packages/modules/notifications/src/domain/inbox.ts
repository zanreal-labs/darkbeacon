import type { AlertLevel, NotificationKind, NotificationSeverity, PingFields } from '@darkbeacon/shared';

/** A notification kept for a map: its members see it in the bell and get it on their devices. */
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
  createdAt: number;
}

/** One browser's Web Push subscription, for one account. */
export interface PushSubscription {
  accountId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** Notifications in the bell at most, newest first. */
export const NOTIFICATIONS_SHOWN = 50;
/** How long notifications are kept. */
export const KEEP_NOTIFICATIONS_MS = 30 * 24 * 60 * 60_000;

/** What a device shows for a notification (the service worker reads this JSON). */
export function pushPayload(n: MapNotification, map: { name: string; slug: string }): string {
  return JSON.stringify({
    title: n.title,
    body: n.body ? `${n.body}\n${map.name}` : map.name,
    url: n.url ?? `/m/${map.slug}`,
    tag: n.id,
    severity: n.severity,
  });
}
