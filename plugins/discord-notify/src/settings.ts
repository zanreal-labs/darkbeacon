// Runs from DATA_DIR/plugins, where no packages are installed: SDK imports are types only, and
// requests are checked by hand here (the shared zod schemas describe the same shapes).
import type {
  DiscordMention,
  DiscordMentionSet,
  DiscordNotifyKind,
  DiscordNotifySettings,
  DiscordNotifyTargetInput,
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

export const NO_MENTIONS: DiscordMentionSet = { here: false, everyone: false, roles: [] };

/** What a newly connected channel starts with: the pings, and nothing else until chosen. */
export const DEFAULT_SETTINGS: DiscordNotifySettings = {
  enabled: true,
  kinds: {
    strategic: true,
    peacetime: true,
    connections: false,
    eol: false,
    danger: false,
    kills: false,
    structures: false,
    wayHome: false,
    routes: false,
    arrivals: false,
    // Settings saved before pings (rally pings, alerts) and route alerts through the bell; unused.
    pings: false,
    alerts: false,
    routeWatches: false,
  },
  mentions: { strategic: NO_MENTIONS, peacetime: NO_MENTIONS },
  quietHours: { enabled: false, start: '23:00', end: '07:00', timeZone: 'UTC' },
  channels: {},
};

export class RequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RequestError';
  }
}

const SNOWFLAKE = /^\d{1,20}$/;
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
const WEBHOOK =
  /^https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/api\/webhooks\/\d{1,20}\/[\w-]{20,200}$/;

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Checks a PUT body (the shape of `UpdateDiscordNotifyRequest`); throws RequestError. */
export function parseUpdate(body: unknown): UpdateDiscordNotifyRequest {
  if (!isObject(body)) throw new RequestError('Expected a JSON object');
  const update: UpdateDiscordNotifyRequest = {};
  if (body.enabled !== undefined) {
    if (typeof body.enabled !== 'boolean') throw new RequestError('enabled must be true or false');
    update.enabled = body.enabled;
  }
  if (body.kinds !== undefined) {
    if (!isObject(body.kinds)) throw new RequestError('kinds must be an object');
    // Kinds left out keep what they were (a page from before a kind was added).
    const kinds = {} as Record<DiscordNotifyKind, boolean>;
    for (const [kind, on] of Object.entries(body.kinds)) {
      if (!KINDS.includes(kind as DiscordNotifyKind)) throw new RequestError(`kinds.${kind} is not a kind`);
      if (typeof on !== 'boolean') throw new RequestError(`kinds.${kind} must be true or false`);
      kinds[kind as DiscordNotifyKind] = on;
    }
    update.kinds = kinds;
  }
  if (body.channels !== undefined) {
    if (!isObject(body.channels)) throw new RequestError('channels must be an object');
    const channels: Partial<Record<DiscordNotifyKind, string | null>> = {};
    for (const [kind, channelId] of Object.entries(body.channels)) {
      if (!KINDS.includes(kind as DiscordNotifyKind))
        throw new RequestError(`channels.${kind} is not a kind`);
      if (channelId !== null && (typeof channelId !== 'string' || !SNOWFLAKE.test(channelId)))
        throw new RequestError(`channels.${kind} must be a Discord channel`);
      channels[kind as DiscordNotifyKind] = channelId;
    }
    update.channels = channels;
  }
  if (body.mentions !== undefined) update.mentions = parseMentions(body.mentions);
  // A page from before mentions per level: its one mention becomes the strategic set.
  else if (body.mention !== undefined) update.mentions = legacyMentions(parseMention(body.mention));
  if (body.quietHours !== undefined) update.quietHours = parseQuietHours(body.quietHours);
  if (body.target !== undefined) update.target = body.target === null ? null : parseTarget(body.target);
  return update;
}

function parseMention(value: unknown): DiscordMention {
  if (!isObject(value)) throw new RequestError('mention must be an object');
  const kind = value.kind;
  if (kind !== 'none' && kind !== 'here' && kind !== 'role')
    throw new RequestError('mention.kind is invalid');
  const roleId = value.roleId ?? null;
  if (roleId !== null && (typeof roleId !== 'string' || !SNOWFLAKE.test(roleId))) {
    throw new RequestError('mention.roleId must be a Discord role');
  }
  if (kind === 'role' && roleId === null) throw new RequestError('Pick the role to mention');
  if (
    !Array.isArray(value.kinds) ||
    value.kinds.some((k) => !URGENT_KINDS.includes(k as DiscordNotifyKind))
  ) {
    throw new RequestError('mention.kinds lists what may mention');
  }
  return { kind, roleId, kinds: [...new Set(value.kinds)] as DiscordMention['kinds'] };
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

function parseTarget(value: unknown): DiscordNotifyTargetInput {
  if (!isObject(value)) throw new RequestError('target must be an object');
  if (value.kind === 'webhook') {
    const url = typeof value.url === 'string' ? value.url.trim() : '';
    if (!WEBHOOK.test(url)) {
      throw new RequestError('Paste the webhook URL from the channel settings (Integrations, Webhooks)');
    }
    return { kind: 'webhook', url };
  }
  if (value.kind === 'channel') {
    const { guildId, channelId } = value;
    if (typeof guildId !== 'string' || !SNOWFLAKE.test(guildId)) throw new RequestError('Pick a server');
    if (typeof channelId !== 'string' || !SNOWFLAKE.test(channelId)) throw new RequestError('Pick a channel');
    return { kind: 'channel', guildId, channelId };
  }
  throw new RequestError('target.kind must be webhook or channel');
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

/**
 * Stored settings over the defaults. Settings saved before pings had levels read as they meant:
 * the rally pings switch (else the alerts one) is both ping switches, the one mention is the
 * strategic set when it was on for pings or alerts, and kinds added since start off.
 */
export function withDefaults(stored: Partial<DiscordNotifySettings> | null): DiscordNotifySettings {
  if (!stored) return DEFAULT_SETTINGS;
  const saved: Partial<Record<DiscordNotifyKind, boolean>> = { ...stored.kinds };
  const legacy = saved.pings ?? saved.alerts;
  const kinds = { ...DEFAULT_SETTINGS.kinds, ...saved };
  if (saved.strategic === undefined && legacy !== undefined) kinds.strategic = legacy;
  if (saved.peacetime === undefined && legacy !== undefined) kinds.peacetime = legacy;
  const { mention, ...rest } = stored;
  const mentions = stored.mentions ?? legacyMentions(mention);
  return {
    ...DEFAULT_SETTINGS,
    ...rest,
    kinds,
    mentions: {
      strategic: { ...NO_MENTIONS, ...mentions.strategic },
      peacetime: { ...NO_MENTIONS, ...mentions.peacetime },
    },
    quietHours: { ...DEFAULT_SETTINGS.quietHours, ...stored.quietHours },
    channels: { ...stored.channels },
  };
}

/** Whether a note goes out in quiet hours (without mentions): an urgent kind, and urgent itself. */
export function isUrgent(note: { kind: DiscordNotifyKind; urgent?: boolean }): boolean {
  return URGENT_KINDS.includes(note.kind) && note.urgent !== false;
}
