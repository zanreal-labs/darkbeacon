import { z } from 'zod';
import { Timestamp } from './common.js';

/*
 * Discord notifications of a map. Served by the bundled `discord-notify` plugin under
 * /api/plugins/discord-notify/maps/:mapId (map admins), shown in the map's Notifications tab.
 */

/** What a map can post to Discord, in the words the settings use. */
export const DiscordNotifyKind = z.enum([
  /** A new connection, called out louder when it opens an exit to known space. */
  'connections',
  /**
   * A connection marked end of life or critical mass. Never posted to a channel: whoever set the
   * connection to notify when EOL gets it as a direct message (`notification.raised`, kind `eol`).
   * Kept so settings saved before still read; ignored there.
   */
  'eol',
  /** A connection marked dangerous or bubbled, a system marked hostile. */
  'danger',
  /** Kills in a system on the map (from zKillboard). */
  'kills',
  /**
   * Rally pings from before pings replaced them. Kept so settings saved before still read: its
   * saved value became `strategic` and `peacetime`, and rallies still made through the API are
   * posted as peacetime pings.
   */
  'pings',
  /**
   * The way home from each hub (jumps, the exit used, whether the route keeps to one security
   * band), once the chain has been quiet for 10 minutes after it changed.
   */
  'wayHome',
  /** Tracked characters entering the chain from outside it. */
  'arrivals',
  /**
   * Kept so settings saved before still read; route alerts (way-home watches) are posted as
   * `routes` now, through the bell.
   */
  'routeWatches',
  /** Kept so settings saved before still read; alerts are posted as `strategic` or `peacetime`. */
  'alerts',
  /** The map's structures as EVE reads them: fuel running low, timers, unanchoring. */
  'structures',
  /**
   * Route alerts: a route a member asked to be told about opened (from Home or from the chain),
   * for that member alone, who is mentioned. Posted in quiet hours too, without the mention.
   */
  'routes',
  /** Strategic pings: urgent, posted in quiet hours too (without mentions). */
  'strategic',
  /** Peacetime pings, and alerts without a level: they wait out quiet hours. */
  'peacetime',
  /** A site the map's admins asked about (Site alerts) scanned on the map. */
  'sites',
]);
export type DiscordNotifyKind = z.infer<typeof DiscordNotifyKind>;

/** Kinds posted in quiet hours too (without mentions); the others wait them out. */
export const DISCORD_URGENT_KINDS = [
  'eol',
  'danger',
  'kills',
  'pings',
  'alerts',
  'structures',
  'strategic',
] as const satisfies readonly DiscordNotifyKind[];

/** The ping levels, each with its own switch and its own mentions. */
export const DISCORD_PING_KINDS = ['strategic', 'peacetime'] as const satisfies readonly DiscordNotifyKind[];
export type DiscordPingKind = (typeof DISCORD_PING_KINDS)[number];

const Snowflake = z.string().regex(/^\d{1,20}$/, 'must be a Discord id');

export const DiscordWebhookUrl = z
  .string()
  .trim()
  .regex(
    /^https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/api\/webhooks\/\d{1,20}\/[\w-]{20,200}$/,
    'paste the webhook URL from the channel settings (Integrations, Webhooks)',
  );

/**
 * Where messages went before notifications: a channel webhook, or a channel the instance bot can
 * post in. Kept for the SDK's types; the settings no longer take it.
 */
export const DiscordNotifyTargetInput = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('webhook'), url: DiscordWebhookUrl }),
  z.object({ kind: z.literal('channel'), guildId: Snowflake, channelId: Snowflake }),
]);
export type DiscordNotifyTargetInput = z.infer<typeof DiscordNotifyTargetInput>;

/** The target as shown back: webhook URLs carry a secret, so only a description comes back. */
export const DiscordNotifyTargetDto = z.object({
  kind: z.enum(['webhook', 'channel']),
  /** "#alerts on Hard Knocks", or the webhook's name. */
  label: z.string(),
  guildId: z.string().nullable(),
  channelId: z.string().nullable(),
});
export type DiscordNotifyTargetDto = z.infer<typeof DiscordNotifyTargetDto>;

const Clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:MM');

export const QuietHours = z.object({
  enabled: z.boolean(),
  /** Local time in `timeZone`, e.g. 23:00. */
  start: Clock,
  end: Clock,
  /** IANA time zone, e.g. Europe/Warsaw or UTC (EVE time). */
  timeZone: z.string().min(1).max(64),
});
export type QuietHours = z.infer<typeof QuietHours>;

/**
 * The one mention of settings saved before mentions per level: read once into `mentions` (its
 * pings and alerts became the strategic set), never written again.
 */
export const DiscordMention = z.object({
  kind: z.enum(['none', 'here', 'role']),
  /** With `role`: the role to mention (picked from the bot's list). */
  roleId: Snowflake.nullable(),
  /** Which urgent kinds mention; the others post quietly. */
  kinds: z.array(z.enum(DISCORD_URGENT_KINDS)),
});
export type DiscordMention = z.infer<typeof DiscordMention>;

/** Most roles one ping level may mention. */
export const DISCORD_MENTION_ROLES_MAX = 10;

/**
 * Who a ping of one level mentions: @here, @everyone, roles of the connected server, or a mix
 * ("@here + @FC + @Logi"); nothing chosen mentions nobody. The message's `allowed_mentions` names
 * exactly these, so nothing in a ping's own text ever pings. @here and @everyone need the bot's
 * Mention Everyone permission in the channel (a webhook has it).
 */
export const DiscordMentionSet = z.object({
  here: z.boolean(),
  everyone: z.boolean(),
  roles: z.array(Snowflake).max(DISCORD_MENTION_ROLES_MAX),
});
export type DiscordMentionSet = z.infer<typeof DiscordMentionSet>;

/** Mentions per ping level; peacetime mentions nobody unless chosen. */
export const DiscordPingMentions = z.object({
  strategic: DiscordMentionSet,
  peacetime: DiscordMentionSet,
});
export type DiscordPingMentions = z.infer<typeof DiscordPingMentions>;

/**
 * The kinds a notification offers, in the order its steps show them: the pings first. Kinds
 * outside it are only read from settings saved before.
 */
export const DISCORD_DESTINATION_KINDS = [
  'strategic',
  'peacetime',
  'kills',
  'wayHome',
  'danger',
  'arrivals',
  'structures',
  'sites',
  'connections',
] as const satisfies readonly DiscordNotifyKind[];
export type DiscordDestinationKind = (typeof DISCORD_DESTINATION_KINDS)[number];

/** Most notifications (channels) one map posts to. */
export const DISCORD_DESTINATIONS_MAX = 20;

const DestinationId = z.string().regex(/^[\w-]{1,64}$/, 'is not a notification');

/**
 * One notification of a map: a channel and what goes there. A ping level it holds mentions its
 * own mix. A channel webhook connected before notifications had channels of their own stays as
 * one (`kind: 'webhook'`); new ones are channels through the bot.
 */
export const DiscordDestinationDto = z.object({
  id: DestinationId,
  kind: z.enum(['webhook', 'channel']),
  /** "#alerts on Hard Knocks", or the webhook's name. */
  label: z.string(),
  guildId: Snowflake.nullable(),
  channelId: Snowflake.nullable(),
  kinds: z.array(DiscordNotifyKind),
  mentions: DiscordPingMentions,
  /**
   * Per ping level, whether the bot may mention @here and @everyone in this channel (its Mention
   * Everyone permission there); null when not known (a webhook, a host before SDK 1.4).
   */
  mentionEveryone: z
    .object({ strategic: z.boolean().nullable(), peacetime: z.boolean().nullable() })
    .nullable(),
  /**
   * Why nothing goes to this channel for now: the bot was removed from the server, or whoever
   * added it may no longer configure the channel. Checked again every few minutes.
   */
  blocked: z.string().nullable(),
});
export type DiscordDestinationDto = z.infer<typeof DiscordDestinationDto>;

/**
 * A notification as saved: `id` keeps one that exists (its channel left out keeps its channel),
 * none adds one. A new channel, or a changed one, must be one the caller's own Discord user may
 * configure, on the server named (checked with Discord).
 */
export const DiscordDestinationInput = z.object({
  id: DestinationId.optional(),
  guildId: Snowflake.optional(),
  channelId: Snowflake.optional(),
  kinds: z.array(z.enum(DISCORD_DESTINATION_KINDS)).max(DISCORD_DESTINATION_KINDS.length),
  mentions: DiscordPingMentions.optional(),
});
export type DiscordDestinationInput = z.infer<typeof DiscordDestinationInput>;

/** What a map's Discord settings hold besides its notifications. */
export const DiscordNotifySettings = z.object({
  /** One switch for all of the map's notifications. */
  enabled: z.boolean(),
  quietHours: QuietHours,
});
export type DiscordNotifySettings = z.infer<typeof DiscordNotifySettings>;

export const DiscordNotifyStateDto = DiscordNotifySettings.extend({
  destinations: z.array(DiscordDestinationDto),
  /** Who a new notification's ping levels mention at first (what the map chose before). */
  defaultMentions: DiscordPingMentions,
  /** A bot is connected on this instance, so a server and channel can be picked. */
  bot: z.boolean(),
  /**
   * Discord's page that adds the bot to a server and comes back here with that server picked.
   * Null without a bot.
   */
  installUrl: z.string().nullable().optional(),
  status: z.object({
    lastSentAt: Timestamp.nullable(),
    lastError: z.string().nullable(),
    lastErrorAt: Timestamp.nullable(),
    /** Messages waiting for their batch or a retry. */
    pending: z.number().int().nonnegative(),
  }),
});
export type DiscordNotifyStateDto = z.infer<typeof DiscordNotifyStateDto>;

/**
 * PUT: a partial update. `destinations` is the whole list: a notification left out is removed
 * (and what waits to go to it is dropped), two on the same channel are refused.
 */
export const UpdateDiscordNotifyRequest = z.object({
  enabled: z.boolean().optional(),
  quietHours: QuietHours.optional(),
  destinations: z.array(DiscordDestinationInput).max(DISCORD_DESTINATIONS_MAX).optional(),
});
export type UpdateDiscordNotifyRequest = z.infer<typeof UpdateDiscordNotifyRequest>;

/** A role of the connected server that pings may mention. */
export const DiscordMentionRoleDto = z.object({
  id: Snowflake,
  name: z.string(),
  /** #rrggbb, or null for roles without a colour. */
  color: z.string().nullable(),
  /**
   * Anyone may mention it. One that is not needs the bot's Mention Everyone permission, or
   * Discord shows the name without pinging anyone.
   */
  mentionable: z.boolean(),
});
export type DiscordMentionRoleDto = z.infer<typeof DiscordMentionRoleDto>;

/**
 * GET .../maps/:mapId/roles?guild=&channel=: a server's roles for a notification's mentions, only
 * to someone whose own Discord user may configure that channel (the check adding it asks).
 * `linked` false: the caller has no Discord account connected.
 */
export const DiscordNotifyRolesDto = z.object({
  linked: z.boolean(),
  roles: z.array(DiscordMentionRoleDto),
});
export type DiscordNotifyRolesDto = z.infer<typeof DiscordNotifyRolesDto>;

/** A server the caller may connect this map to: all of it (Manage Server) or some channels. */
export const DiscordBindableGuildDto = z.object({
  id: Snowflake,
  name: z.string(),
  iconUrl: z.string().nullable(),
  manage: z.enum(['server', 'channels']),
});
export type DiscordBindableGuildDto = z.infer<typeof DiscordBindableGuildDto>;

/** GET .../maps/:mapId/guilds: `linked` false means the caller has no Discord account connected. */
export const DiscordNotifyGuildsDto = z.object({
  linked: z.boolean(),
  guilds: z.array(DiscordBindableGuildDto),
});
export type DiscordNotifyGuildsDto = z.infer<typeof DiscordNotifyGuildsDto>;

export const DiscordNotifyTestDto = z.object({
  ok: z.boolean(),
  error: z.string().nullable(),
});
export type DiscordNotifyTestDto = z.infer<typeof DiscordNotifyTestDto>;

/**
 * GET /api/plugins/discord-notify/maps/:mapId/route-watches (members): whether the caller's route
 * alerts of this map reach them on Discord. They go as a direct message from the bot, never to a
 * channel: `dm` says how that stands (`unlinked`: no Discord account linked; `closed`: Discord
 * refused the last one, they take no direct messages from the bot; `unavailable`: no bot).
 */
export const DiscordRouteWatchesDto = z.object({
  posting: z.boolean(),
  dm: z.enum(['ok', 'unlinked', 'closed', 'unavailable']).optional(),
  /** The map's pings are posted to Discord: members without Discord linked are asked to link it. */
  pings: z.boolean().optional(),
});
export type DiscordRouteWatchesDto = z.infer<typeof DiscordRouteWatchesDto>;
