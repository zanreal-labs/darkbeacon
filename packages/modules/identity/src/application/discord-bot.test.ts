import { describe, expect, it } from 'vitest';
import {
  DISCORD_MANAGE_CHANNELS,
  DISCORD_MANAGE_GUILD,
  DISCORD_MENTION_EVERYONE,
  DISCORD_VIEW_CHANNEL,
} from '../domain/discord-permissions.js';
import type {
  DiscordBotApi,
  DiscordBotUser,
  DiscordChannel,
  DiscordGuild,
  DiscordGuildDetails,
} from '../ports/discord-bot.js';
import { DISCORD_SCAN_LIMIT, DiscordBotService } from './discord-bot.js';

const VIEW = String(DISCORD_VIEW_CHANNEL);

/** A public bot on two unrelated servers; Discord answers from these maps. */
function world() {
  const guilds: DiscordGuild[] = [
    { id: '500', name: 'Hard Knocks', iconUrl: null },
    { id: '700', name: 'Other Alliance', iconUrl: null },
  ];
  const details = new Map<string, DiscordGuildDetails>([
    [
      '500',
      {
        id: '500',
        name: 'Hard Knocks',
        iconUrl: null,
        ownerId: '1',
        roles: [
          { id: '500', permissions: VIEW },
          { id: '510', permissions: String(DISCORD_MANAGE_GUILD) },
          { id: '520', permissions: String(DISCORD_MANAGE_CHANNELS) },
          // The bot's own role: it may mention everyone, except where a channel says no.
          { id: '530', permissions: String(DISCORD_MENTION_EVERYONE | DISCORD_VIEW_CHANNEL) },
        ],
      },
    ],
    [
      '700',
      {
        id: '700',
        name: 'Other Alliance',
        iconUrl: null,
        ownerId: '2',
        roles: [{ id: '700', permissions: VIEW }],
      },
    ],
  ]);
  const channels = new Map<string, DiscordChannel[]>([
    [
      '500',
      [
        { id: '601', name: 'alerts', kind: 'text', category: null, position: 0, overwrites: [] },
        {
          id: '602',
          name: 'kills',
          kind: 'text',
          category: null,
          position: 1,
          // Channel keepers may not manage this one, and the bot may not mention everyone here.
          overwrites: [
            { id: '520', type: 0, allow: '0', deny: String(DISCORD_MANAGE_CHANNELS) },
            { id: '530', type: 0, allow: '0', deny: String(DISCORD_MENTION_EVERYONE) },
          ],
        },
      ],
    ],
    ['700', [{ id: '701', name: 'general', kind: 'text', category: null, position: 0, overwrites: [] }]],
  ]);
  const members = new Map<string, string[]>([
    ['500:3001', ['520']], // channel keeper on Hard Knocks
    ['500:3002', ['510']], // officer on Hard Knocks
    ['700:3001', []], // a plain member of the other alliance
    ['500:7001', ['530']], // the bot itself
  ]);
  const roles = new Map([
    [
      '500',
      [
        { id: '500', name: '@everyone', color: null, managed: false, position: 0, mentionable: false },
        { id: '510', name: 'Officer', color: '#e67e22', managed: false, position: 3, mentionable: false },
        { id: '520', name: 'Keeper', color: null, managed: false, position: 2, mentionable: true },
        { id: '530', name: 'Beacon', color: null, managed: true, position: 4, mentionable: false },
      ],
    ],
    ['700', [{ id: '710', name: 'Other FC', color: null, managed: false, position: 1, mentionable: true }]],
  ]);
  const calls: string[] = [];
  const api: DiscordBotApi = {
    me: async () => ({ id: '7001', name: 'Beacon', avatarUrl: null }),
    guilds: async () => {
      calls.push('guilds');
      return guilds;
    },
    roles: async (_t, guildId) => {
      calls.push(`roles:${guildId}`);
      return roles.get(guildId) ?? [];
    },
    channels: async (_t, guildId) => {
      calls.push(`channels:${guildId}`);
      return channels.get(guildId) ?? [];
    },
    guild: async (_t, guildId) => {
      calls.push(`guild:${guildId}`);
      return guilds.some((g) => g.id === guildId) ? (details.get(guildId) ?? null) : null;
    },
    member: async (_t, guildId, userId) => {
      calls.push(`member:${guildId}:${userId}`);
      const roles = members.get(`${guildId}:${userId}`);
      return roles ? { userId, roleIds: roles } : null;
    },
    send: async () => 'm1',
    edit: async () => true,
    openDm: async (_t: string, userId: string) => `dm-${userId}`,
    user: async () => null,
  };
  let now = 0;
  const bot: { token: string; user: DiscordBotUser; error: string | null } = {
    token: 't'.repeat(40),
    user: { id: '7001', name: 'Beacon', avatarUrl: null },
    error: null,
  };
  const service = new DiscordBotService({
    api,
    store: { load: async () => bot, save: async () => undefined, clear: async () => undefined },
    clock: { now: () => now },
    applicationId: '9001',
    installRedirectUri: 'https://beacon.example/api/discord/installed',
  });
  return { service, guilds, members, calls, advance: (ms: number) => (now += ms) };
}

describe('the public Discord bot', () => {
  it('offers only servers where the person may configure something', async () => {
    const w = world();
    expect(await w.service.bindableGuilds('3001')).toEqual([
      { id: '500', name: 'Hard Knocks', iconUrl: null, manage: 'channels' },
    ]);
    expect(await w.service.bindableGuilds('3002')).toEqual([
      { id: '500', name: 'Hard Knocks', iconUrl: null, manage: 'server' },
    ]);
    // Somebody on neither server sees nothing.
    expect(await w.service.bindableGuilds('3999')).toEqual([]);
    // Membership alone lists the server for role pickers, not for binding.
    expect((await w.service.memberGuilds('3001')).map((g) => g.id)).toEqual(['500', '700']);
  });

  it("lists a server's roles only to whoever may bind the channel", async () => {
    const w = world();
    // The channel keeper on the channel they manage: the server's own roles, not @everyone nor
    // the bot's managed role, highest first.
    expect(await w.service.bindableRoles('500', '601', '3001')).toEqual({
      ok: true,
      roles: [
        { id: '510', name: 'Officer', color: '#e67e22', managed: false, mentionable: false },
        { id: '520', name: 'Keeper', color: null, managed: false, mentionable: true },
      ],
    });
    // Not on a channel they may not manage, not on another alliance's server, not as a stranger.
    expect(await w.service.bindableRoles('500', '602', '3001')).toMatchObject({
      ok: false,
      reason: 'forbidden',
    });
    expect(await w.service.bindableRoles('700', '701', '3001')).toMatchObject({
      ok: false,
      reason: 'forbidden',
    });
    expect(await w.service.bindableRoles('500', '601', '3999')).toMatchObject({
      ok: false,
      reason: 'not-member',
    });
    expect(await w.service.bindableRoles('900', '901', '3001')).toMatchObject({
      ok: false,
      reason: 'bot-not-in-guild',
    });
    // Refused callers never made the bot read the other server's roles.
    expect(w.calls).not.toContain('roles:700');
  });

  it('knows where the bot may mention everyone', async () => {
    const w = world();
    expect(await w.service.canMentionEveryone('500', '601')).toBe(true);
    expect(await w.service.canMentionEveryone('500', '602')).toBe(false);
    // Not on the server's member list as far as Discord says: unknown.
    expect(await w.service.canMentionEveryone('700', '701')).toBeNull();
  });

  it('offers and allows only the channels the person may manage', async () => {
    const w = world();
    expect((await w.service.bindableChannels('500', '3001')).map((c) => c.id)).toEqual(['601']);
    expect((await w.service.bindableChannels('500', '3002')).map((c) => c.id)).toEqual(['601', '602']);
    expect(await w.service.bindableChannels('700', '3001')).toEqual([]);

    expect(await w.service.checkBind('500', '601', '3001')).toEqual({
      ok: true,
      guildName: 'Hard Knocks',
      channelLabel: '#alerts on Hard Knocks',
    });
    expect(await w.service.checkBind('500', '602', '3001')).toMatchObject({ ok: false, reason: 'forbidden' });
    expect(await w.service.checkBind('700', '701', '3001')).toMatchObject({ ok: false, reason: 'forbidden' });
    expect(await w.service.checkBind('700', '701', '3002')).toMatchObject({
      ok: false,
      reason: 'not-member',
    });
    expect(await w.service.checkBind('500', '999', '3002')).toMatchObject({
      ok: false,
      reason: 'unknown-channel',
    });
    expect(await w.service.checkBind('800', '801', '3002')).toMatchObject({
      ok: false,
      reason: 'bot-not-in-guild',
    });
  });

  it('asks Discord again when checking a binding, and keeps answers a minute otherwise', async () => {
    const w = world();
    expect((await w.service.checkBind('500', '601', '3001', false)).ok).toBe(true);
    // Losing the role shows at once to a fresh check, and to a cached one after a minute.
    w.members.set('500:3001', []);
    expect((await w.service.checkBind('500', '601', '3001', false)).ok).toBe(true);
    expect(await w.service.checkBind('500', '601', '3001', true)).toMatchObject({
      ok: false,
      reason: 'forbidden',
    });
    w.members.set('500:3001', ['520']);
    w.advance(61_000);
    expect((await w.service.checkBind('500', '601', '3001', false)).ok).toBe(true);
  });

  it('knows when it was removed from a server', async () => {
    const w = world();
    expect(await w.service.guildPresent('500')).toBe(true);
    w.guilds.splice(0, 1);
    w.advance(61_000);
    expect(await w.service.guildPresent('500')).toBe(false);
    expect(await w.service.checkBind('500', '601', '3001')).toMatchObject({
      ok: false,
      reason: 'bot-not-in-guild',
    });
  });

  it('looks through only the named servers once it is on many', async () => {
    const w = world();
    for (let i = 0; i < DISCORD_SCAN_LIMIT; i++)
      w.guilds.push({ id: String(10_000 + i), name: `S${i}`, iconUrl: null });
    expect(await w.service.bindableGuilds('3001')).toEqual([]);
    expect(w.calls.filter((c) => c.startsWith('member:'))).toEqual([]);
    expect((await w.service.bindableGuilds('3001', ['500'])).map((g) => g.id)).toEqual(['500']);
  });

  it('builds the install link with the least permissions, back to the map', async () => {
    const w = world();
    const quiet = new URL((await w.service.installUrl({ state: 'home-chain', mentions: false }))!);
    expect(Object.fromEntries(quiet.searchParams)).toEqual({
      client_id: '9001',
      scope: 'bot applications.commands',
      permissions: String((1n << 10n) | (1n << 11n) | (1n << 14n)),
      redirect_uri: 'https://beacon.example/api/discord/installed',
      response_type: 'code',
      state: 'home-chain',
    });
    const loud = new URL((await w.service.installUrl({ state: 'home-chain', mentions: true }))!);
    expect(loud.searchParams.get('permissions')).toBe(
      String((1n << 10n) | (1n << 11n) | (1n << 14n) | (1n << 17n)),
    );
  });
});
