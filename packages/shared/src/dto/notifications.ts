import { z } from 'zod';
import { EveId, Id, Timestamp } from './common.js';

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

/**
 * How loud an alert (a ping) is. `strategic`: the most critical, pinned at the top of the bell and
 * shown open on every viewer's map for `STRATEGIC_PIN_MS`; `peacetime`: a notification like any
 * other. When the Discord bridge posts them, strategic is its urgent kind (with mentions) and
 * peacetime its normal one.
 */
export const AlertLevel = z.enum(['strategic', 'peacetime']);
export type AlertLevel = z.infer<typeof AlertLevel>;

/** How long a strategic ping stays pinned and open on the map. */
export const STRATEGIC_PIN_MS = 5 * 60 * 1000;

/** The urgency an alert of a level is pushed with (urgent ones stay on a device until dismissed). */
export const ALERT_LEVEL_SEVERITY: Record<AlertLevel, NotificationSeverity> = {
  strategic: 'danger',
  peacetime: 'info',
};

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
  /** An alert's level; absent for what the server raised and for alerts from before levels. */
  level: AlertLevel.nullable().optional(),
  /** The system an alert is about, when it names one. */
  solarSystemId: EveId.nullable().optional(),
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
  /** Peacetime unless the sender says strategic; anyone who may alert the map may send either. */
  level: AlertLevel.default('peacetime'),
  /** The system it is about (a preset that needs one). */
  solarSystemId: EveId.nullable().optional(),
});
export type SendAlertRequest = z.infer<typeof SendAlertRequest>;
export type SendAlertInput = z.input<typeof SendAlertRequest>;

/** Longest preset title; it becomes the alert's title, with room for a system name. */
export const ALERT_PRESET_TITLE_MAX = 60;
/** Most presets one map keeps. */
export const ALERT_PRESETS_MAX = 20;
/** Where a preset's system name goes, in its title or message. */
export const ALERT_PRESET_SYSTEM = '{system}';

/**
 * A ping preset of a map: an alert its members send in a tap ("Hostiles in {system}"). Shared by
 * everyone on the map; members keep them, as they keep the map's systems and signatures.
 */
export const AlertPresetDto = z.object({
  id: Id,
  mapId: Id,
  title: z.string(),
  /** The alert's details; `{system}` in it or the title is the chosen system's real name. */
  message: z.string(),
  /** The level it is sent at unless the sender changes it. */
  level: AlertLevel,
  /** The sender picks a system (the map's selection first) before it goes. */
  requiresSystem: z.boolean(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
});
export type AlertPresetDto = z.infer<typeof AlertPresetDto>;

/** POST /api/maps/:mapId/alert-presets and PUT .../:presetId (member+). */
export const SaveAlertPresetRequest = z.object({
  title: z.string().trim().min(1).max(ALERT_PRESET_TITLE_MAX),
  message: z.string().trim().max(400).default(''),
  level: AlertLevel.default('peacetime'),
  requiresSystem: z.boolean().default(false),
});
export type SaveAlertPresetRequest = z.infer<typeof SaveAlertPresetRequest>;
export type SaveAlertPresetInput = z.input<typeof SaveAlertPresetRequest>;

/**
 * The alert a preset sends: `{system}` in its title and message becomes the system's real EVE
 * name. A preset that needs a system and names it nowhere gets it after its title ("Form up:
 * J123456"). Without a system `{system}` is dropped and the spaces closed up. Within the alert's
 * limits (title 80, details 500). `level` overrides the preset's own.
 */
export function renderAlertPreset(
  preset: Pick<AlertPresetDto, 'title' | 'message' | 'level' | 'requiresSystem'>,
  system: { solarSystemId: number; name: string } | null,
  level: AlertLevel = preset.level,
): SendAlertRequest {
  const name = system?.name ?? null;
  const fill = (text: string) =>
    text
      .split(ALERT_PRESET_SYSTEM)
      .join(name ?? '')
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/\s+([,.:;!?])/g, '$1')
      .trim();
  const named = `${preset.title}\n${preset.message}`.includes(ALERT_PRESET_SYSTEM);
  let title = fill(preset.title);
  if (name && preset.requiresSystem && !named) title = `${title}: ${name}`;
  return {
    title: title.slice(0, 80),
    body: fill(preset.message).slice(0, 500),
    severity: ALERT_LEVEL_SEVERITY[level],
    level,
    solarSystemId: preset.requiresSystem && system ? system.solarSystemId : null,
  };
}

/** A strategic ping still pinned at `now`: young enough, and sent as strategic. */
export function isPinnedPing(n: Pick<NotificationDto, 'kind' | 'level' | 'createdAt'>, now: number): boolean {
  return n.kind === 'alert' && n.level === 'strategic' && now - n.createdAt < STRATEGIC_PIN_MS;
}

/** The bell's order: pinned strategic pings first (newest first), then everything else, newest first. */
export function orderNotifications<T extends Pick<NotificationDto, 'kind' | 'level' | 'createdAt'>>(
  list: readonly T[],
  now: number,
): T[] {
  return [...list].sort(
    (a, b) => Number(isPinnedPing(b, now)) - Number(isPinnedPing(a, now)) || b.createdAt - a.createdAt,
  );
}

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
