// Runs from DATA_DIR/plugins, where no packages are installed: SDK imports are types only, and
// requests are checked by hand here (the shared zod schemas describe the same shapes).
import type {
  DiscordDestinationInput,
  DiscordDestinationKind,
  DiscordMention,
  DiscordMentionSet,
  DiscordNotifyKind,
  DiscordPingKind,
  DiscordPingMentions,
  QuietHours,
  UpdateDiscordNotifyRequest,
} from '@darkbeacon/plugin-sdk';

export const KINDS: readonly DiscordNotifyKind[] = [
  'connections',
  'eol',
  'danger',
  'kills',
  'pings',
  'wayHome',
  'arrivals',
  'routeWatches',
  'alerts',
  'structures',
  'routes',
  'strategic',
  'peacetime',
  'sites',
];
/** The ping levels: each has its own switch and its own mentions. */
export const PING_KINDS: readonly DiscordPingKind[] = ['strategic', 'peacetime'];
export const isPingKind = (kind: DiscordNotifyKind): kind is DiscordPingKind =>
  (PING_KINDS as readonly DiscordNotifyKind[]).includes(kind);

/**
 * Kinds posted in quiet hours (without mentions). For structures it depends on the note: one
 * under attack is urgent, fuel for under a week is not (`Note.urgent`).
 */
export const URGENT_KINDS: readonly DiscordNotifyKind[] = [
  'eol',
  'danger',
  'kills',
  'pings',
  'alerts',
  'structures',
  'strategic',
];
/**
 * Kinds posted in quiet hours too (without mentions): the urgent ones, and route alerts, which
 * someone set for themselves and is waiting on.
 */
export const QUIET_HOURS_KINDS: readonly DiscordNotifyKind[] = [...URGENT_KINDS, 'routes'];

/** The kinds a notification offers (`DISCORD_DESTINATION_KINDS`), pings first. */
export const DESTINATION_KINDS: readonly DiscordDestinationKind[] = [
  'strategic',
  'peacetime',
  'kills',
  'wayHome',
  'danger',
  'arrivals',
  'structures',
  'sites',
  'connections',
];
/** Most notifications per map (`DISCORD_DESTINATIONS_MAX`). */
export const DESTINATIONS_MAX = 20;

export const NO_MENTIONS: DiscordMentionSet = { here: false, everyone: false, roles: [] };
export const NO_PING_MENTIONS: DiscordPingMentions = { strategic: NO_MENTIONS, peacetime: NO_MENTIONS };

/** Where one notification posts: a channel through the bot, or a webhook kept from before. */
export type DestinationTarget =
  | { kind: 'channel'; guildId: string; channelId: string }
  /** The webhook URL carries a secret: kept sealed, opened only to post. */
  | { kind: 'webhook'; sealed: string };

/** One notification of a map: a channel and what goes there. */
export interface Destination {
  id: string;
  target: DestinationTarget;
  /** "#kills on Hard Knocks", or the webhook's name. */
  label: string;
  /** The account that added the channel; its Discord user is checked again now and then. */
  boundBy: string | null;
  kinds: DiscordNotifyKind[];
  mentions: DiscordPingMentions;
}

/** A map's Discord settings as kept. */
export interface StoredSettings {
  enabled: boolean;
  quietHours: QuietHours;
  destinations: Destination[];
  /**
   * Who each ping level mentioned before notifications: what a new notification's ping levels
   * start with, so mentions chosen then are not lost with the channel that held them.
   */
  mentions?: DiscordPingMentions;
}

/** A map without settings yet: switched on, no notification. */
export const DEFAULT_SETTINGS: StoredSettings = {
  enabled: true,
  quietHours: { enabled: false, start: '23:00', end: '07:00', timeZone: 'UTC' },
  destinations: [],
};

/** Whether a notification takes a kind. */
export const takes = (destination: Destination, kind: DiscordNotifyKind): boolean =>
  destination.kinds.includes(kind);

/** Whether any notification of the map takes a kind. */
export const wants = (settings: StoredSettings, kind: DiscordNotifyKind): boolean =>
  settings.destinations.some((d) => takes(d, kind));

/** What dedupes messages: one channel takes the same news once. */
export const channelKey = (destination: Destination): string =>
  destination.target.kind === 'channel' ? destination.target.channelId : `webhook:${destination.id}`;

export class RequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RequestError';
  }
}

const SNOWFLAKE = /^\d{1,20}$/;
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Fields of the settings from before notifications; a page that still sends them is stale. */
const OUTDATED = ['kinds', 'channels', 'mentions', 'mention', 'target'];

/** Checks a PUT body (the shape of `UpdateDiscordNotifyRequest`); throws RequestError. */
export function parseUpdate(body: unknown): UpdateDiscordNotifyRequest {
  if (!isObject(body)) throw new RequestError('Expected a JSON object');
  if (OUTDATED.some((field) => body[field] !== undefined))
    throw new RequestError('This page is out of date. Reload it.');
  const update: UpdateDiscordNotifyRequest = {};
  if (body.enabled !== undefined) {
    if (typeof body.enabled !== 'boolean') throw new RequestError('enabled must be true or false');
    update.enabled = body.enabled;
  }
  if (body.quietHours !== undefined) update.quietHours = parseQuietHours(body.quietHours);
  if (body.destinations !== undefined) {
    if (!Array.isArray(body.destinations)) throw new RequestError('destinations must be a list');
    if (body.destinations.length > DESTINATIONS_MAX)
      throw new RequestError(`At most ${DESTINATIONS_MAX} notifications per map`);
    update.destinations = body.destinations.map((d, i) => parseDestination(d, i));
  }
  return update;
}

const DESTINATION_ID = /^[\w-]{1,64}$/;

function parseDestination(value: unknown, index: number): DiscordDestinationInput {
  const at = `destinations[${index}]`;
  if (!isObject(value)) throw new RequestError(`${at} must be an object`);
  const { id, guildId, channelId, kinds, mentions } = value;
  if (id !== undefined && (typeof id !== 'string' || !DESTINATION_ID.test(id)))
    throw new RequestError(`${at}.id is not a notification`);
  if (guildId !== undefined && (typeof guildId !== 'string' || !SNOWFLAKE.test(guildId)))
    throw new RequestError('Pick a server');
  if (channelId !== undefined && (typeof channelId !== 'string' || !SNOWFLAKE.test(channelId)))
    throw new RequestError('Pick a channel');
  if ((guildId === undefined) !== (channelId === undefined))
    throw new RequestError('Pick a server and a channel');
  if (id === undefined && channelId === undefined) throw new RequestError('Pick a server and a channel');
  if (!Array.isArray(kinds) || kinds.some((k) => !DESTINATION_KINDS.includes(k as DiscordDestinationKind)))
    throw new RequestError(`${at}.kinds lists what goes there`);
  return {
    ...(id !== undefined ? { id } : {}),
    ...(guildId !== undefined ? { guildId, channelId: channelId as string } : {}),
    kinds: [...new Set(kinds as DiscordDestinationKind[])],
    ...(mentions !== undefined ? { mentions: parseMentions(mentions) } : {}),
  };
}

function parseMentions(value: unknown): DiscordPingMentions {
  if (!isObject(value)) throw new RequestError('mentions must be an object');
  return {
    strategic: parseMentionSet(value.strategic ?? NO_MENTIONS, 'strategic'),
    peacetime: parseMentionSet(value.peacetime ?? NO_MENTIONS, 'peacetime'),
  };
}

/** Most roles one level may mention (`DISCORD_MENTION_ROLES_MAX`). */
const MENTION_ROLES_MAX = 10;

function parseMentionSet(value: unknown, level: string): DiscordMentionSet {
  if (!isObject(value)) throw new RequestError(`mentions.${level} must be an object`);
  const { here = false, everyone = false, roles = [] } = value;
  if (typeof here !== 'boolean') throw new RequestError(`mentions.${level}.here must be true or false`);
  if (typeof everyone !== 'boolean')
    throw new RequestError(`mentions.${level}.everyone must be true or false`);
  if (!Array.isArray(roles) || roles.some((r) => typeof r !== 'string' || !SNOWFLAKE.test(r)))
    throw new RequestError(`mentions.${level}.roles must be Discord roles`);
  const unique = [...new Set(roles as string[])];
  if (unique.length > MENTION_ROLES_MAX)
    throw new RequestError(`At most ${MENTION_ROLES_MAX} roles per ping level`);
  return { here, everyone, roles: unique };
}

/** The one mention of settings from before levels: its pings and alerts are the strategic set. */
export function legacyMentions(mention: DiscordMention | undefined): DiscordPingMentions {
  const pings = mention?.kinds.some((k) => k === 'pings' || k === 'alerts') ?? false;
  const strategic: DiscordMentionSet =
    !pings || !mention || mention.kind === 'none'
      ? NO_MENTIONS
      : mention.kind === 'here'
        ? { here: true, everyone: false, roles: [] }
        : { here: false, everyone: false, roles: mention.roleId ? [mention.roleId] : [] };
  return { strategic, peacetime: NO_MENTIONS };
}

/** Nothing chosen: the level mentions nobody. */
export const mentionsNobody = (set: DiscordMentionSet | null | undefined): boolean =>
  !set || (!set.here && !set.everyone && set.roles.length === 0);

/** Several sets as one (a message carrying pings of both levels mentions both). */
export function unionMentions(sets: ReadonlyArray<DiscordMentionSet>): DiscordMentionSet {
  return {
    here: sets.some((s) => s.here),
    everyone: sets.some((s) => s.everyone),
    roles: [...new Set(sets.flatMap((s) => s.roles))],
  };
}

function parseQuietHours(value: unknown): QuietHours {
  if (!isObject(value)) throw new RequestError('quietHours must be an object');
  const { enabled, start, end, timeZone } = value;
  if (typeof enabled !== 'boolean') throw new RequestError('quietHours.enabled must be true or false');
  if (typeof start !== 'string' || !CLOCK.test(start))
    throw new RequestError('quietHours.start must be HH:MM');
  if (typeof end !== 'string' || !CLOCK.test(end)) throw new RequestError('quietHours.end must be HH:MM');
  if (typeof timeZone !== 'string' || !validTimeZone(timeZone)) {
    throw new RequestError('quietHours.timeZone must be a time zone such as UTC or Europe/Warsaw');
  }
  return { enabled, start, end, timeZone };
}

export function validTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** Minutes after midnight of `at` in the time zone. */
function minutesIn(at: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(at));
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  return hour * 60 + minute;
}

const toMinutes = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3));

/** True inside quiet hours; a window may run over midnight (23:00 to 07:00). */
export function inQuietHours(quiet: QuietHours, at: number): boolean {
  if (!quiet.enabled) return false;
  const now = minutesIn(at, quiet.timeZone);
  const start = toMinutes(quiet.start);
  const end = toMinutes(quiet.end);
  if (start === end) return false;
  return start < end ? now >= start && now < end : now >= start || now < end;
}

/** A channel's label when it was not remembered (Discord is asked for it when the map moves). */
export const UNKNOWN_CHANNEL = 'Discord channel';

/** Settings saved before notifications had channels of their own. */
export interface LegacySettings {
  enabled?: boolean;
  kinds?: Partial<Record<DiscordNotifyKind, boolean>>;
  mentions?: Partial<DiscordPingMentions>;
  mention?: DiscordMention;
  quietHours?: Partial<QuietHours>;
  channels?: Partial<Record<DiscordNotifyKind, string>>;
}

/** The one channel a map posted to before, as the store opened it; null once disconnected. */
export interface LegacyTarget {
  target: DestinationTarget | null;
  label: string | null;
  boundBy: string | null;
  /** The server of the channels kinds had of their own, when the connected one was dropped. */
  guildId?: string | null;
}

/**
 * Settings as kept, over the defaults. Settings saved before notifications become notifications:
 * the connected channel with the kinds that were on, and one more per channel that some kinds had
 * of their own, each with the mentions of the ping levels it holds. `enabled` stays as it was.
 * Before pings had levels, the rally pings switch (else the alerts one) was both ping switches
 * and the one mention the strategic set when it was on for pings or alerts.
 */
export function readSettings(
  stored: (Partial<StoredSettings> & LegacySettings) | null,
  legacy: LegacyTarget | null,
  labelOf: (channelId: string) => string | null,
): StoredSettings {
  if (!stored) return DEFAULT_SETTINGS;
  const base = {
    enabled: stored.enabled ?? DEFAULT_SETTINGS.enabled,
    quietHours: { ...DEFAULT_SETTINGS.quietHours, ...stored.quietHours },
  };
  if (Array.isArray(stored.destinations))
    return {
      ...base,
      destinations: stored.destinations.map(normalizeDestination),
      ...(stored.mentions ? { mentions: pingMentions(stored.mentions) } : {}),
    };
  const levels = pingMentions(stored.mentions ?? legacyMentions(stored.mention));
  return {
    ...base,
    destinations: legacy ? legacyDestinations(stored, legacy, labelOf) : [],
    // Kept for the ping notifications still to be added.
    ...(mentionsNobody(levels.strategic) && mentionsNobody(levels.peacetime) ? {} : { mentions: levels }),
  };
}

const pingMentions = (m: Partial<DiscordPingMentions>): DiscordPingMentions => ({
  strategic: { ...NO_MENTIONS, ...m.strategic },
  peacetime: { ...NO_MENTIONS, ...m.peacetime },
});

function normalizeDestination(d: Destination): Destination {
  return {
    id: d.id,
    target: d.target,
    label: d.label,
    boundBy: d.boundBy ?? null,
    // Kinds a channel no longer takes (route alerts go by direct message) are dropped.
    kinds: [...new Set(d.kinds ?? [])].filter((k) => DESTINATION_KINDS.includes(k as DiscordDestinationKind)),
    mentions: {
      strategic: { ...NO_MENTIONS, ...d.mentions?.strategic },
      peacetime: { ...NO_MENTIONS, ...d.mentions?.peacetime },
    },
  };
}

function legacyDestinations(
  stored: LegacySettings,
  legacy: LegacyTarget,
  labelOf: (channelId: string) => string | null,
): Destination[] {
  const saved = stored.kinds ?? {};
  const old = saved.pings ?? saved.alerts;
  // Pings were on by default; the rest off until chosen.
  const on = (kind: DiscordNotifyKind): boolean =>
    saved[kind] ?? ((kind === 'strategic' || kind === 'peacetime') && (old ?? true));
  const levels = stored.mentions ?? legacyMentions(stored.mention);
  const mentionsOf = (kinds: readonly DiscordNotifyKind[]): DiscordPingMentions => ({
    strategic: kinds.includes('strategic') ? { ...NO_MENTIONS, ...levels.strategic } : NO_MENTIONS,
    peacetime: kinds.includes('peacetime') ? { ...NO_MENTIONS, ...levels.peacetime } : NO_MENTIONS,
  });
  const main = legacy.target;
  // A channel of its own is on the connected server; with none connected any more, on the server
  // those channels were picked on.
  const guildId = main ? (main.kind === 'channel' ? main.guildId : null) : (legacy.guildId ?? null);
  const own = (kind: DiscordNotifyKind): string | null => {
    const channelId = guildId ? stored.channels?.[kind] : undefined;
    return channelId && (main?.kind !== 'channel' || channelId !== main.channelId) ? channelId : null;
  };
  const kinds = DESTINATION_KINDS.filter(on);
  const mainKinds = kinds.filter((k) => own(k) === null);
  // Kinds without a channel of their own went to the connected one: none, no notification.
  const destinations: Destination[] = main
    ? [
        {
          id: 'legacy',
          target: main,
          label: legacy.label ?? (main.kind === 'webhook' ? 'Webhook' : UNKNOWN_CHANNEL),
          boundBy: main.kind === 'channel' ? legacy.boundBy : null,
          kinds: mainKinds,
          mentions: mentionsOf(mainKinds),
        },
      ]
    : [];
  if (!guildId) return destinations;
  const byChannel = new Map<string, DiscordNotifyKind[]>();
  for (const kind of kinds) {
    const channelId = own(kind);
    if (channelId) byChannel.set(channelId, [...(byChannel.get(channelId) ?? []), kind]);
  }
  for (const [channelId, list] of byChannel)
    destinations.push({
      id: `legacy-${channelId}`,
      target: { kind: 'channel', guildId, channelId },
      label: labelOf(channelId) ?? UNKNOWN_CHANNEL,
      boundBy: legacy.boundBy,
      kinds: list,
      mentions: mentionsOf(list),
    });
  return destinations;
}

/** Whether a note goes out in quiet hours (without mentions): an urgent kind, and urgent itself. */
export function isUrgent(note: { kind: DiscordNotifyKind; urgent?: boolean }): boolean {
  return URGENT_KINDS.includes(note.kind) && note.urgent !== false;
}
