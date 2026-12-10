import type {
  PermissionGuild,
  PermissionMember,
  PermissionOverwrite,
} from '../domain/discord-permissions.js';

/** The bot user behind a token. */
export interface DiscordBotUser {
  id: string;
  name: string;
  avatarUrl: string | null;
}

export interface DiscordGuild {
  id: string;
  name: string;
  iconUrl: string | null;
}

export interface DiscordRole {
  id: string;
  name: string;
  color: string | null;
  managed: boolean;
  position: number;
  /** Anyone may mention it (without Mention Everyone). */
  mentionable?: boolean;
}

export interface DiscordChannel {
  id: string;
  name: string;
  kind: 'text' | 'announcement';
  category: string | null;
  position: number;
  /** The channel's permission overwrites (who may see and manage it). */
  overwrites?: PermissionOverwrite[];
}

/** A server as the bot reads it (`GET /guilds/{id}`): its owner and roles, for permissions. */
export interface DiscordGuildDetails extends PermissionGuild {
  name: string;
  iconUrl: string | null;
}

/** A message as Discord's Create Message takes it (content, embeds, allowed_mentions). */
export type DiscordMessage = Record<string, unknown>;

/**
 * Discord's REST API with a bot token (`Authorization: Bot <token>`). Adapters throw
 * `ExternalAuthError` when Discord rejects the token and wait out 429s up to a few seconds.
 */
export interface DiscordBotApi {
  me(token: string): Promise<DiscordBotUser>;
  /** Every server the bot is in (paged through). */
  guilds(token: string): Promise<DiscordGuild[]>;
  roles(token: string, guildId: string): Promise<DiscordRole[]>;
  channels(token: string, guildId: string): Promise<DiscordChannel[]>;
  /** `GET /guilds/{id}`; null when the bot is not (or no longer) on that server. */
  guild(token: string, guildId: string): Promise<DiscordGuildDetails | null>;
  /** `GET /guilds/{id}/members/{user}`; null when that user is not a member. */
  member(token: string, guildId: string, userId: string): Promise<PermissionMember | null>;
  /**
   * POST /channels/{id}/messages (errors carry Discord's message). With the guild, messages are
   * paced per server as well as per channel.
   */
  send(token: string, channelId: string, message: DiscordMessage, guildId?: string): Promise<string>;
  /**
   * `PATCH /channels/{id}/messages/{message}`, paced as `send`; false when Discord no longer has
   * the message (or the channel).
   */
  edit(
    token: string,
    channelId: string,
    messageId: string,
    message: DiscordMessage,
    guildId?: string,
  ): Promise<boolean>;
  /** `POST /users/@me/channels`: the bot's direct-message channel with a Discord user. */
  openDm(token: string, userId: string): Promise<string>;
  /** `GET /users/{id}`: a Discord user's name, handle and avatar; null when Discord knows none. */
  user(token: string, userId: string): Promise<DiscordUserProfile | null>;
}

/** A Discord user as the bot reads it. */
export interface DiscordUserProfile {
  id: string;
  username: string;
  globalName: string | null;
  avatarUrl: string | null;
}

/** The instance's bot. The adapter keeps the token encrypted at rest. */
export interface DiscordBotStore {
  load(): Promise<{ token: string; user: DiscordBotUser; error: string | null } | null>;
  save(bot: { token: string; user: DiscordBotUser; error: string | null }): Promise<void>;
  clear(): Promise<void>;
}
