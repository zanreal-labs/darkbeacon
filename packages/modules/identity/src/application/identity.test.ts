import { beforeEach, describe, expect, it } from 'vitest';
import { ManualClock, type AccountActor } from '@darkbeacon/core';
import { ExternalAuthError } from '../domain/errors.js';
import {
  EVE_SCOPES,
  FATIGUE_SCOPE,
  GUILD_ROLES_TTL_MS,
  OPTIONAL_EVE_SCOPES,
  SESSION_TOUCH_MS,
  SESSION_TTL_MS,
  safeReturnTo,
  SKILLS_SCOPE,
} from '../domain/rules.js';
import type { EveSso, EveTokenSet } from '../ports/eve-sso.js';
import type { DiscordGrant, IdentityProvider } from '../ports/identity-provider.js';
import {
  immediateUow,
  MemoryAccounts,
  MemoryCharacters,
  MemoryDiscordLinks,
  MemoryEventLog,
  MemorySessions,
  StaticGuildPolicy,
} from './testing.js';
import { AccountService, toCharacterDto } from './accounts.js';
import { CharacterService } from './characters.js';
import { pkceChallenge } from './crypto.js';
import { GuildRoleSync } from './guild-roles.js';
import { DEMO_ACCOUNT_NAME, DEMO_CHARACTERS, DemoLogin, DiscordLogin } from './login.js';
import { SessionService } from './sessions.js';

class FakeDiscord implements IdentityProvider {
  readonly grants = new Map<string, DiscordGrant>();
  /** `${accessToken}|${guildId}` -> roles; missing = not a member. */
  readonly roles = new Map<string, string[]>();
  rejectTokens = false;
  refreshes = 0;
  lastChallenge: string | undefined;
  lastVerifier: string | undefined;

  authorizationUrl(input: { state: string; redirectUri: string; codeChallenge?: string }) {
    this.lastChallenge = input.codeChallenge;
    return `https://discord.test/authorize?state=${input.state}`;
  }
  exchangeCode(input: { code: string; codeVerifier?: string }) {
    this.lastVerifier = input.codeVerifier;
    const grant = this.grants.get(input.code);
    return grant ? Promise.resolve(grant) : Promise.reject(new ExternalAuthError('discord', 'bad code'));
  }
  refresh(refreshToken: string) {
    this.refreshes++;
    if (this.rejectTokens) return Promise.reject(new ExternalAuthError('discord', 'revoked'));
    return Promise.resolve(grant('refreshed', `${refreshToken}+`, Date.UTC(2027, 0, 1)));
  }
  guildRoles(accessToken: string, guildId: string) {
    if (this.rejectTokens) return Promise.reject(new ExternalAuthError('discord', 'revoked'));
    return Promise.resolve(this.roles.get(`${accessToken}|${guildId}`) ?? null);
  }
}

function grant(
  accessToken: string,
  refreshToken = 'r',
  expiresAt = Date.UTC(2026, 6, 1),
  id = 'd1',
): DiscordGrant {
  return {
    profile: { id, username: `user${id}`, globalName: `User ${id}`, avatarUrl: null },
    accessToken,
    refreshToken,
    expiresAt,
  };
}

function setup() {
  const clock = new ManualClock();
  const accounts = new MemoryAccounts();
  const sessionsRepo = new MemorySessions();
  const characters = new MemoryCharacters();
  const discordLinks = new MemoryDiscordLinks();
  const guildPolicy = new StaticGuildPolicy();
  const events = new MemoryEventLog();
  const discord = new FakeDiscord();
  const accountService = new AccountService({
    accounts,
    characters,
    discordLinks,
    guildPolicy,
    uow: immediateUow,
    events,
    clock,
  });
  const sessions = new SessionService({ sessions: sessionsRepo, accounts, events, clock });
  const guildRoles = new GuildRoleSync({ discord, discordLinks, guildPolicy, events, clock });
  const discordLogin = new DiscordLogin({
    discord,
    accounts: accountService,
    guildRoles,
    sessions,
    clock,
    redirectUri: 'https://ww.test/api/auth/discord/callback',
  });
  const demoLogin = new DemoLogin({
    enabled: true,
    accounts: accountService,
    characters,
    sessions,
    uow: immediateUow,
    clock,
  });
  return {
    clock,
    accounts,
    sessionsRepo,
    characters,
    discordLinks,
    guildPolicy,
    events,
    discord,
    accountService,
    sessions,
    guildRoles,
    discordLogin,
    demoLogin,
  };
}

const actorOf = (id: string, instanceRole: AccountActor['instanceRole'] = 'user'): AccountActor => ({
  kind: 'account',
  id,
  instanceRole,
});

describe('rules', () => {
  it('only accepts same-origin paths as return targets', () => {
    expect(safeReturnTo('/m/home?x=1')).toBe('/m/home?x=1');
    expect(safeReturnTo('//evil.test')).toBe('/');
    expect(safeReturnTo('https://evil.test')).toBe('/');
    expect(safeReturnTo('/\\evil.test')).toBe('/');
    // Browsers drop tabs and newlines, which would turn these into `//evil.test`.
    expect(safeReturnTo('/\t/evil.test')).toBe('/');
    expect(safeReturnTo('/\n/evil.test')).toBe('/');
    expect(safeReturnTo('/ /evil.test')).toBe('/');
    expect(safeReturnTo('/a/../b#top')).toBe('/b#top');
    expect(safeReturnTo(undefined)).toBe('/');
    // The support hub's page, back from the sign-in with the popup's query.
    const support = `/support?kind=ticket&origin=${encodeURIComponent('https://map.example.com')}`;
    expect(safeReturnTo(support)).toBe(support);
    expect(safeReturnTo('//evil.test/support')).toBe('/');
    // Dot segments that normalise into a protocol-relative `//host`.
    expect(safeReturnTo('/.//evil.test')).toBe('/');
    expect(safeReturnTo('/..//evil.test')).toBe('/');
    expect(safeReturnTo('/x/..//evil.test?y=1#z')).toBe('/');
    expect(safeReturnTo('/%2e//evil.test')).toBe('/');
    expect(safeReturnTo('/x/.//y')).toBe('/x//y');
  });
});

describe('SessionService', () => {
  it('stores only a hash of the token, slides and expires', async () => {
    const t = setup();
    const account = await t.accountService.devAccount('alice');
    const { token, session } = await t.sessions.create(account.id, 'agent');
    expect(session.id).not.toBe(token);
    expect([...t.sessionsRepo.rows.keys()]).toEqual([session.id]);

    expect((await t.sessions.resolve(token))?.account.id).toBe(account.id);
    expect(await t.sessions.resolve('nope')).toBeNull();
    expect(await t.sessions.resolve(null)).toBeNull();

    t.clock.advance(SESSION_TOUCH_MS);
    await t.sessions.resolve(token);
    expect(t.sessionsRepo.rows.get(session.id)?.expiresAt).toBe(t.clock.now() + SESSION_TTL_MS);
    expect(t.accounts.rows.get(account.id)?.lastSeenAt).toBe(t.clock.now());

    t.clock.advance(SESSION_TTL_MS);
    expect(await t.sessions.resolve(token)).toBeNull();
    expect(t.sessionsRepo.rows.size).toBe(0);
  });

  it('logs out one session or every session of the account', async () => {
    const t = setup();
    const account = await t.accountService.devAccount('alice');
    const a = await t.sessions.create(account.id, null);
    const b = await t.sessions.create(account.id, null);
    await t.sessions.logout(a.token);
    expect(await t.sessions.resolve(a.token)).toBeNull();
    expect(await t.sessions.resolve(b.token)).not.toBeNull();
    await t.sessions.create(account.id, null);
    expect(await t.sessions.logoutEverywhere(account.id)).toBe(2);
    expect(await t.sessions.resolve(b.token)).toBeNull();
    // Open sockets of the account re-check their session.
    expect(t.events.events.filter((e) => e.type === 'access.account_changed')).toEqual([
      expect.objectContaining({ stream: 'instance', data: { accountId: account.id } }),
      expect.objectContaining({ stream: 'instance', data: { accountId: account.id } }),
    ]);
  });
});

describe('AccountService', () => {
  let t: ReturnType<typeof setup>;
  beforeEach(() => {
    t = setup();
  });

  it('makes the first account the owner and later ones users', async () => {
    const first = await t.accountService.devAccount('alice');
    const second = await t.accountService.devAccount('bob');
    expect(first.instanceRole).toBe('owner');
    expect(second.instanceRole).toBe('user');
    expect((await t.accountService.devAccount('alice')).id).toBe(first.id);
  });

  it('keeps Discord accounts in sync with the profile', async () => {
    const created = await t.accountService.upsertDiscordAccount(grant('a').profile);
    const renamed = await t.accountService.upsertDiscordAccount({
      ...grant('a').profile,
      globalName: 'Renamed',
      avatarUrl: 'https://cdn.test/a.png',
    });
    expect(renamed).toMatchObject({ id: created.id, name: 'Renamed', avatarUrl: 'https://cdn.test/a.png' });
    expect(t.accounts.rows.size).toBe(1);
  });

  it('lets admins change roles of others but never the owner or themselves', async () => {
    const owner = await t.accountService.devAccount('owner');
    const bob = await t.accountService.devAccount('bob');
    const carol = await t.accountService.devAccount('carol');

    await expect(t.accountService.setRole(actorOf(bob.id), carol.id, 'admin')).rejects.toMatchObject({
      code: 'forbidden',
    });
    const promoted = await t.accountService.setRole(actorOf(owner.id, 'owner'), bob.id, 'admin');
    expect(promoted.instanceRole).toBe('admin');
    expect(t.events.events.map((e) => [e.stream, e.type, e.data])).toEqual([
      ['instance', 'access.role_changed', { accountId: bob.id, role: 'admin' }],
    ]);

    await expect(t.accountService.setRole(actorOf(bob.id, 'admin'), owner.id, 'user')).rejects.toMatchObject({
      code: 'forbidden',
    });
    await expect(t.accountService.setRole(actorOf(bob.id, 'admin'), bob.id, 'user')).rejects.toMatchObject({
      code: 'forbidden',
    });
    await expect(t.accountService.setRole(actorOf(bob.id, 'admin'), 'missing', 'user')).rejects.toMatchObject(
      {
        code: 'not_found',
      },
    );
    expect((await t.accountService.setRole(actorOf(bob.id, 'admin'), carol.id, 'admin')).instanceRole).toBe(
      'admin',
    );
  });

  it('transfers ownership only from the owner, leaving exactly one owner', async () => {
    const owner = await t.accountService.devAccount('owner');
    const bob = await t.accountService.devAccount('bob');
    await expect(t.accountService.transferOwnership(actorOf(bob.id, 'admin'), bob.id)).rejects.toMatchObject({
      code: 'forbidden',
    });
    await t.accountService.transferOwnership(actorOf(owner.id, 'owner'), bob.id);
    expect(t.accounts.rows.get(owner.id)?.instanceRole).toBe('admin');
    expect(t.accounts.rows.get(bob.id)?.instanceRole).toBe('owner');
    expect(t.events.events.map((e) => e.data)).toEqual([
      { accountId: owner.id, role: 'admin' },
      { accountId: bob.id, role: 'owner' },
    ]);
  });

  it('raises users to admin through a configured Discord role', async () => {
    await t.accountService.devAccount('owner');
    const bob = await t.accountService.devAccount('bob');
    t.guildPolicy.adminRoles = [{ guildId: 'g1', roleId: 'r-admin' }];
    expect(await t.accountService.effectiveRole(bob)).toBe('user');
    await t.discordLinks.save({
      accountId: bob.id,
      accessToken: 'a',
      refreshToken: 'r',
      expiresAt: 0,
      guildRoles: [{ guildId: 'g1', roleId: 'r-admin' }],
      rolesCheckedAt: 0,
    });
    expect((await t.accountService.actorFor(bob)).instanceRole).toBe('admin');
    expect((await t.accountService.list(actorOf(bob.id, 'admin'))).map((a) => a.instanceRole)).toEqual([
      'owner',
      'admin',
    ]);
  });

  it('lists the access subjects of an account', async () => {
    const bob = await t.accountService.devAccount('bob');
    const base = { accountId: bob.id, ownerHash: 'h', tokenValid: true, linkedAt: 0, updatedAt: 0 };
    await t.characters.upsert({ ...base, id: 1, name: 'A', corporationId: 10, allianceId: 100 });
    await t.characters.upsert({ ...base, id: 2, name: 'B', corporationId: 10, allianceId: null });
    expect(await t.accountService.subjectsOf(bob.id)).toEqual({
      accountId: bob.id,
      characterIds: [1, 2],
      corporationIds: [10],
      allianceIds: [100],
      discordRoles: [],
    });
  });
});

describe('DiscordLogin', () => {
  it('signs in with state and PKCE and reads guild roles', async () => {
    const t = setup();
    t.guildPolicy.guilds = ['g1'];
    t.discord.grants.set('code-1', grant('token-1'));
    t.discord.roles.set('token-1|g1', ['r1', 'r2']);

    const { url, pending } = await t.discordLogin.start('/m/home');
    expect(url).toContain(pending.state);
    expect(t.discord.lastChallenge).toBe(await pkceChallenge(pending.codeVerifier));

    const signedIn = await t.discordLogin.complete({
      code: 'code-1',
      state: pending.state,
      pending,
      userAgent: null,
    });
    expect(signedIn.returnTo).toBe('/m/home');
    expect(signedIn.account.instanceRole).toBe('owner');
    expect(t.discord.lastVerifier).toBe(pending.codeVerifier);
    expect(t.discordLinks.rows.get(signedIn.account.id)?.guildRoles).toEqual([
      { guildId: 'g1', roleId: 'r1' },
      { guildId: 'g1', roleId: 'r2' },
    ]);
    expect((await t.sessions.resolve(signedIn.token))?.account.id).toBe(signedIn.account.id);
  });

  it('refuses a wrong state, an expired round trip and a rejected code', async () => {
    const t = setup();
    const { pending } = await t.discordLogin.start('/');
    const input = { code: 'code-1', state: pending.state, pending, userAgent: null };
    await expect(t.discordLogin.complete({ ...input, state: 'forged' })).rejects.toMatchObject({
      code: 'validation',
    });
    await expect(t.discordLogin.complete({ ...input, pending: null })).rejects.toMatchObject({
      code: 'validation',
    });
    await expect(t.discordLogin.complete(input)).rejects.toMatchObject({ code: 'unauthenticated' });
    t.clock.advance(11 * 60 * 1000);
    await expect(t.discordLogin.complete(input)).rejects.toMatchObject({ code: 'validation' });
  });
});

describe('GuildRoleSync', () => {
  it('refreshes stale roles with a refreshed token and clears them when access is revoked', async () => {
    const t = setup();
    t.guildPolicy.guilds = ['g1'];
    await t.discordLinks.save({
      accountId: 'acc',
      accessToken: 'old',
      refreshToken: 'r',
      expiresAt: t.clock.now() - 1,
      guildRoles: [{ guildId: 'g1', roleId: 'stale' }],
      rolesCheckedAt: t.clock.now(),
    });
    t.discord.roles.set('refreshed|g1', ['fresh']);

    await t.guildRoles.refreshIfStale('acc');
    expect(t.discord.refreshes).toBe(0);

    t.clock.advance(GUILD_ROLES_TTL_MS);
    await Promise.all([t.guildRoles.refreshIfStale('acc'), t.guildRoles.refreshIfStale('acc')]);
    expect(t.discord.refreshes).toBe(1);
    expect(t.discordLinks.rows.get('acc')).toMatchObject({
      accessToken: 'refreshed',
      refreshToken: 'r+',
      guildRoles: [{ guildId: 'g1', roleId: 'fresh' }],
    });

    t.discord.rejectTokens = true;
    await t.guildRoles.refresh('acc');
    expect(t.discordLinks.rows.get('acc')?.guildRoles).toEqual([]);
    await t.guildRoles.refresh('acc');
    // Two changes (stale -> fresh -> none); the last refresh changed nothing.
    expect(t.events.events.map((e) => [e.type, e.data])).toEqual([
      ['access.account_changed', { accountId: 'acc' }],
      ['access.account_changed', { accountId: 'acc' }],
    ]);
  });
});

describe('DemoLogin', () => {
  it('signs in the demo account with two characters, the first as main', async () => {
    const t = setup();
    const first = await t.demoLogin.signInDemo(null);
    expect(first.account).toMatchObject({ name: DEMO_ACCOUNT_NAME, instanceRole: 'owner' });
    const characters = await t.characters.listForAccount(first.account.id);
    expect(characters.map((c) => c.name).sort()).toEqual([...DEMO_CHARACTERS].sort());
    const me = await t.accountService.me(await t.accountService.actorFor(first.account));
    expect(me.characters.find((c) => c.id === me.account.mainCharacterId)?.name).toBe(DEMO_CHARACTERS[0]);

    // Every later visit lands on the same account and characters.
    const again = await t.demoLogin.signInDemo(null);
    expect(again.account.id).toBe(first.account.id);
    expect(again.token).not.toBe(first.token);
    expect(await t.characters.listForAccount(first.account.id)).toHaveLength(2);
  });

  it('signs in a named account with a fake character and refuses stealing one', async () => {
    const t = setup();
    const alice = await t.demoLogin.signIn({ name: 'alice', character: { name: 'Alice Pilot' } }, null);
    const [character] = await t.characters.listForAccount(alice.account.id);
    expect(character).toMatchObject({ name: 'Alice Pilot', tokenValid: true, allianceId: null });

    await expect(
      t.demoLogin.signIn({ name: 'bob', character: { name: 'Thief', id: character!.id } }, null),
    ).rejects.toMatchObject({ code: 'conflict' });

    const disabled = new DemoLogin({
      enabled: false,
      accounts: t.accountService,
      characters: t.characters,
      sessions: t.sessions,
      uow: immediateUow,
      clock: t.clock,
    });
    await expect(disabled.signIn({ name: 'x' }, null)).rejects.toMatchObject({ code: 'not_found' });
    await expect(disabled.signInDemo(null)).rejects.toMatchObject({ code: 'not_found' });
  });
});

class FakeEve implements EveSso {
  readonly codes = new Map<string, EveTokenSet>();
  affiliations = new Map<number, { corporationId: number; allianceId: number | null }>();
  rejectRefresh = false;
  /** When set, refreshes fail with it, as when EVE cannot be reached. */
  refreshError: Error | null = null;
  /** The scopes of the grant each refresh token belongs to; a refresh keeps them, as EVE does. */
  readonly grants = new Map<string, string[]>();
  refreshes = 0;
  /** When set, refreshes wait for it (to change things while one is under way). */
  hold: Promise<void> | null = null;

  authorizationUrl(input: { state: string; scopes: string[] }) {
    return `https://eve.test/authorize?state=${input.state}&scope=${input.scopes.join('+')}`;
  }
  exchangeCode(input: { code: string }) {
    const tokens = this.codes.get(input.code);
    if (!tokens) return Promise.reject(new ExternalAuthError('eve', 'bad code'));
    this.grants.set(tokens.refreshToken, tokens.identity.scopes);
    return Promise.resolve(tokens);
  }
  async refresh(refreshToken: string) {
    this.refreshes++;
    await (this.hold ?? Promise.resolve());
    if (this.refreshError) throw this.refreshError;
    if (this.rejectRefresh) throw new ExternalAuthError('eve', 'invalid_grant');
    const tokens = eveTokens(
      1001,
      'h1',
      `access-${this.refreshes}`,
      `${refreshToken}+`,
      Date.UTC(2027, 0, 1),
      this.grants.get(refreshToken),
    );
    this.grants.set(tokens.refreshToken, tokens.identity.scopes);
    return tokens;
  }
  affiliation(characterId: number) {
    return Promise.resolve(
      this.affiliations.get(characterId) ?? { corporationId: 98000001, allianceId: null },
    );
  }
}

function eveTokens(
  id: number,
  ownerHash: string,
  access = 'access',
  refresh = 'refresh',
  expiresAt = 0,
  scopes: string[] = ['esi-location.read_location.v1'],
): EveTokenSet {
  return {
    accessToken: access,
    refreshToken: refresh,
    expiresAt,
    identity: {
      characterId: id,
      characterName: `Pilot ${id}`,
      ownerHash,
      scopes,
    },
  };
}

describe('CharacterService', () => {
  function withEve() {
    const t = setup();
    const eve = new FakeEve();
    const service = new CharacterService({
      eve,
      characters: t.characters,
      uow: immediateUow,
      events: t.events,
      clock: t.clock,
      redirectUri: 'https://ww.test/api/auth/eve/callback',
    });
    return { ...t, eve, service };
  }

  async function link(t: ReturnType<typeof withEve>, accountId: string, code: string) {
    const actor = actorOf(accountId);
    const { pending } = await t.service.startLink(actor, '/settings');
    return t.service.completeLink(actor, { code, state: pending.state, pending });
  }

  /** Signs in with EVE as the web view of the native app does: signed out, base scopes asked. */
  async function signIn(t: ReturnType<typeof withEve>, code: string) {
    const { url, pending } = await t.service.startSignIn('/');
    const result = await t.service.completeSignIn(
      { code, state: pending.state, pending },
      { signedInAccountId: null, createAccount: () => Promise.resolve({ id: 'acc-new' }) },
    );
    return { url, ...result };
  }

  const WALLET = OPTIONAL_EVE_SCOPES.wallet[0];
  const WIDE = [...EVE_SCOPES, WALLET, SKILLS_SCOPE];
  const BASE = [...EVE_SCOPES];

  it('never narrows a grant on sign-in: the wider grant is kept while it still refreshes', async () => {
    const t = withEve();
    t.eve.codes.set('c1', eveTokens(1001, 'h1', 'a1', 'r1', t.clock.now() + 3_600_000, WIDE));
    t.eve.codes.set('c2', eveTokens(1001, 'h1', 'a2', 'r2', t.clock.now() + 3_600_000, BASE));
    await link(t, 'acc-a', 'c1');

    const signedIn = await signIn(t, 'c2');
    // Sign-in cannot know the character before EVE's page, so it asks for the required scopes.
    expect(signedIn.url).not.toContain(WALLET);
    expect(signedIn.accountId).toBe('acc-a');
    expect(t.eve.refreshes).toBe(1);
    const tokens = t.characters.tokens.get(1001);
    expect(tokens).toMatchObject({ refreshToken: 'r1+', scopes: WIDE });
    expect(tokens?.droppedScopes).toBeUndefined();
    const dto = toCharacterDto((await t.characters.findById(1001))!, tokens!.scopes);
    expect(dto.extras).toEqual(['wallet', 'jumps']);
    expect(dto.droppedExtras).toBeUndefined();

    // Nothing to keep: the new token is stored as it came, without asking EVE again.
    t.eve.codes.set('c3', eveTokens(1001, 'h1', 'a3', 'r3', t.clock.now() + 3_600_000, WIDE));
    await signIn(t, 'c3');
    expect(t.eve.refreshes).toBe(1);
    expect(t.characters.tokens.get(1001)).toMatchObject({ refreshToken: 'r3', scopes: WIDE });
  });

  it('records what a sign-in lost when EVE refuses the earlier grant, until a link asks again', async () => {
    const t = withEve();
    t.eve.codes.set('c1', eveTokens(1001, 'h1', 'a1', 'r1', t.clock.now() + 3_600_000, WIDE));
    t.eve.codes.set('c2', eveTokens(1001, 'h1', 'a2', 'r2', t.clock.now() + 30_000, BASE));
    await link(t, 'acc-a', 'c1');

    t.eve.rejectRefresh = true;
    await signIn(t, 'c2');
    const lost = t.characters.tokens.get(1001);
    expect(lost).toMatchObject({
      refreshToken: 'r2',
      scopes: BASE,
      droppedScopes: [WALLET, SKILLS_SCOPE],
    });
    expect((await t.characters.findById(1001))?.tokenValid).toBe(true);
    expect(await t.characters.droppedScopesOf([1001])).toEqual(new Map([[1001, [WALLET, SKILLS_SCOPE]]]));
    const dto = toCharacterDto((await t.characters.findById(1001))!, lost!.scopes, lost!.droppedScopes);
    expect(dto.extras).toEqual([]);
    expect(dto.droppedExtras).toEqual(['wallet', 'jumps']);

    // A refresh keeps the record.
    t.eve.rejectRefresh = false;
    expect(await t.service.accessToken(1001)).toBe('access-2');
    expect(t.characters.tokens.get(1001)).toMatchObject({
      scopes: BASE,
      droppedScopes: [WALLET, SKILLS_SCOPE],
    });

    // Linking again with the extras brings them back and clears the record.
    const all = [...WIDE, FATIGUE_SCOPE];
    t.eve.codes.set('c3', eveTokens(1001, 'h1', 'a3', 'r3', t.clock.now() + 3_600_000, all));
    await link(t, 'acc-a', 'c3');
    expect(t.characters.tokens.get(1001)?.droppedScopes).toBeUndefined();
    expect(await t.characters.droppedScopesOf([1001])).toEqual(new Map());

    // Revoking optional access is a link without them: that one narrows, as asked.
    t.eve.codes.set('c4', eveTokens(1001, 'h1', 'a4', 'r4', t.clock.now() + 3_600_000, BASE));
    await link(t, 'acc-a', 'c4');
    expect(t.characters.tokens.get(1001)).toMatchObject({ refreshToken: 'r4', scopes: BASE });
    expect(t.characters.tokens.get(1001)?.droppedScopes).toBeUndefined();
  });

  it('keeps a working grant when EVE cannot be asked during sign-in, not an expired one', async () => {
    const t = withEve();
    t.eve.codes.set('c1', eveTokens(1001, 'h1', 'a1', 'r1', t.clock.now() + 3_600_000, WIDE));
    t.eve.codes.set('c2', eveTokens(1001, 'h1', 'a2', 'r2', t.clock.now() + 3_600_000, BASE));
    await link(t, 'acc-a', 'c1');

    t.eve.refreshError = new Error('ECONNRESET');
    await signIn(t, 'c2');
    expect(t.characters.tokens.get(1001)).toMatchObject({ refreshToken: 'r1', scopes: WIDE });

    // A grant given up as expired is not kept on a guess: the new token, with what it lacks.
    await t.characters.updateState(1001, 'acc-a', { tokenValid: false, updatedAt: t.clock.now() });
    await signIn(t, 'c2');
    expect(t.characters.tokens.get(1001)).toMatchObject({
      refreshToken: 'r2',
      scopes: BASE,
      droppedScopes: [WALLET, SKILLS_SCOPE],
    });
    expect((await t.characters.findById(1001))?.tokenValid).toBe(true);
  });

  it('starts afresh when a sold character signs in', async () => {
    const t = withEve();
    t.eve.codes.set('c1', eveTokens(1001, 'h1', 'a1', 'r1', t.clock.now() + 3_600_000, WIDE));
    t.eve.codes.set('c2', eveTokens(1001, 'h2', 'a2', 'r2', t.clock.now() + 3_600_000, BASE));
    await link(t, 'acc-a', 'c1');
    const signedIn = await signIn(t, 'c2');
    expect(signedIn.accountId).toBe('acc-new');
    expect(t.eve.refreshes).toBe(0);
    expect(t.characters.tokens.get(1001)).toMatchObject({ refreshToken: 'r2', scopes: BASE });
    expect(t.characters.tokens.get(1001)?.droppedScopes).toBeUndefined();
  });

  it('links a character with its affiliation and encrypted-at-rest tokens', async () => {
    const t = withEve();
    t.eve.codes.set('c1', eveTokens(1001, 'h1', 'a1', 'r1', t.clock.now() + 1_200_000));
    t.eve.affiliations.set(1001, { corporationId: 5, allianceId: 6 });

    const { url } = await t.service.startLink(actorOf('acc-a'), '/');
    expect(url).toContain('esi-location.read_location.v1');
    const { character, returnTo } = await link(t, 'acc-a', 'c1');
    expect(returnTo).toBe('/settings');
    expect(character).toMatchObject({ id: 1001, accountId: 'acc-a', corporationId: 5, allianceId: 6 });
    expect(t.characters.tokens.get(1001)).toMatchObject({ accessToken: 'a1', refreshToken: 'r1' });
    expect(await t.service.accessToken(1001)).toBe('a1');
    expect(await t.service.character(1001)).toEqual({ name: 'Pilot 1001', accountId: 'acc-a' });
  });

  it('refuses a character held by another account unless it changed EVE owner', async () => {
    const t = withEve();
    t.eve.codes.set('c1', eveTokens(1001, 'h1'));
    t.eve.codes.set('c2', eveTokens(1001, 'h2'));
    await link(t, 'acc-a', 'c1');
    await expect(link(t, 'acc-b', 'c1')).rejects.toMatchObject({ code: 'conflict' });
    expect((await link(t, 'acc-b', 'c2')).character.accountId).toBe('acc-b');
  });

  it('refuses a callback for another account or without sign-in', async () => {
    const t = withEve();
    const { pending } = await t.service.startLink(actorOf('acc-a'), '/');
    await expect(
      t.service.completeLink(actorOf('acc-b'), { code: 'c', state: pending.state, pending }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(t.service.startLink(null, '/')).rejects.toMatchObject({ code: 'unauthenticated' });
  });

  it('refreshes expiring tokens once for concurrent callers and gives up after repeated refusals', async () => {
    const t = withEve();
    t.eve.codes.set('c1', eveTokens(1001, 'h1', 'a1', 'r1', t.clock.now() + 30_000));
    await link(t, 'acc-a', 'c1');

    const [x, y] = await Promise.all([t.service.accessToken(1001), t.service.accessToken(1001)]);
    expect([x, y]).toEqual(['access-1', 'access-1']);
    expect(t.eve.refreshes).toBe(1);
    expect(t.characters.tokens.get(1001)?.refreshToken).toBe('r1+');

    t.clock.set(Date.UTC(2027, 0, 1));
    t.eve.rejectRefresh = true;
    // One refusal is not the end: EVE refuses now and then.
    expect(await t.service.accessToken(1001)).toBeNull();
    expect((await t.characters.findById(1001))?.tokenValid).toBe(true);
    // Refusals far apart start counting again.
    t.clock.set(Date.UTC(2027, 0, 1) + 3 * 60 * 60 * 1000);
    expect(await t.service.accessToken(1001)).toBeNull();
    expect(await t.service.accessToken(1001)).toBeNull();
    expect((await t.characters.findById(1001))?.tokenValid).toBe(true);
    // The third within two hours gives the token up.
    expect(await t.service.accessToken(1001)).toBeNull();
    expect((await t.characters.findById(1001))?.tokenValid).toBe(false);
    expect(await t.service.accessToken(1001)).toBeNull();
    expect(t.eve.refreshes).toBe(5);
  });

  it('keeps a token after a refusal followed by a successful refresh', async () => {
    const t = withEve();
    t.eve.codes.set('c1', eveTokens(1001, 'h1', 'a1', 'r1', t.clock.now() + 30_000));
    await link(t, 'acc-a', 'c1');
    t.clock.set(Date.UTC(2027, 0, 1));
    t.eve.rejectRefresh = true;
    expect(await t.service.accessToken(1001)).toBeNull();
    expect(await t.service.accessToken(1001)).toBeNull();
    t.eve.rejectRefresh = false;
    expect(await t.service.accessToken(1001)).not.toBeNull();
    t.clock.set(Date.UTC(2028, 0, 1));
    t.eve.rejectRefresh = true;
    expect(await t.service.accessToken(1001)).toBeNull();
    expect((await t.characters.findById(1001))?.tokenValid).toBe(true);
  });

  it('unlinks only own characters', async () => {
    const t = withEve();
    t.eve.codes.set('c1', eveTokens(1001, 'h1'));
    await link(t, 'acc-a', 'c1');
    await expect(t.service.unlink(actorOf('acc-b'), 1001)).rejects.toMatchObject({ code: 'not_found' });
    await t.service.unlink(actorOf('acc-a'), 1001);
    expect(await t.characters.findById(1001)).toBeNull();
    expect(t.characters.tokens.size).toBe(0);
    expect(t.events.events.map((e) => [e.type, e.data])).toEqual([
      // Linking: the account may now match rules on the character, its corporation or alliance.
      ['access.account_changed', { accountId: 'acc-a' }],
      ['character.unlinked', { characterId: 1001 }],
      ['access.account_changed', { accountId: 'acc-a' }],
    ]);
  });

  it('tells the former owner when a sold character is claimed', async () => {
    const t = withEve();
    t.eve.codes.set('c1', eveTokens(1001, 'h1'));
    t.eve.codes.set('c2', eveTokens(1001, 'h2'));
    await link(t, 'acc-a', 'c1');
    await link(t, 'acc-b', 'c2');
    expect(t.events.events.map((e) => [e.type, e.data])).toEqual([
      ['access.account_changed', { accountId: 'acc-a' }],
      ['character.unlinked', { characterId: 1001 }],
      ['access.account_changed', { accountId: 'acc-a' }],
      ['access.account_changed', { accountId: 'acc-b' }],
    ]);
  });

  it('never brings back or hands back a character that changed hands during a refresh', async () => {
    const t = withEve();
    t.eve.codes.set('c1', eveTokens(1001, 'h1', 'a1', 'r1', t.clock.now() + 30_000));
    t.eve.codes.set('c2', eveTokens(1001, 'h2', 'b1', 'rb', t.clock.now() + 30_000));
    await link(t, 'acc-a', 'c1');
    let release = () => {};
    t.eve.hold = new Promise((resolve) => (release = resolve));

    // Unlinked while the refresh runs: it stays unlinked and keeps no tokens.
    const unlinked = t.service.accessToken(1001);
    await t.service.unlink(actorOf('acc-a'), 1001);
    release();
    expect(await unlinked).toBeNull();
    expect(await t.characters.findById(1001)).toBeNull();
    expect(t.characters.tokens.size).toBe(0);

    // Claimed by a buyer while the seller's refresh runs: the buyer keeps it and their tokens.
    await link(t, 'acc-a', 'c1');
    t.eve.hold = new Promise((resolve) => (release = resolve));
    const claimed = t.service.accessToken(1001);
    await link(t, 'acc-b', 'c2');
    release();
    expect(await claimed).toBeNull();
    expect((await t.characters.findById(1001))?.accountId).toBe('acc-b');
    expect(t.characters.tokens.get(1001)?.refreshToken).toBe('rb');
  });

  it('publishes a corporation or alliance change seen on refresh', async () => {
    const t = withEve();
    t.eve.codes.set('c1', eveTokens(1001, 'h1', 'a1', 'r1', t.clock.now() + 30_000));
    t.eve.affiliations.set(1001, { corporationId: 5, allianceId: null });
    await link(t, 'acc-a', 'c1');
    t.eve.affiliations.set(1001, { corporationId: 7, allianceId: 8 });
    expect(await t.service.accessToken(1001)).toBe('access-1');
    expect(await t.characters.findById(1001)).toMatchObject({ corporationId: 7, allianceId: 8 });
    expect(t.events.events.map((e) => [e.type, e.data])).toEqual([
      ['access.account_changed', { accountId: 'acc-a' }],
      ['access.account_changed', { accountId: 'acc-a' }],
    ]);
  });
});
