import { describe, expect, it } from 'vitest';
import { ManualClock, type AccountActor } from '@darkbeacon/core';
import type { Account } from '../domain/account.js';
import type { DiscordMessage } from '../ports/discord-bot.js';
import type { DiscordGrant, IdentityProvider } from '../ports/identity-provider.js';
import { AccountService } from './accounts.js';
import { DiscordWelcome, welcomeMessage } from './discord-welcome.js';
import { GuildRoleSync } from './guild-roles.js';
import { DiscordLogin } from './login.js';
import { SessionService } from './sessions.js';
import {
  immediateUow,
  MemoryAccounts,
  MemoryCharacters,
  MemoryDiscordLinks,
  MemoryEventLog,
  MemorySessions,
  StaticGuildPolicy,
} from './testing.js';

const PORTRAIT_ACCOUNT: Account = {
  id: 'acc-1',
  discordId: null,
  name: 'Ayla Vex',
  avatarUrl: null,
  instanceRole: 'owner',
  mainCharacterId: 2112000001,
  createdAt: 1,
  updatedAt: 1,
  lastSeenAt: null,
};

const grant = (avatar: string | null = 'https://cdn.discordapp.com/avatars/3001/abc.png'): DiscordGrant => ({
  profile: { id: '3001', username: 'ayla', globalName: 'Ayla on Discord', avatarUrl: avatar },
  accessToken: 'a',
  refreshToken: 'r',
  expiresAt: Date.UTC(2027, 0, 1),
});

class FakeDiscord implements IdentityProvider {
  authorizationUrl(input: { state: string }) {
    return `https://discord.test/authorize?state=${input.state}`;
  }
  exchangeCode() {
    return Promise.resolve(grant());
  }
  refresh() {
    return Promise.resolve(grant());
  }
  guildRoles() {
    return Promise.resolve(null);
  }
}

function setup(options: { welcomeOn?: boolean; failDm?: boolean } = {}) {
  const clock = new ManualClock();
  const accounts = new MemoryAccounts();
  const characters = new MemoryCharacters();
  const discordLinks = new MemoryDiscordLinks();
  const guildPolicy = new StaticGuildPolicy();
  const events = new MemoryEventLog();
  const loginPolicy = { loginMethod: () => Promise.resolve('eve' as const) };
  accounts.rows.set(PORTRAIT_ACCOUNT.id, { ...PORTRAIT_ACCOUNT });
  void characters.upsert({
    id: 2112000001,
    accountId: PORTRAIT_ACCOUNT.id,
    name: 'Ayla Vex',
    corporationId: 98000001,
    allianceId: null,
    ownerHash: 'h',
    tokenValid: true,
    linkedAt: 1,
    updatedAt: 1,
  });
  const sent: Array<{ userId: string; message: DiscordMessage }> = [];
  const logged: string[] = [];
  let attempts = 0;
  const welcome = new DiscordWelcome({
    accounts,
    characters,
    bot: {
      configured: () => Promise.resolve(true),
      sendDirect: (userId, message) => {
        attempts++;
        if (options.failDm)
          return Promise.reject(new Error('Discord refused: Cannot send messages to this user'));
        sent.push({ userId, message });
        return Promise.resolve();
      },
    },
    policy: { discordWelcomeDm: () => Promise.resolve(options.welcomeOn ?? true) },
    clock,
    publicUrl: 'https://beacon.example',
    log: (message) => logged.push(message),
  });
  const accountService = new AccountService({
    accounts,
    characters,
    discordLinks,
    guildPolicy,
    loginPolicy,
    uow: immediateUow,
    events,
    clock,
  });
  const actor: AccountActor = { kind: 'account', id: PORTRAIT_ACCOUNT.id, instanceRole: 'owner' };
  return {
    clock,
    accounts,
    accountService,
    welcome,
    sent,
    logged,
    actor,
    attempts: () => attempts,
  };
}

describe('connecting Discord', () => {
  it("keeps the account's picture and keeps the Discord user's name, handle and avatar apart", async () => {
    const t = setup();
    const linked = await t.accountService.connectDiscord(PORTRAIT_ACCOUNT.id, grant().profile);
    expect(linked.avatarUrl).toBeNull();
    expect(t.accounts.rows.get(PORTRAIT_ACCOUNT.id)).toMatchObject({
      avatarUrl: null,
      discordId: '3001',
      discordName: 'Ayla on Discord',
      discordUsername: 'ayla',
      discordAvatarUrl: 'https://cdn.discordapp.com/avatars/3001/abc.png',
    });
    const me = await t.accountService.me(t.actor);
    expect(me.account).toMatchObject({
      avatarUrl: null,
      mainCharacterId: 2112000001,
      discord: {
        id: '3001',
        name: 'Ayla on Discord',
        username: 'ayla',
        avatarUrl: 'https://cdn.discordapp.com/avatars/3001/abc.png',
      },
    });

    // An account that had a picture of its own keeps it too.
    t.accounts.rows.set(PORTRAIT_ACCOUNT.id, {
      ...PORTRAIT_ACCOUNT,
      avatarUrl: 'https://example.test/me.png',
    });
    await t.accountService.connectDiscord(PORTRAIT_ACCOUNT.id, grant().profile);
    expect(t.accounts.rows.get(PORTRAIT_ACCOUNT.id)?.avatarUrl).toBe('https://example.test/me.png');

    // Disconnecting forgets the Discord user, not the account's picture.
    await t.accountService.disconnectDiscord(t.actor);
    expect(t.accounts.rows.get(PORTRAIT_ACCOUNT.id)).toMatchObject({
      discordId: null,
      discordName: null,
      discordUsername: null,
      discordAvatarUrl: null,
      avatarUrl: 'https://example.test/me.png',
    });
    expect((await t.accountService.me(t.actor)).account.discord).toBeNull();
  });

  it('reads the name of a Discord user connected before names were kept, once', async () => {
    const t = setup();
    t.accounts.rows.set(PORTRAIT_ACCOUNT.id, { ...PORTRAIT_ACCOUNT, discordId: '3001' });
    let lookups = 0;
    let known = false;
    const service = new AccountService({
      accounts: t.accounts,
      characters: new MemoryCharacters(),
      discordLinks: new MemoryDiscordLinks(),
      guildPolicy: new StaticGuildPolicy(),
      uow: immediateUow,
      events: new MemoryEventLog(),
      clock: t.clock,
      discordUsers: {
        user: (id) => {
          lookups++;
          return Promise.resolve(
            known ? { id, username: 'ayla', globalName: 'Ayla on Discord', avatarUrl: null } : null,
          );
        },
      },
    });
    // Discord does not answer: shown without a name, and not asked again within the hour.
    expect((await service.me(t.actor)).account.discord).toMatchObject({ id: '3001', name: null });
    await service.me(t.actor);
    expect(lookups).toBe(1);
    known = true;
    t.clock.advance(61 * 60 * 1000);
    expect((await service.me(t.actor)).account.discord).toMatchObject({ name: 'Ayla on Discord' });
    await service.me(t.actor);
    expect(lookups).toBe(2);
    expect(t.accounts.rows.get(PORTRAIT_ACCOUNT.id)?.avatarUrl).toBeNull();
  });
});

describe('DiscordWelcome', () => {
  it('sends the welcome DM once, also after unlinking and linking again', async () => {
    const t = setup();
    await t.accountService.connectDiscord(PORTRAIT_ACCOUNT.id, grant().profile);
    expect(await t.welcome.linked(PORTRAIT_ACCOUNT.id)).toBe(true);
    expect(t.sent).toEqual([
      {
        userId: '3001',
        message: welcomeMessage({
          characterName: 'Ayla Vex',
          accountUrl: 'https://beacon.example/account',
        }),
      },
    ]);

    await t.accountService.disconnectDiscord(t.actor);
    await t.accountService.connectDiscord(PORTRAIT_ACCOUNT.id, grant().profile);
    expect(await t.welcome.linked(PORTRAIT_ACCOUNT.id)).toBe(false);
    expect(t.sent).toHaveLength(1);
    expect(t.accounts.rows.get(PORTRAIT_ACCOUNT.id)?.discordWelcomedAt).toBe(t.clock.now());
  });

  it('sends nothing while the setting is off', async () => {
    const t = setup({ welcomeOn: false });
    await t.accountService.connectDiscord(PORTRAIT_ACCOUNT.id, grant().profile);
    expect(await t.welcome.linked(PORTRAIT_ACCOUNT.id)).toBe(false);
    expect(t.attempts()).toBe(0);
    expect(t.accounts.rows.get(PORTRAIT_ACCOUNT.id)?.discordWelcomedAt ?? null).toBeNull();
  });

  it('logs a DM that cannot be delivered once and never tries it again', async () => {
    const t = setup({ failDm: true });
    await t.accountService.connectDiscord(PORTRAIT_ACCOUNT.id, grant().profile);
    expect(await t.welcome.linked(PORTRAIT_ACCOUNT.id)).toBe(false);
    expect(await t.welcome.linked(PORTRAIT_ACCOUNT.id)).toBe(false);
    expect(t.attempts()).toBe(1);
    expect(t.logged).toEqual([expect.stringMatching(/not delivered: Discord refused/)]);
  });

  it('says who the Discord user is linked to and links the Account page, in plain words', () => {
    const body = welcomeMessage({ characterName: 'Ayla Vex', accountUrl: 'https://beacon.example/account' });
    const text = JSON.stringify(body);
    expect(text).toContain('Welcome to Darkbeacon');
    expect(text).toContain('Ayla Vex');
    expect(text).toContain('https://beacon.example/account');
    expect(text).not.toMatch(/·|…/);
    expect(body.allowed_mentions).toEqual({ parse: [] });
  });

  it('never breaks linking, whatever the welcome does', async () => {
    const t = setup();
    const discordLinks = new MemoryDiscordLinks();
    const guildPolicy = new StaticGuildPolicy();
    const events = new MemoryEventLog();
    const discord = new FakeDiscord();
    const login = new DiscordLogin({
      discord,
      accounts: t.accountService,
      guildRoles: new GuildRoleSync({ discord, discordLinks, guildPolicy, events, clock: t.clock }),
      sessions: new SessionService({
        sessions: new MemorySessions(),
        accounts: t.accounts,
        events,
        clock: t.clock,
      }),
      loginPolicy: { loginMethod: () => Promise.resolve('eve') },
      clock: t.clock,
      redirectUri: 'https://beacon.example/api/auth/discord/callback',
      welcome: { linked: () => Promise.reject(new Error('Discord is down')) },
    });
    const { pending } = await login.startConnect(t.actor, '/account');
    const done = await login.completeConnect(t.actor, { code: 'c', state: pending.state, pending });
    expect(done.returnTo).toBe('/account');
    expect(t.accounts.rows.get(PORTRAIT_ACCOUNT.id)).toMatchObject({ discordId: '3001', avatarUrl: null });
  });
});
