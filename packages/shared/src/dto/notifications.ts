import { z } from 'zod';
import { Id, Timestamp } from './common.js';

export const WebhookDto = z.object({
  id: Id,
  mapId: Id,
  url: z.url(),
  /** Event types delivered; supports `system.*` style prefixes. */
  events: z.array(z.string().min(1)).min(1),
  enabled: z.boolean(),
  createdAt: Timestamp,
  /** Deliveries that failed for good in a row; ten turn the webhook off. Optional: added later. */
  consecutiveFailures: z.number().int().optional(),
  /** Why the server turned it off, until someone turns it on again. */
  disabledReason: z.string().nullable().optional(),
});
export type WebhookDto = z.infer<typeof WebhookDto>;

export const CreateWebhookRequest = WebhookDto.pick({ url: true, events: true });
export type CreateWebhookRequest = z.infer<typeof CreateWebhookRequest>;

/** The signing secret is shown once, on creation. */
export const CreatedWebhookDto = WebhookDto.extend({ secret: z.string() });
export type CreatedWebhookDto = z.infer<typeof CreatedWebhookDto>;

export const UpdateWebhookRequest = WebhookDto.pick({ url: true, events: true, enabled: true }).partial();
export type UpdateWebhookRequest = z.infer<typeof UpdateWebhookRequest>;

export const WebhookDeliveryDto = z.object({
  id: Id,
  webhookId: Id,
  eventId: Id,
  eventType: z.string(),
  attempt: z.number().int(),
  status: z.enum(['pending', 'delivered', 'failed']),
  responseCode: z.number().int().nullable(),
  error: z.string().nullable(),
  createdAt: Timestamp,
});
export type WebhookDeliveryDto = z.infer<typeof WebhookDeliveryDto>;

/** How urgent a notification is: `danger` needs someone now (an attack, no fuel), `warning` soon. */
export const NotificationSeverity = z.enum(['info', 'warning', 'danger']);
export type NotificationSeverity = z.infer<typeof NotificationSeverity>;

/**
 * What raised a notification: `alert` someone sent it to the map; `structure` one of the map's
 * structures as EVE reads it for its corporation (fuel running low, a timer, unanchoring).
 */
export const NotificationKind = z.enum(['alert', 'structure']);
export type NotificationKind = z.infer<typeof NotificationKind>;

/** One notification of a map, as its members see it in the bell and on their devices. */
export const NotificationDto = z.object({
  id: Id,
  mapId: Id,
  /** The map's name, for a list across maps. */
  mapName: z.string(),
  kind: NotificationKind,
  severity: NotificationSeverity,
  title: z.string(),
  body: z.string(),
  /** Where it leads in the app (a path), when anywhere. */
  url: z.string().nullable(),
  /** Who sent an alert (a character's name); null for what the server raised. */
  author: z.string().nullable(),
  createdAt: Timestamp,
  /** Not yet seen by this viewer (newer than the last time they opened the list). */
  unread: z.boolean(),
});
export type NotificationDto = z.infer<typeof NotificationDto>;

export const NotificationsDto = z.object({
  notifications: z.array(NotificationDto),
  unread: z.number().int(),
});
export type NotificationsDto = z.infer<typeof NotificationsDto>;

/** POST /api/maps/:mapId/notifications (member+): an alert to everyone on the map. */
export const SendAlertRequest = z.object({
  title: z.string().trim().min(1).max(80),
  body: z.string().trim().max(500).default(''),
  severity: NotificationSeverity.default('danger'),
});
export type SendAlertRequest = z.infer<typeof SendAlertRequest>;

/** A browser's Web Push subscription (`PushSubscription.toJSON()`). */
export const PushSubscriptionRequest = z.object({
  endpoint: z.url().max(1000),
  keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }),
});
export type PushSubscriptionRequest = z.infer<typeof PushSubscriptionRequest>;

export const PushKeyDto = z.object({
  /** The server's VAPID public key (base64url) for `PushManager.subscribe`; null: push is off. */
  publicKey: z.string().nullable(),
});
export type PushKeyDto = z.infer<typeof PushKeyDto>;
