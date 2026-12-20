import { z } from 'zod';
import type { MapRole } from './access.js';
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
 * structures as EVE reads it for its corporation (fuel running low, a timer, unanchoring); `route`
 * a route alert of the viewer's opened (only they get it); `eol` a connection the viewer set to
 * notify when EOL turned end of life or critical mass (only they get it); `site` a site the map's
 * admins asked about (`MapSettings.siteAlerts`) was scanned on the map.
 */
export const NotificationKind = z.enum(['alert', 'structure', 'route', 'eol', 'site']);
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

/** Longest FC name on a ping (EVE character names are at most 37 characters). */
export const PING_FC_MAX = 40;
/** Longest Comms on a ping: a channel name, an https link, or both ("Op 1 https://..."). */
export const PING_COMMS_MAX = 200;
/** Longest Doctrine on a ping. */
export const PING_DOCTRINE_MAX = 120;

/** Every `scheme://` in a text is `https://`, and every https link in it is a URL. */
export function linksAreHttps(text: string): boolean {
  for (const match of text.matchAll(/[a-z][a-z0-9+.-]*:\/\/\S*/gi)) {
    const link = match[0];
    if (!link.startsWith('https://') || !URL.canParse(link)) return false;
  }
  return true;
}

const pingText = (max: number) => z.string().trim().max(max).optional();

/**
 * The optional details of a ping, as an FC's broadcast has them: who leads (FC; not every ping
 * has one: it is filled in for an FC of the map only), where the fleet forms up (a system of the
 * map, by its EVE id), the voice channel (Comms: text, an https link, or both) and the doctrine.
 * A ping with none of them is a plain message; empty ones are dropped. Its level is said by its
 * colour, never as a field.
 *
 * In the app a ping is its title (the level as its colour), its message, and one line of what is
 * set ("J164751 · FC Asha Naskingar · 20:03 EVE"). When the Discord bridge posts pings it uses
 * one embed: the title, the message as its description, `pingFieldRows` as inline fields (FC,
 * Formup with the system's EVE name, Comms, Doctrine), the level as its colour and
 * "Sent by <character> · <eveTime> EVE" as its footer.
 */
export const PingFields = z
  .object({
    /** Who leads the fleet; the sender's main character unless they name another. */
    fc: pingText(PING_FC_MAX),
    /** Where to form up: a system of the map. */
    formup: EveId.optional(),
    comms: pingText(PING_COMMS_MAX).refine((v) => v === undefined || linksAreHttps(v), {
      message: 'Links in Comms must be https:// links',
    }),
    doctrine: pingText(PING_DOCTRINE_MAX),
  })
  .transform((f) => {
    const out: { fc?: string; formup?: number; comms?: string; doctrine?: string } = {};
    if (f.fc) out.fc = f.fc;
    if (f.formup) out.formup = f.formup;
    if (f.comms) out.comms = f.comms;
    if (f.doctrine) out.doctrine = f.doctrine;
    return out;
  });
export type PingFields = z.infer<typeof PingFields>;
export type PingFieldsInput = z.input<typeof PingFields>;

/** True when a ping has at least one detail set. */
export function hasPingFields(fields: PingFields | null | undefined): fields is PingFields {
  return !!fields && Object.values(fields).some((v) => v !== undefined && v !== '');
}

/** A ping's details as label and value, in the order they are shown (and posted). */
export type PingFieldRow =
  | { key: 'fc' | 'comms' | 'doctrine'; label: string; value: string }
  | { key: 'formup'; label: string; value: string; solarSystemId: number };

/**
 * The rows of a ping's details: FC, Formup, Comms, Doctrine, only those set. `systemName` gives
 * the Formup system's EVE name.
 */
export function pingFieldRows(
  fields: PingFields | null | undefined,
  systemName: (solarSystemId: number) => string | null,
): PingFieldRow[] {
  if (!hasPingFields(fields)) return [];
  const rows: PingFieldRow[] = [];
  if (fields.fc) rows.push({ key: 'fc', label: 'FC', value: fields.fc });
  if (fields.formup)
    rows.push({
      key: 'formup',
      label: 'Formup',
      value: systemName(fields.formup) ?? String(fields.formup),
      solarSystemId: fields.formup,
    });
  if (fields.comms) rows.push({ key: 'comms', label: 'Comms', value: fields.comms });
  if (fields.doctrine) rows.push({ key: 'doctrine', label: 'Doctrine', value: fields.doctrine });
  return rows;
}

/** A time in EVE time (UTC): `13:01`, with the date (`2026-12-08 13:01`) when it is not today's. */
export function eveTime(at: number, now: number = at): string {
  const iso = new Date(at).toISOString();
  const day = iso.slice(0, 10);
  const time = iso.slice(11, 16);
  return day === new Date(now).toISOString().slice(0, 10) ? time : `${day} ${time}`;
}

/**
 * `notification.raised`: a notification was kept for a map (the bell), so delivery channels
 * outside the app (the Discord notifier) hear it from the event log, durably. `level` is an
 * alert's level (`strategic` is urgent, `peacetime` not) when the sender gave one.
 */
export const NotificationRaisedDto = z.object({
  id: Id,
  mapId: Id,
  kind: NotificationKind,
  severity: NotificationSeverity,
  title: z.string(),
  body: z.string(),
  url: z.string().nullable(),
  author: z.string().nullable(),
  level: AlertLevel.nullable().optional(),
  solarSystemId: EveId.nullable().optional(),
  /** The one account it is for (a route alert someone set for themselves); null: everyone. */
  accountId: Id.nullable().optional(),
  /** What it is about (a route alert: `{ alertId, destinationSystemId, exitSystemId, jumps, from }`). */
  data: z.record(z.string(), z.unknown()).nullable().optional(),
  /**
   * A ping's details (FC, Formup, Comms, Doctrine) for the Discord embed; null or absent for a
   * plain message and for what the server raised.
   */
  fields: PingFields.nullable().optional(),
  createdAt: Timestamp,
});
export type NotificationRaisedDto = z.infer<typeof NotificationRaisedDto>;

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
  /** A ping's details (FC, Formup, Comms, Doctrine); absent for a plain message. */
  fields: PingFields.optional(),
  /**
   * What it is about, for whatever passes it on; a route alert: `{ alertId, destinationSystemId,
   * exitSystemId, jumps, from }`. Optional: a server from before it leaves it out.
   */
  data: z.record(z.string(), z.unknown()).nullable().optional(),
  createdAt: Timestamp,
  /** Not yet seen by this viewer (newer than the last time they opened the list). */
  unread: z.boolean(),
});
export type NotificationDto = z.infer<typeof NotificationDto>;

/** POST /api/notifications/dismiss and /restore: notifications of my bell, by id. */
export const DismissNotificationsRequest = z.object({ ids: z.array(Id).min(1).max(100) });
export type DismissNotificationsRequest = z.infer<typeof DismissNotificationsRequest>;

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
  /** Its details, all optional (see `PingFields`). */
  fields: PingFields.optional(),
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
 * The presets every map starts with (added the first time its presets are read; once removed,
 * they stay removed). Also offered as examples while a map has none.
 */
export const DEFAULT_ALERT_PRESETS: readonly SaveAlertPresetRequest[] = [
  {
    title: `Hostiles in ${ALERT_PRESET_SYSTEM}`,
    message: 'Dock up or stay aligned until the all clear.',
    level: 'strategic',
    requiresSystem: true,
  },
  {
    title: `Form up in ${ALERT_PRESET_SYSTEM}`,
    message: 'Fleet is forming. X up on comms.',
    level: 'peacetime',
    requiresSystem: true,
  },
  {
    title: 'Rolling the static',
    message: 'Stay out of the hole until it is gone.',
    level: 'peacetime',
    requiresSystem: false,
  },
];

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
  /** Details it fills in (a Formup, Comms, a Doctrine), editable before it goes. */
  fields: PingFields.optional(),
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
  fields: PingFields.optional(),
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
  preset: Pick<AlertPresetDto, 'title' | 'message' | 'level' | 'requiresSystem'> & {
    fields?: PingFields | undefined;
  },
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
    ...(hasPingFields(preset.fields) ? { fields: preset.fields } : {}),
  };
}

/**
 * The lowest role that may ping a map: members (the default), managers or admins; or `fc`, the
 * map's FCs and its admins. A map's FCs (`MapFcDto`) who are at least members may ping whatever
 * is chosen but admins only.
 */
export const PingRole = z.enum(['member', 'manager', 'fc', 'admin']);
export type PingRole = z.infer<typeof PingRole>;

/**
 * Who may ping a map (`MapSettings.pings`, set by its admins): the lowest role that may send a
 * ping and, when stricter, the lowest that may send a strategic one. Presets are kept by the same
 * people who may ping. Absent: every member, at either level.
 */
export const PingRoles = z.object({
  send: PingRole,
  /** Absent: the same as `send`. */
  strategic: PingRole.optional(),
});
export type PingRoles = z.infer<typeof PingRoles>;

const ROLE_RANK: Record<MapRole, number> = { blocked: -1, viewer: 0, member: 1, manager: 2, admin: 3 };
/** How strict each choice is: FCs and admins is stricter than managers, looser than admins only. */
const PING_RANK: Record<PingRole, number> = { member: 1, manager: 2, fc: 2.5, admin: 3 };

/** The lowest role that may send a ping of `level` on a map with these rules. */
export function pingRoleFor(roles: PingRoles | null | undefined, level: AlertLevel = 'peacetime'): PingRole {
  const send = roles?.send ?? 'member';
  const strategic = roles?.strategic;
  if (level !== 'strategic' || !strategic) return send;
  return PING_RANK[strategic] > PING_RANK[send] ? strategic : send;
}

/**
 * True when someone with `role` (an FC of the map when `fc`) may send a ping of `level` on a map
 * with these rules. The one rule for every way to ping (alerts, their presets, rally pings): an FC
 * pings whatever their role, unless the map keeps it for admins only, but only from member up.
 * Being an FC never lifts a viewer (or someone blocked) into pinging.
 */
export function mayPing(
  role: MapRole | null | undefined,
  roles: PingRoles | null | undefined,
  level: AlertLevel = 'peacetime',
  fc = false,
): boolean {
  if (role == null || ROLE_RANK[role] < ROLE_RANK.member) return false;
  const need = pingRoleFor(roles, level);
  if (fc && need !== 'admin') return true;
  return ROLE_RANK[role] >= (need === 'fc' ? ROLE_RANK.admin : ROLE_RANK[need]);
}

const PING_ROLE_WHO: Record<PingRole, string> = {
  member: 'members',
  manager: 'managers and admins',
  fc: 'FCs and admins',
  admin: 'admins',
};

/** Why a ping was refused: who may send it on this map. */
export function pingRefusal(roles: PingRoles | null | undefined, level: AlertLevel = 'peacetime'): string {
  const who = PING_ROLE_WHO[pingRoleFor(roles, level)];
  return level === 'strategic'
    ? `Only ${who} may send strategic pings on this map`
    : `Only ${who} may ping this map`;
}

/** Who an FC of a map is: a character (any account flying it) or an account. */
export const MapFcSubjectKind = z.enum(['character', 'account']);
export type MapFcSubjectKind = z.infer<typeof MapFcSubjectKind>;

/** An FC of a map: may ping it from member up (see `mayPing`), and leads the pings they send (FC). */
export const MapFcDto = z.object({
  mapId: Id,
  subjectKind: MapFcSubjectKind,
  subjectId: z.string(),
  name: z.string(),
  addedAt: Timestamp,
});
export type MapFcDto = z.infer<typeof MapFcDto>;

/** POST /api/maps/:mapId/fcs (admin): a character (EVE id) or an account (id), by name. */
export const AddMapFcRequest = z.object({
  subjectKind: MapFcSubjectKind,
  subjectId: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(64),
});
export type AddMapFcRequest = z.infer<typeof AddMapFcRequest>;

/** True when one of these is an FC: my account, or one of my characters. */
export function isMapFc(
  fcs: readonly Pick<MapFcDto, 'subjectKind' | 'subjectId'>[],
  me: { accountId: string; characterIds: readonly number[] },
): boolean {
  return fcs.some((fc) =>
    fc.subjectKind === 'account'
      ? fc.subjectId === me.accountId
      : me.characterIds.some((id) => String(id) === fc.subjectId),
  );
}

/**
 * How long after it went out its sender may take a ping back (the Undo of the toast, shown for 5
 * seconds, with time for the request to arrive).
 */
export const PING_UNDO_MS = 10_000;

/** Pings one account may send to one map a minute, and strategic ones among them. */
export const PINGS_PER_MINUTE = 5;
export const STRATEGIC_PINGS_PER_MINUTE = 2;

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

/** A browser's Web Push subscription (`PushSubscription.toJSON()`); push services are all https. */
export const PushSubscriptionRequest = z.object({
  endpoint: z.url({ protocol: /^https$/ }).max(1000),
  keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }),
});
export type PushSubscriptionRequest = z.infer<typeof PushSubscriptionRequest>;

export const PushKeyDto = z.object({
  /** The server's VAPID public key (base64url) for `PushManager.subscribe`; null: push is off. */
  publicKey: z.string().nullable(),
  /** Whether the server sends to the native apps (APNs is configured); absent on older servers. */
  native: z.boolean().optional(),
});
export type PushKeyDto = z.infer<typeof PushKeyDto>;

/** Where a native app's notifications go: Apple's push service, the sandbox for development builds. */
export const NativePushEnvironment = z.enum(['sandbox', 'production']);
export type NativePushEnvironment = z.infer<typeof NativePushEnvironment>;

/** A native app's device token (APNs, hex), sent by the app's window after sign-in. */
export const NativePushRequest = z.object({
  token: z.string().regex(/^[0-9a-fA-F]{64,200}$/, 'an APNs device token (hex)'),
  platform: z.enum(['ios', 'macos']),
  environment: NativePushEnvironment,
});
export type NativePushRequest = z.infer<typeof NativePushRequest>;
