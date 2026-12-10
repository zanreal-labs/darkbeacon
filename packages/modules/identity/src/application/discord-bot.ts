import { requireInstanceRole, ValidationError, type Actor, type Clock } from '@darkbeacon/core';
import type { DiscordBotDto, DiscordChannelDto, DiscordGuildDto, DiscordRoleDto } from '@darkbeacon/shared';
import {
  canManageChannel,
  canViewChannel,
  channelPermissions,
  DISCORD_MANAGE_GUILD,
  DISCORD_MENTION_EVERYONE,
  guildPermissions,
  has,
  type PermissionMember,
} from '../domain/discord-permissions.js';
import { ExternalAuthError } from '../domain/errors.js';
import type {
  DiscordBotApi,
  DiscordBotStore,
  DiscordBotUser,
  DiscordChannel,
  DiscordGuild,
  DiscordGuildDetails,
  DiscordMessage,
  DiscordUserProfile,
} from '../ports/discord-bot.js';

export interface DiscordBotDeps {
  api: DiscordBotApi;
  store: DiscordBotStore;
  clock: Clock;
  /** The Discord application (OAuth client id); the bot's own user id when not configured. */
  applicationId?: string | null;
  /** Where Discord sends someone back after adding the bot to a server (`/api/discord/installed`). */
  installRedirectUri?: string | null;
}

/** View Channel, Send Messages and Embed Links: what posting needs. */
export const DISCORD_POST_PERMISSIONS = (1n << 10n) | (1n << 11n) | (1n << 14n);
/** Mention Everyone, asked for only where a map mentions @here or roles. */
export const DISCORD_MENTION_PERMISSION = 1n << 17n;

/**
 * A public bot sits in servers of people who never met: someone binds a server only where their
 * own Discord user may configure it. Checked through the bot (`GET /guilds/{id}/members/{user}`
 * and the server's roles and the channel's overwrites), never trusted from the browser.
 */
export type DiscordBindCheck =
  | { ok: true; guildName: string; channelLabel: string }
  | {
      ok: false;
      reason: 'no-bot' | 'bot-not-in-guild' | 'not-member' | 'unknown-channel' | 'forbidden';
      message: string;
    };

/** A server the person may point notifications at: all of it (Manage Server) or some channels. */
export interface BindableGuild extends DiscordGuild {
  manage: 'server' | 'channels';
}

/**
 * Servers looked through for someone's pickers. With more, only the servers named (the one just
 * added, the one already bound) are checked, so one person's picker never costs hundreds of calls.
 */
export const DISCORD_SCAN_LIMIT = 100;
/** Discord lookups run this many at a time. */
const LOOKUP_CONCURRENCY = 4;

/**
 * What the bot needs on a server: View Channel (1 << 10), Send Messages (1 << 11), Embed Links
 * (1 << 14) and Mention Everyone (1 << 17, for @here and roles that are not mentionable).
 * https://docs.discord.com/developers/topics/permissions
 */
export const DISCORD_BOT_PERMISSIONS = (1n << 10n) | (1n << 11n) | (1n << 14n) | (1n << 17n);

/** Lists change rarely and Discord rate-limits them; a minute is fresh enough for pickers. */
const LIST_TTL_MS = 60_000;
/** Cached answers kept at most (servers, channels, members). */
const MAX_CACHED = 5_000;

/**
 * The instance's optional Discord bot: with it, admins pick Discord servers, roles and channels
 * from lists instead of pasting ids, and notifications can post to a channel without a webhook.
 */
export class DiscordBotService {
  private readonly lists = new Map<string, { value: unknown; at: number }>();
  /** The direct-message channel with each Discord user the bot wrote to. */
  private readonly dms = new Map<string, string>();

  constructor(private readonly deps: DiscordBotDeps) {}

  /** Forgets the cached Discord lists (the stored bot may have changed under it, e.g. a restore). */
  forgetCachedLists(): void {
    this.lists.clear();
  }

  async status(actor: Actor | null): Promise<DiscordBotDto> {
    requireInstanceRole(actor, 'admin');
    return toDto(await this.deps.store.load());
  }

  /** Checks the token with Discord, then keeps it (encrypted) and forgets cached lists. */
  async connect(actor: Actor | null, token: string): Promise<DiscordBotDto> {
    requireInstanceRole(actor, 'admin');
    let user: DiscordBotUser;
    try {
      user = await this.deps.api.me(token.trim());
    } catch (error) {
      if (error instanceof ExternalAuthError) {
        throw new ValidationError('Discord did not accept this token. Copy it again from the Bot page.');
      }
      throw error;
    }
    const bot = { token: token.trim(), user, error: null };
    await this.deps.store.save(bot);
    this.lists.clear();
    return toDto(bot);
  }

  async disconnect(actor: Actor | null): Promise<void> {
    requireInstanceRole(actor, 'admin');
    await this.deps.store.clear();
    this.lists.clear();
  }

  async configured(): Promise<boolean> {
    return (await this.deps.store.load()) !== null;
  }

  guilds(): Promise<DiscordGuildDto[]> {
    return this.cached('guilds', (token) => this.deps.api.guilds(token));
  }

  /** Whether the bot is (still) on a server, from the cached list, asking Discord when it is not there. */
  async guildPresent(guildId: string): Promise<boolean> {
    if ((await this.guilds()).some((g) => g.id === guildId)) return true;
    return (await this.guildDetails(guildId, true)) !== null;
  }

  /**
   * The servers someone may bind (their Discord user has Manage Server, or Manage Channels on a
   * channel), with the bot on them. `include` names servers to look at even past the scan limit.
   */
  async bindableGuilds(discordUserId: string, include: readonly string[] = []): Promise<BindableGuild[]> {
    const candidates = await this.candidates(include);
    const found = await mapLimited(candidates, async (guild) => {
      const manage = await this.manageIn(guild.id, discordUserId).catch(() => null);
      return manage ? { ...guild, manage } : null;
    });
    return found.filter((g): g is BindableGuild => g !== null).sort((a, b) => a.name.localeCompare(b.name));
  }

  /** The channels of a server someone may bind; none when they may not configure the server. */
  async bindableChannels(guildId: string, discordUserId: string): Promise<DiscordChannelDto[]> {
    const access = await this.access(guildId, discordUserId, false);
    if (!access) return [];
    const channels = await this.rawChannels(guildId, false);
    return sortChannels(
      channels.filter((c) => canManageChannel(access.guild, access.member, c.overwrites ?? [])),
    );
  }

  /** Servers someone is a member of (pickers of roles for access rules). */
  async memberGuilds(discordUserId: string, include: readonly string[] = []): Promise<DiscordGuildDto[]> {
    const candidates = await this.candidates(include);
    const found = await mapLimited(candidates, async (guild) =>
      (await this.memberOf(guild.id, discordUserId, false).catch(() => null)) ? guild : null,
    );
    return found.filter((g): g is DiscordGuild => g !== null).sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Channels of a server someone can see there. */
  async visibleChannels(guildId: string, discordUserId: string): Promise<DiscordChannelDto[]> {
    const access = await this.access(guildId, discordUserId, false);
    if (!access) return [];
    const channels = await this.rawChannels(guildId, false);
    return sortChannels(
      channels.filter((c) => canViewChannel(access.guild, access.member, c.overwrites ?? [])),
    );
  }

  /** Whether someone is on a server (so its roles may be listed to them). */
  async isMember(guildId: string, discordUserId: string): Promise<boolean> {
    return (await this.memberOf(guildId, discordUserId, false).catch(() => null)) !== null;
  }

  /**
   * Whether this Discord user may point Darkbeacon at the channel, asked of Discord now (`fresh`)
   * or from the last minute's answers.
   */
  async checkBind(
    guildId: string,
    channelId: string,
    discordUserId: string,
    fresh = true,
  ): Promise<DiscordBindCheck> {
    if (!(await this.configured()))
      return { ok: false, reason: 'no-bot', message: 'No Discord bot is connected on this instance' };
    const guild = await this.guildDetails(guildId, fresh);
    if (!guild)
      return {
        ok: false,
        reason: 'bot-not-in-guild',
        message: 'Darkbeacon is not on that server. Add it to the server first.',
      };
    const member = await this.memberOf(guildId, discordUserId, fresh);
    if (!member)
      return {
        ok: false,
        reason: 'not-member',
        message: `Your Discord account is not a member of ${guild.name}`,
      };
    const channel = (await this.rawChannels(guildId, fresh)).find((c) => c.id === channelId);
    if (!channel)
      return { ok: false, reason: 'unknown-channel', message: `That channel is not on ${guild.name}` };
    if (!canManageChannel(guild, member, channel.overwrites ?? []))
      return {
        ok: false,
        reason: 'forbidden',
        message: `You need Manage Server on ${guild.name}, or Manage Channels on #${channel.name}`,
      };
    return { ok: true, guildName: guild.name, channelLabel: `#${channel.name} on ${guild.name}` };
  }

  /**
   * Discord's page for adding the bot to a server, coming back to `/api/discord/installed` with
   * the server chosen (`state` carries where to go next). Null without a bot.
   */
  async installUrl(input: { state: string; mentions: boolean }): Promise<string | null> {
    const bot = await this.deps.store.load();
    if (!bot) return null;
    const permissions = input.mentions
      ? DISCORD_POST_PERMISSIONS | DISCORD_MENTION_PERMISSION
      : DISCORD_POST_PERMISSIONS;
    const params = new URLSearchParams({
      client_id: this.deps.applicationId || bot.user.id,
      scope: 'bot applications.commands',
      permissions: permissions.toString(),
    });
    if (this.deps.installRedirectUri) {
      params.set('redirect_uri', this.deps.installRedirectUri);
      params.set('response_type', 'code');
      params.set('state', input.state);
    }
    return `https://discord.com/oauth2/authorize?${params}`;
  }

  /**
   * The server's roles for pings to mention, only to someone who may bind the channel (the
   * check `checkBind` asks, from the last minute's answers): another server's roles stay unseen.
   */
  async bindableRoles(
    guildId: string,
    channelId: string,
    discordUserId: string,
  ): Promise<
    | { ok: true; roles: Array<DiscordRoleDto & { mentionable: boolean }> }
    | Exclude<DiscordBindCheck, { ok: true }>
  > {
    const check = await this.checkBind(guildId, channelId, discordUserId, false);
    if (!check.ok) return check;
    const roles = await this.cached(`roles:${guildId}`, (token) => this.deps.api.roles(token, guildId));
    return {
      ok: true,
      roles: [...roles]
        .filter((r) => r.id !== guildId && !r.managed) // @everyone shares the guild's id; bots' roles
        .sort((a, b) => b.position - a.position)
        .map(({ id, name, color, managed, mentionable }) => ({
          id,
          name,
          color,
          managed,
          mentionable: mentionable === true,
        })),
    };
  }

  /**
   * Whether the bot has Mention Everyone in the channel (for @here, @everyone and roles nobody
   * may mention): its own member, the server's roles and the channel's overwrites. Null when the
   * bot is not on the server or Discord does not answer.
   */
  async canMentionEveryone(guildId: string, channelId: string): Promise<boolean | null> {
    const bot = await this.deps.store.load();
    if (!bot) return null;
    try {
      const guild = await this.guildDetails(guildId, false);
      const member = guild ? await this.memberOf(guildId, bot.user.id, false) : null;
      const channel = (await this.rawChannels(guildId, false)).find((c) => c.id === channelId);
      if (!guild || !member || !channel) return null;
      return has(channelPermissions(guild, member, channel.overwrites ?? []), DISCORD_MENTION_EVERYONE);
    } catch {
      return null;
    }
  }

  async roles(guildId: string): Promise<DiscordRoleDto[]> {
    const roles = await this.cached(`roles:${guildId}`, (token) => this.deps.api.roles(token, guildId));
    return [...roles]
      .filter((r) => r.id !== guildId) // @everyone shares the guild's id
      .sort((a, b) => b.position - a.position)
      .map(({ id, name, color, managed }) => ({ id, name, color, managed }));
  }

  async channels(guildId: string): Promise<DiscordChannelDto[]> {
    return sortChannels(await this.rawChannels(guildId, false));
  }

  /** Posts a message as the bot, its id; throws with Discord's reason when it cannot. */
  async send(channelId: string, message: DiscordMessage, guildId?: string): Promise<string> {
    const token = await this.token();
    return this.deps.api.send(token, channelId, message, guildId);
  }

  /** Edits a message the bot posted; false when it is gone. Throws with Discord's reason. */
  async edit(
    channelId: string,
    messageId: string,
    message: DiscordMessage,
    guildId?: string,
  ): Promise<boolean> {
    const token = await this.token();
    return this.deps.api.edit(token, channelId, messageId, message, guildId);
  }

  /** A Discord user as the bot sees it; null without a bot or when Discord knows no such user. */
  async user(userId: string): Promise<DiscordUserProfile | null> {
    const bot = await this.deps.store.load();
    if (!bot) return null;
    return this.deps.api.user(bot.token, userId);
  }

  /**
   * Sends a direct message from the bot to a Discord user; throws with Discord's reason when it
   * cannot (the user takes no direct messages from server members, or shares no server with it).
   */
  async sendDirect(userId: string, message: DiscordMessage): Promise<void> {
    const token = await this.token();
    let channelId = this.dms.get(userId);
    if (!channelId) {
      channelId = await this.deps.api.openDm(token, userId);
      this.dms.set(userId, channelId);
    }
    await this.deps.api.send(token, channelId, message);
  }

  private rawChannels(guildId: string, fresh: boolean): Promise<DiscordChannel[]> {
    return this.cached(`channels:${guildId}`, (token) => this.deps.api.channels(token, guildId), fresh);
  }

  private guildDetails(guildId: string, fresh: boolean): Promise<DiscordGuildDetails | null> {
    return this.cached(`guild:${guildId}`, (token) => this.deps.api.guild(token, guildId), fresh, null);
  }

  private memberOf(guildId: string, userId: string, fresh: boolean): Promise<PermissionMember | null> {
    return this.cached(
      `member:${guildId}:${userId}`,
      (token) => this.deps.api.member(token, guildId, userId),
      fresh,
      null,
    );
  }

  private async access(guildId: string, userId: string, fresh: boolean) {
    const guild = await this.guildDetails(guildId, fresh).catch(() => null);
    if (!guild) return null;
    const member = await this.memberOf(guildId, userId, fresh).catch(() => null);
    return member ? { guild, member } : null;
  }

  /** How much of a server someone may configure: all of it, some channels, or nothing. */
  private async manageIn(guildId: string, userId: string): Promise<BindableGuild['manage'] | null> {
    const access = await this.access(guildId, userId, false);
    if (!access) return null;
    if (has(guildPermissions(access.guild, access.member), DISCORD_MANAGE_GUILD)) return 'server';
    const channels = await this.rawChannels(guildId, false);
    return channels.some((c) => canManageChannel(access.guild, access.member, c.overwrites ?? []))
      ? 'channels'
      : null;
  }

  /** The bot's servers to look through for one person, within the scan limit. */
  private async candidates(include: readonly string[]): Promise<DiscordGuild[]> {
    let guilds = await this.guilds();
    if (include.some((id) => !guilds.some((g) => g.id === id))) {
      // Just added (the list is a minute old at most): read it again once.
      this.lists.delete('guilds');
      guilds = await this.guilds();
    }
    return guilds.length <= DISCORD_SCAN_LIMIT ? guilds : guilds.filter((g) => include.includes(g.id));
  }

  private async token(): Promise<string> {
    const bot = await this.deps.store.load();
    if (!bot) throw new ValidationError('No Discord bot is connected on this instance');
    return bot.token;
  }

  /** Keeps an answer a minute; members of many servers make many keys, so old ones are dropped. */
  private remember(key: string, value: unknown): void {
    const now = this.deps.clock.now();
    if (this.lists.size >= MAX_CACHED) {
      for (const [k, hit] of this.lists) if (now - hit.at >= LIST_TTL_MS) this.lists.delete(k);
      if (this.lists.size >= MAX_CACHED) this.lists.clear();
    }
    this.lists.set(key, { value, at: now });
  }

  private async cached<T>(
    key: string,
    load: (token: string) => Promise<T>,
    fresh = false,
    empty: T = [] as T,
  ): Promise<T> {
    const hit = this.lists.get(key);
    if (!fresh && hit && this.deps.clock.now() - hit.at < LIST_TTL_MS) return hit.value as T;
    const bot = await this.deps.store.load();
    if (!bot) return empty;
    try {
      const value = await load(bot.token);
      this.remember(key, value);
      if (bot.error) await this.deps.store.save({ ...bot, error: null });
      return value;
    } catch (error) {
      if (error instanceof ExternalAuthError) {
        await this.deps.store.save({ ...bot, error: error.message });
        throw new ValidationError(`Discord refused the bot: ${error.message}`);
      }
      throw error;
    }
  }
}

function sortChannels(channels: readonly DiscordChannel[]): DiscordChannelDto[] {
  return [...channels]
    .sort((a, b) => (a.category ?? '').localeCompare(b.category ?? '') || a.position - b.position)
    .map(({ id, name, kind, category }) => ({ id, name, kind, category }));
}

/** Runs `work` over the items a few at a time (Discord rate-limits bursts). */
async function mapLimited<T, R>(items: readonly T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(LOOKUP_CONCURRENCY, items.length) }, worker));
  return results;
}

function toDto(bot: { user: DiscordBotUser; error: string | null } | null): DiscordBotDto {
  if (!bot) return { configured: false, name: null, avatarUrl: null, inviteUrl: null, error: null };
  const invite = new URLSearchParams({
    client_id: bot.user.id,
    scope: 'bot',
    permissions: DISCORD_BOT_PERMISSIONS.toString(),
  });
  return {
    configured: true,
    name: bot.user.name,
    avatarUrl: bot.user.avatarUrl,
    inviteUrl: `https://discord.com/oauth2/authorize?${invite}`,
    error: bot.error,
  };
}
