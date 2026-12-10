import {
  ExternalAuthError,
  type DiscordBotApi,
  type DiscordBotUser,
  type DiscordChannel,
  type DiscordGuild,
  type DiscordGuildDetails,
  type DiscordMessage,
  type DiscordRole,
  type DiscordUserProfile,
  type PermissionMember,
  type PermissionOverwrite,
} from '@darkbeacon/identity';
import { DiscordPacer } from './discord-pacer.js';
import type { FetchLike } from './oauth-http.js';

const API = 'https://discord.com/api/v10';
/** Waits out a 429 this long at most; longer waits fail the call (the caller retries later). */
const MAX_WAIT_MS = 5_000;

/** Channel types Darkbeacon posts to: GUILD_TEXT (0) and GUILD_ANNOUNCEMENT (5). */
const POSTABLE: Record<number, DiscordChannel['kind']> = { 0: 'text', 5: 'announcement' };
const CATEGORY = 4;
/** `GET /users/@me/guilds` pages at most this many; a public bot has more. */
const GUILD_PAGE = 200;
const MAX_GUILD_PAGES = 50;
/** A message waits for its turn in process this long at most; longer, the caller retries later. */
const MAX_PACE_WAIT_MS = 1_000;

/** Raised when a server or channel answers 403/404 for a lookup that may legitimately miss. */
class Missing extends Error {}

/**
 * Discord's REST API with a bot token. 401/403 on the bot itself mean the token is bad; a 429 is
 * waited out once (`retry_after`, seconds) when it is short.
 * https://docs.discord.com/developers/topics/rate-limits
 */
export class DiscordBotHttp implements DiscordBotApi {
  constructor(
    private readonly fetchFn: FetchLike = fetch,
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
    private readonly pacer: DiscordPacer = new DiscordPacer(),
    private readonly now: () => number = () => Date.now(),
  ) {}

  async me(token: string): Promise<DiscordBotUser> {
    const user = (await this.json(token, '/users/@me')) as {
      id: string;
      username: string;
      global_name?: string | null;
      avatar?: string | null;
    };
    return {
      id: user.id,
      name: user.global_name ?? user.username,
      avatarUrl: user.avatar ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png` : null,
    };
  }

  async guilds(token: string): Promise<DiscordGuild[]> {
    const all: DiscordGuild[] = [];
    let after: string | null = null;
    for (let page = 0; page < MAX_GUILD_PAGES; page++) {
      const query = new URLSearchParams({ limit: String(GUILD_PAGE), ...(after ? { after } : {}) });
      const guilds = (await this.json(token, `/users/@me/guilds?${query}`)) as Array<{
        id: string;
        name: string;
        icon: string | null;
      }>;
      all.push(...guilds.map((g) => ({ id: g.id, name: g.name, iconUrl: iconUrl(g.id, g.icon) })));
      if (guilds.length < GUILD_PAGE) break;
      after = guilds[guilds.length - 1]!.id;
    }
    return all;
  }

  async guild(token: string, guildId: string): Promise<DiscordGuildDetails | null> {
    const guild = (await this.lookup(token, `/guilds/${encodeURIComponent(guildId)}`)) as {
      id: string;
      name: string;
      icon: string | null;
      owner_id: string;
      roles?: Array<{ id: string; permissions: string }>;
    } | null;
    if (!guild) return null;
    return {
      id: guild.id,
      name: guild.name,
      iconUrl: iconUrl(guild.id, guild.icon),
      ownerId: guild.owner_id,
      roles: (guild.roles ?? []).map((r) => ({ id: r.id, permissions: String(r.permissions) })),
    };
  }

  async member(token: string, guildId: string, userId: string): Promise<PermissionMember | null> {
    const member = (await this.lookup(
      token,
      `/guilds/${encodeURIComponent(guildId)}/members/${encodeURIComponent(userId)}`,
    )) as { roles?: string[] } | null;
    return member ? { userId, roleIds: member.roles ?? [] } : null;
  }

  async roles(token: string, guildId: string): Promise<DiscordRole[]> {
    const roles = (await this.json(token, `/guilds/${encodeURIComponent(guildId)}/roles`)) as Array<{
      id: string;
      name: string;
      color: number;
      managed: boolean;
      position: number;
      mentionable?: boolean;
    }>;
    return roles.map((r) => ({
      id: r.id,
      name: r.name,
      color: r.color ? `#${r.color.toString(16).padStart(6, '0')}` : null,
      managed: r.managed,
      position: r.position,
      mentionable: r.mentionable === true,
    }));
  }

  async channels(token: string, guildId: string): Promise<DiscordChannel[]> {
    const channels = (await this.json(token, `/guilds/${encodeURIComponent(guildId)}/channels`)) as Array<{
      id: string;
      name: string;
      type: number;
      position: number;
      parent_id?: string | null;
      permission_overwrites?: Array<{ id: string; type: number | string; allow: string; deny: string }>;
    }>;
    const categories = new Map(channels.filter((c) => c.type === CATEGORY).map((c) => [c.id, c.name]));
    return channels.flatMap((c) => {
      const kind = POSTABLE[c.type];
      if (!kind) return [];
      return [
        {
          id: c.id,
          name: c.name,
          kind,
          category: c.parent_id ? (categories.get(c.parent_id) ?? null) : null,
          position: c.position,
          ...(c.permission_overwrites ? { overwrites: c.permission_overwrites.map(overwrite) } : {}),
        },
      ];
    });
  }

  /** Posts a message, paced per channel, per server and overall (`pace`); its id. */
  async send(token: string, channelId: string, message: DiscordMessage, guildId?: string): Promise<string> {
    await this.pace(channelId, guildId);
    const response = await this.request(token, `/channels/${encodeURIComponent(channelId)}/messages`, {
      method: 'POST',
      body: JSON.stringify(message),
    });
    this.spent(channelId, response);
    const posted = (await response.json().catch(() => ({}))) as { id?: unknown };
    return typeof posted.id === 'string' ? posted.id : '';
  }

  /** Edits a message the bot posted, paced as `send`; false when Discord no longer has it. */
  async edit(
    token: string,
    channelId: string,
    messageId: string,
    message: DiscordMessage,
    guildId?: string,
  ): Promise<boolean> {
    await this.pace(channelId, guildId);
    let response: Response;
    try {
      response = await this.request(
        token,
        `/channels/${encodeURIComponent(channelId)}/messages/${encodeURIComponent(messageId)}`,
        { method: 'PATCH', body: JSON.stringify(message) },
        false,
        true,
      );
    } catch (error) {
      if (error instanceof Missing) return false;
      throw error;
    }
    this.spent(channelId, response);
    await response.body?.cancel().catch(() => undefined);
    return true;
  }

  /**
   * Waits for the channel's, the server's and the global pace: a short wait is waited out, a
   * longer one fails with "try again in N s" so the caller postpones instead of holding others up.
   */
  private async pace(channelId: string, guildId?: string): Promise<void> {
    const keys = ['global', `channel:${channelId}`, ...(guildId ? [`guild:${guildId}`] : [])];
    for (;;) {
      const wait = this.pacer.take(keys);
      if (wait === 0) break;
      if (wait > MAX_PACE_WAIT_MS)
        throw new Error(`Discord is rate limiting; try again in ${Math.ceil(wait / 1000)} s`);
      await this.sleep(wait);
    }
  }

  /** The channel's bucket is spent: the next message there waits for it to reset. */
  private spent(channelId: string, response: Response): void {
    if (response.headers.get('x-ratelimit-remaining') !== '0') return;
    const after = Number(response.headers.get('x-ratelimit-reset-after'));
    if (Number.isFinite(after) && after > 0)
      this.pacer.close(`channel:${channelId}`, this.now() + after * 1000);
  }

  async user(token: string, userId: string): Promise<DiscordUserProfile | null> {
    const user = (await this.lookup(token, `/users/${encodeURIComponent(userId)}`)) as {
      id: string;
      username: string;
      global_name?: string | null;
      avatar?: string | null;
    } | null;
    if (!user) return null;
    return {
      id: user.id,
      username: user.username,
      globalName: user.global_name ?? null,
      avatarUrl: user.avatar ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png` : null,
    };
  }

  async openDm(token: string, userId: string): Promise<string> {
    const response = await this.request(token, '/users/@me/channels', {
      method: 'POST',
      body: JSON.stringify({ recipient_id: userId }),
    });
    return ((await response.json()) as { id: string }).id;
  }

  private async json(token: string, path: string): Promise<unknown> {
    return (await this.request(token, path)).json();
  }

  /** A GET that may miss: 404 (unknown) and 403 (the bot was removed) are null. */
  private async lookup(token: string, path: string): Promise<unknown> {
    try {
      return await (await this.request(token, path, {}, false, true)).json();
    } catch (error) {
      if (error instanceof Missing) return null;
      throw error;
    }
  }

  private async request(
    token: string,
    path: string,
    init: RequestInit = {},
    retried = false,
    mayMiss = false,
  ): Promise<Response> {
    for (;;) {
      const wait = this.pacer.take(['global']);
      if (wait === 0) break;
      await this.sleep(wait);
    }
    const response = await this.fetchFn(`${API}${path}`, {
      ...init,
      headers: {
        authorization: `Bot ${token}`,
        accept: 'application/json',
        'content-type': 'application/json',
        'user-agent': 'DiscordBot (https://github.com/darkbeacon, 1.0)',
      },
      signal: AbortSignal.timeout(15_000),
    });
    if (response.status === 429) {
      const body = (await response.json().catch(() => ({}))) as { retry_after?: number; global?: boolean };
      const seconds = body.retry_after ?? (Number(response.headers.get('retry-after')) || 1);
      const waitMs = Math.ceil(seconds * 1000);
      if ((body as { global?: boolean }).global) this.pacer.close('global', this.now() + waitMs);
      if (!retried && waitMs <= MAX_WAIT_MS) {
        await this.sleep(waitMs);
        return this.request(token, path, init, true, mayMiss);
      }
      throw new Error(`Discord is rate limiting; try again in ${Math.ceil(waitMs / 1000)} s`);
    }
    if (response.status === 401) throw new ExternalAuthError('discord', 'Discord rejected the bot token');
    if (mayMiss && (response.status === 403 || response.status === 404)) {
      await response.body?.cancel().catch(() => undefined);
      throw new Missing(path);
    }
    if (!response.ok) {
      const body = (await response.json().catch(() => ({}))) as { message?: string };
      throw new Error(discordReason(response.status, body.message));
    }
    return response;
  }
}

function iconUrl(guildId: string, icon: string | null): string | null {
  return icon ? `https://cdn.discordapp.com/icons/${guildId}/${icon}.png` : null;
}

function overwrite(o: {
  id: string;
  type: number | string;
  allow: string;
  deny: string;
}): PermissionOverwrite {
  const member = o.type === 1 || o.type === 'member' || o.type === '1';
  return { id: o.id, type: member ? 1 : 0, allow: String(o.allow), deny: String(o.deny) };
}

/** A sentence for the delivery status, from Discord's status and message. */
export function discordReason(status: number, message: string | undefined): string {
  if (status === 403)
    return `Discord refused: ${message ?? 'Missing access'} (check the bot's channel permissions)`;
  if (status === 404) return `Discord could not find it: ${message ?? 'Unknown channel'}`;
  return `Discord answered ${status}${message ? `: ${message}` : ''}`;
}
