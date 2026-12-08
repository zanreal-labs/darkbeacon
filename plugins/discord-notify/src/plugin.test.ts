import { afterEach, expect, it } from 'vitest';
import { describeEachDialect } from '@darkbeacon/db/testing';
import type {
  ConnectionDto,
  DiscordNotifyStateDto,
  DomainEvent,
  DurableConsumer,
  MapSystemDto,
  PluginContext,
  PluginConfigChange,
  PluginHttpRequest,
  PluginHttpResponse,
  PluginRoute,
  UniverseSystemDto,
} from '@darkbeacon/plugin-sdk';
import { up } from './migrations/0001_init.js';
import { up as upMentions } from './migrations/0002_user_mentions.js';
import { up as upPublicBot } from './migrations/0003_public_bot.js';
import { DiscordNotify, VERIFY_EVERY_MS } from './server.js';

const HOOK = 'https://discord.com/api/webhooks/123/abcdefghijklmnopqrstuvwxyz';
const ALL = {
  connections: true,
  eol: true,
  danger: true,
  kills: true,
  pings: true,
  wayHome: true,
  arrivals: true,
  routeWatches: true,
  alerts: true,
  structures: true,
  routes: true,
};

const UNIVERSE: Record<number, Partial<UniverseSystemDto>> = {
  31000001: { name: 'J100001', whClass: 3 },
  31000002: { name: 'J100002', whClass: 5 },
  30002537: { name: 'Amamake', whClass: 8 },
};
const universe = (id: number) => (UNIVERSE[id] ? ({ id, ...UNIVERSE[id] } as UniverseSystemDto) : null);

const system = (solarSystemId: number, extra: Partial<MapSystemDto> = {}) =>
  ({
    mapId: 'm1',
    solarSystemId,
    status: 'unknown',
    visible: true,
    customName: null,
    temporaryName: null,
    description: '',
    ...extra,
  }) as MapSystemDto;

const connection = (id: string, source: number, target: number, extra: Partial<ConnectionDto> = {}) =>
  ({
    id,
    mapId: 'm1',
    source,
    target,
    type: 'wormhole',
    timeStatus: 'normal',
    massStatus: 'fresh',
    shipSize: 'large',
    dangerous: false,
    bubbled: 'none',
    ...extra,
  }) as ConnectionDto;

describeEachDialect('discord-notify plugin', (t) => {
  let app: DiscordNotify | null = null;
  afterEach(async () => {
    await app?.stop();
    app = null;
  });

  async function setup() {
    await up(t.db.db());
    await upMentions(t.db.db());
    await upPublicBot(t.db.db());
    let now = Date.UTC(2026, 9, 12, 12, 0);
    const posts: Array<Record<string, unknown>> = [];
    const botPosts: Array<{ channelId: string; guildId?: string; body: Record<string, unknown> }> = [];
    // The public bot: on these servers, and these accounts' Discord users may configure these
    // channels (`<account>:<guild>:<channel>`).
    const discordSide = {
      present: new Set(['500']),
      members: new Set(['a:500']),
      allowed: new Set(['a:500:601', 'a:500:602']),
      channels: new Map([
        ['601', 'alerts'],
        ['602', 'kills'],
        ['603', 'staff'],
      ]),
      linked: new Set(['a']),
    };
    let answer = () => new Response(JSON.stringify({ id: 'm' }), { status: 200 });
    const fetchFn = async (url: string, init?: RequestInit) => {
      if (url === HOOK && !init?.method)
        return new Response(JSON.stringify({ name: 'Alerts' }), { status: 200 });
      if (url === `${HOOK}?wait=true`) {
        posts.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return answer();
      }
      if (url.endsWith('/universe/names')) {
        return new Response(JSON.stringify([{ id: 2112000001, name: 'Ayla Vex' }]), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    };
    const consumers: DurableConsumer[] = [];
    const routes: PluginRoute[] = [];
    const audits: PluginConfigChange[] = [];
    const deliveries: string[] = [];
    const systems = [system(31000001, { status: 'home' }), system(31000002), system(30002537)];
    const connections = [connection('c1', 31000001, 30002537)];
    const ctx = {
      plugin: { id: 'discord-notify', version: '2.0.0' },
      instance: { publicUrl: 'https://beacon.example' },
      secrets: { seal: (s: string) => `sealed:${s}`, open: (s: string) => s.replace(/^sealed:/, '') },
      ports: {
        maps: {
          getMap: async (id: string) => (id === 'm1' ? { id, slug: 'home-chain', name: 'Home chain' } : null),
          listSystems: async () => systems,
          listConnections: async () => connections,
        },
        universe: { getSystem: universe, searchSystems: () => [] },
        db: {
          dialect: t.dialect,
          db: () => t.db.db(),
          transaction: <T>(work: () => Promise<T>) => t.db.transaction(work),
        },
        discord: {
          available: async () => true,
          channelLabel: async (guildId: string, channelId: string) =>
            guildId === '500' && channelId === '601' ? '#alerts on Hard Knocks' : null,
          send: async (channelId: string, body: Record<string, unknown>) =>
            void botPosts.push({ channelId, body }),
          sendTo: async (guildId: string, channelId: string, body: Record<string, unknown>) =>
            void botPosts.push({ channelId, guildId, body }),
          userOf: async (accountId: string) => (accountId === 'pilot' ? '777000111' : null),
          guildPresent: async (guildId: string) => discordSide.present.has(guildId),
          bindableGuilds: async (accountId: string) =>
            discordSide.linked.has(accountId)
              ? [...discordSide.present]
                  .filter((g) => discordSide.members.has(`${accountId}:${g}`))
                  .map((id) => ({ id, name: 'Hard Knocks', iconUrl: null, manage: 'channels' as const }))
              : null,
          bindableChannels: async (accountId: string, guildId: string) =>
            discordSide.linked.has(accountId)
              ? [...discordSide.channels]
                  .filter(([id]) => discordSide.allowed.has(`${accountId}:${guildId}:${id}`))
                  .map(([id, name]) => ({ id, name, kind: 'text' as const, category: null }))
              : null,
          checkBind: async (accountId: string, guildId: string, channelId: string) => {
            if (!discordSide.linked.has(accountId))
              return { ok: false, reason: 'not-linked', message: 'Connect your Discord account first' };
            if (!discordSide.present.has(guildId))
              return { ok: false, reason: 'bot-not-in-guild', message: 'Darkbeacon is not on that server' };
            if (!discordSide.members.has(`${accountId}:${guildId}`))
              return { ok: false, reason: 'not-member', message: 'Your Discord account is not a member' };
            const name = discordSide.channels.get(channelId);
            if (!name) return { ok: false, reason: 'unknown-channel', message: 'That channel is not there' };
            if (!discordSide.allowed.has(`${accountId}:${guildId}:${channelId}`))
              return { ok: false, reason: 'forbidden', message: 'You need Manage Channels there' };
            return { ok: true, guildName: 'Hard Knocks', channelLabel: `#${name} on Hard Knocks` };
          },
          installUrl: async ({ mapSlug }: { mapSlug: string }) =>
            `https://discord.com/oauth2/authorize?client_id=7001&state=${mapSlug}`,
        },
        clock: { now: () => now },
      },
      consume: (c: DurableConsumer) => {
        consumers.push(c);
        return () => undefined;
      },
      http: { route: (r: PluginRoute) => routes.push(r) },
      audit: {
        configChanged: async (_r: PluginHttpRequest, change: PluginConfigChange) => void audits.push(change),
      },
      provide: () => undefined,
      settings: { get: async () => ({ username: 'Darkbeacon' }), forMap: async () => ({}) },
      logger: { debug() {}, info() {}, warn() {}, error() {} },
      metrics: { delivery: (channel: string, outcome: string) => deliveries.push(`${channel}:${outcome}`) },
    } as unknown as PluginContext<'maps' | 'universe' | 'db' | 'discord' | 'clock'>;

    app = new DiscordNotify(ctx, { fetch: fetchFn as typeof fetch, tickMs: 3_600_000 });
    app.start();
    const call = async (
      method: string,
      suffix: string,
      body?: unknown,
      mapRole: string | null = 'admin',
      extra: { accountId?: string; params?: Record<string, string>; query?: Record<string, string> } = {},
    ) => {
      const route = routes.find((r) => r.method === method && r.path === `/maps/:mapId${suffix}`)!;
      return (await route.handler({
        method,
        params: { mapId: 'm1', ...extra.params },
        query: extra.query ?? {},
        body,
        accountId: extra.accountId ?? 'a',
        mapRole,
      } as PluginHttpRequest)) as PluginHttpResponse & { body: unknown };
    };
    const state = async () => (await call('GET', '')).body as DiscordNotifyStateDto;
    let seq = 0;
    const emit = (type: string, data: unknown, at = now) =>
      t.db.transaction(() =>
        consumers[0]!.handle({
          id: `e${++seq}`,
          seq,
          stream: 'map:m1',
          type,
          occurredAt: at,
          actor: { kind: 'system', id: 't' },
          data,
          v: 1,
        } as DomainEvent),
      );
    return {
      app: app!,
      posts,
      botPosts,
      discordSide,
      call,
      state,
      emit,
      audits,
      deliveries,
      systems,
      connections,
      now: () => now,
      setAnswer: (fn: () => Response) => (answer = fn),
      advance: (ms: number) => (now += ms),
    };
  }

  it('is managed by map admins and keeps the webhook URL secret', async () => {
    const s = await setup();
    expect((await s.call('GET', '', undefined, 'member')).status).toBe(403);
    expect((await s.call('GET', '', undefined, null)).status).toBe(404);
    expect(await s.state()).toMatchObject({ enabled: true, target: null, bot: true, status: { pending: 0 } });

    expect(
      (await s.call('PUT', '', { target: { kind: 'webhook', url: 'https://example.com/x' } })).status,
    ).toBe(400);
    const saved = await s.call('PUT', '', { target: { kind: 'webhook', url: HOOK } });
    expect((saved.body as DiscordNotifyStateDto).target).toEqual({
      kind: 'webhook',
      label: 'Webhook “Alerts”',
      guildId: null,
      channelId: null,
    });
    expect(JSON.stringify(saved.body)).not.toContain('abcdefghijklmnop');
    // The change is audited (the host keeps only a fingerprint of `webhookUrl`).
    expect(s.audits).toHaveLength(1);
    expect(s.audits[0]).toMatchObject({
      mapId: 'm1',
      before: null,
      after: { channel: 'Webhook “Alerts”', webhookUrl: HOOK },
    });

    // A bot channel is checked against what the bot sees.
    expect(
      (await s.call('PUT', '', { target: { kind: 'channel', guildId: '500', channelId: '999' } })).status,
    ).toBe(400);
    const channel = await s.call('PUT', '', {
      target: { kind: 'channel', guildId: '500', channelId: '601' },
    });
    expect((channel.body as DiscordNotifyStateDto).target?.label).toBe('#alerts on Hard Knocks');

    const test = await s.call('POST', '/test');
    expect(test.body).toEqual({ ok: true, error: null });
    expect(s.botPosts).toHaveLength(1);
    expect((await s.state()).status.lastSentAt).toBe(s.now());
  });

  it('turns map events into batched embeds, with mentions only for urgent kinds', async () => {
    const s = await setup();
    // Nothing is kept before a channel is connected.
    await s.emit('connection.added', connection('c0', 31000001, 31000002));
    await s.call('PUT', '', {
      target: { kind: 'webhook', url: HOOK },
      kinds: ALL,
      mention: { kind: 'here', roleId: null, kinds: ['eol'] },
    });
    expect((await s.state()).status.pending).toBe(0);

    await s.emit('connection.added', connection('c2', 31000001, 30002537));
    await s.emit('connection.updated', connection('c2', 31000001, 30002537, { timeStatus: 'eol' }));
    // The same state again says nothing new.
    await s.emit('connection.updated', connection('c2', 31000001, 30002537, { timeStatus: 'eol' }));
    await s.emit('character.jumped', { characterId: 2112000001, from: 30000142, to: 31000002 });
    // Moving inside the chain is not an arrival.
    await s.emit('character.jumped', { characterId: 2112000001, from: 31000002, to: 31000001 });
    // Read long after it happened (the plugin was off): not posted.
    await s.emit(
      'ping.created',
      { id: 'p', solarSystemId: 31000001, message: 'old', createdBy: 'a', createdAt: 0 },
      0,
    );
    expect((await s.state()).status.pending).toBe(3);

    // Inside the batch window nothing goes out; after it, one message with every embed.
    await s.app.flush();
    expect(s.posts).toHaveLength(0);
    s.advance(10_000);
    await s.app.flush();
    expect(s.posts).toHaveLength(1);
    const [post] = s.posts;
    expect(post).toMatchObject({
      username: 'Darkbeacon',
      content: '@here',
      allowed_mentions: { parse: ['everyone'] },
    });
    expect((post!.embeds as Array<{ title: string; url: string }>).map((e) => e.title)).toEqual([
      'New exit to Amamake (LS)',
      'End of life: J100001 (C3) ↔ Amamake (LS)',
      'Ayla Vex entered the chain',
    ]);
    expect((post!.embeds as Array<{ url: string }>)[0]!.url).toBe(
      'https://beacon.example/m/home-chain?system=30002537',
    );
    expect(await s.state()).toMatchObject({ status: { pending: 0, lastSentAt: s.now(), lastError: null } });
  });

  it('retries failed posts, waits out rate limits and reports the last error', async () => {
    const s = await setup();
    await s.call('PUT', '', { target: { kind: 'webhook', url: HOOK } });
    await s.emit('ping.created', {
      id: 'p',
      solarSystemId: 31000001,
      message: 'Form up',
      createdBy: 'a',
      createdAt: 0,
    });
    s.setAnswer(() => new Response(JSON.stringify({ retry_after: 2.5 }), { status: 429 }));
    s.advance(10_000);
    await s.app.flush();
    expect((await s.state()).status).toMatchObject({ pending: 1, lastError: null });

    s.setAnswer(() => new Response(JSON.stringify({ message: 'Oops' }), { status: 500 }));
    s.advance(3_000);
    await s.app.flush();
    expect((await s.state()).status).toMatchObject({ pending: 1, lastError: 'Discord answered 500: Oops' });

    s.setAnswer(() => new Response(JSON.stringify({ id: 'm' }), { status: 200 }));
    s.advance(10_000);
    await s.app.flush();
    expect(s.posts).toHaveLength(3);
    expect((await s.state()).status.pending).toBe(0);
    expect(s.deliveries).toEqual(['discord:failed', 'discord:failed', 'discord:ok']);
  });

  it('keeps quiet hours: only urgent kinds, and without mentions', async () => {
    const s = await setup();
    await s.call('PUT', '', {
      target: { kind: 'webhook', url: HOOK },
      kinds: ALL,
      mention: { kind: 'here', roleId: null, kinds: ['pings'] },
      quietHours: { enabled: true, start: '11:00', end: '13:00', timeZone: 'UTC' },
    });
    await s.emit('connection.added', connection('c3', 31000001, 31000002));
    await s.emit('ping.created', {
      id: 'p',
      solarSystemId: 31000001,
      message: 'Form up',
      createdBy: 'a',
      createdAt: 0,
    });
    s.advance(10_000);
    await s.app.flush();
    expect(s.posts).toHaveLength(1);
    expect(s.posts[0]).not.toHaveProperty('content');
    expect((s.posts[0]!.embeds as unknown[]).length).toBe(1);
  });

  it('pings only the pilot whose way-home watch opened, and says quietly when it closes', async () => {
    const s = await setup();
    // Members ask whether their watches reach Discord; viewers set none.
    expect((await s.call('GET', '/route-watches', undefined, 'member')).body).toEqual({ posting: false });
    expect((await s.call('GET', '/route-watches', undefined, 'viewer')).status).toBe(403);
    await s.call('PUT', '', {
      target: { kind: 'webhook', url: HOOK },
      kinds: ALL,
      mention: { kind: 'here', roleId: null, kinds: ['pings'] },
    });
    expect((await s.call('GET', '/route-watches', undefined, 'member')).body).toEqual({ posting: true });

    const watch = (accountId: string, ownerName: string) => ({
      id: `w-${accountId}`,
      mapId: 'm1',
      accountId,
      ownerName,
      target: { solarSystemId: 30002187, name: 'Amarr', security: 1 },
      maxJumps: 10,
      mode: 'highsec',
      expiresAt: Date.UTC(2026, 9, 13, 12, 0),
      createdAt: 0,
      route: null,
    });
    const route = {
      jumps: 9,
      gates: 6,
      wormholeJumps: 3,
      mouth: { solarSystemId: 30002537, name: 'Amamake', security: 0.66 },
    };
    const home = { solarSystemId: 31000001, name: 'J100001' };
    await s.emit('routes.watch_opened', { watch: watch('pilot', 'Pilot'), route, home, change: 'opened' });
    s.advance(10_000);
    await s.app.flush();
    expect(s.posts).toHaveLength(1);
    expect(s.posts[0]).toMatchObject({
      content: '<@777000111>',
      allowed_mentions: { parse: [], users: ['777000111'] },
    });
    expect(
      (s.posts[0]!.embeds as Array<{ title: string; description: string; url: string }>)[0],
    ).toMatchObject({
      title: 'Way home open: Amarr → J100001',
      description: expect.stringMatching(
        /^\*\*9 jumps\*\* \(6 HS gates to \[Amamake\]\(.+\) \(0\.7\), 3 WH jumps\)\nWatch of Pilot, until 12:00 EVE\.$/,
      ),
      url: 'https://beacon.example/m/home-chain?system=30002537',
    });

    // Back through the same mouth soon after closing, a closed way, a pilot without Discord: no pings.
    await s.emit('routes.watch_closed', { watch: watch('pilot', 'Pilot'), mouth: route.mouth, home });
    await s.emit('routes.watch_opened', { watch: watch('pilot', 'Pilot'), route, home, change: 'again' });
    await s.emit('routes.watch_opened', { watch: watch('alt', 'Alt'), route, home, change: 'opened' });
    s.advance(10_000);
    await s.app.flush();
    expect(s.posts[1]).not.toHaveProperty('content');
    expect(s.posts[1]!.allowed_mentions).toEqual({ parse: [] });
    expect((s.posts[1]!.embeds as Array<{ title: string }>).map((e) => e.title)).toEqual([
      'Way home closed: Amarr → J100001',
      'Way home open again: Amarr → J100001',
      'Way home open: Amarr → J100001',
    ]);

    // Quiet hours: still posted, without the mention.
    await s.call('PUT', '', { quietHours: { enabled: true, start: '11:00', end: '13:00', timeZone: 'UTC' } });
    await s.emit('routes.watch_opened', { watch: watch('pilot', 'Pilot'), route, home, change: 'moved' });
    s.advance(10_000);
    await s.app.flush();
    expect(s.posts).toHaveLength(3);
    expect(s.posts[2]).not.toHaveProperty('content');
    expect((s.posts[2]!.embeds as Array<{ title: string }>)[0]!.title).toBe('New way home: Amarr → J100001');

    // Switched off by the map's admins: nothing.
    await s.call('PUT', '', { kinds: { ...ALL, routeWatches: false } });
    expect((await s.call('GET', '/route-watches', undefined, 'member')).body).toEqual({ posting: false });
    await s.emit('routes.watch_opened', { watch: watch('pilot', 'Pilot'), route, home, change: 'opened' });
    expect((await s.state()).status.pending).toBe(0);
  });

  it('posts the way home after ten quiet minutes, once per change, and forgets a deleted map', async () => {
    const s = await setup();
    await s.call('PUT', '', {
      target: { kind: 'webhook', url: HOOK },
      kinds: { ...ALL, connections: false },
    });
    const hub = (name: string) => ({ solarSystemId: 30000142, name, security: 0.9, kind: 'map', near: null });
    const wayHome = (jumps: number) => ({
      home: { solarSystemId: 31000001, name: 'J100001' },
      routes: [
        {
          hub: hub('Jita'),
          jumps,
          mouth: { solarSystemId: 30002537, name: 'Amamake', security: 0.4 },
          space: 'low',
          viaEveScout: false,
        },
      ],
    });
    await s.emit('routes.way_home_changed', wayHome(7));
    s.advance(5 * 60_000);
    await s.app.digests();
    await s.app.flush();
    expect(s.posts).toHaveLength(0);
    // The chain changes again: the quiet period starts over.
    await s.emit('connection.added', connection('c1', 31000001, 30002537));
    s.advance(6 * 60_000);
    await s.app.digests();
    expect((await s.state()).status.pending).toBe(0);
    s.advance(5 * 60_000);
    await s.app.digests();
    s.advance(10_000);
    await s.app.flush();
    expect((s.posts[0]!.embeds as Array<{ title: string; description: string }>)[0]).toMatchObject({
      title: 'Way home to J100001 (C3)',
      description: expect.stringMatching(/^\*\*Jita\*\*: 7J via \[Amamake\]\(.+\) \(low\/null only\)$/),
    });
    // The same way home again: nothing new to say.
    await s.emit('routes.way_home_changed', wayHome(7));
    s.advance(20 * 60_000);
    await s.app.digests();
    expect((await s.state()).status.pending).toBe(0);
    // The test button posts it anyway.
    expect((await s.call('POST', '/test-way-home')).body).toEqual({ ok: true, error: null });
    expect(s.posts).toHaveLength(2);

    await s.emit('map.removed', { id: 'm1' });
    expect(await s.state()).toMatchObject({ target: null, status: { lastSentAt: null } });
  });
  it("binds only servers and channels the caller's own Discord user may configure", async () => {
    const s = await setup();
    const bind = (channelId: string, extra: { accountId?: string } = {}, mapRole = 'admin') =>
      s.call('PUT', '', { target: { kind: 'channel', guildId: '500', channelId } }, mapRole, extra);

    // Map members are not map admins: they cannot bind anything, nor list the servers.
    expect((await bind('601', {}, 'member')).status).toBe(403);
    expect((await s.call('GET', '/guilds', undefined, 'member')).status).toBe(403);

    // Without a Discord account linked, nothing is offered and nothing binds.
    expect((await s.call('GET', '/guilds', undefined, 'admin', { accountId: 'b' })).body).toEqual({
      linked: false,
      guilds: [],
    });
    const unlinked = await bind('601', { accountId: 'b' });
    expect(unlinked.status).toBe(400);
    expect(JSON.stringify(unlinked.body)).toContain('Connect your Discord account first');

    // Only servers the caller is on, and there only channels they may manage.
    expect((await s.call('GET', '/guilds')).body).toEqual({
      linked: true,
      guilds: [{ id: '500', name: 'Hard Knocks', iconUrl: null, manage: 'channels' }],
    });
    const channels = await s.call('GET', '/guilds/:guildId/channels', undefined, 'admin', {
      params: { guildId: '500' },
    });
    expect((channels.body as Array<{ id: string }>).map((c) => c.id)).toEqual(['601', '602']);
    const forbidden = await bind('603');
    expect(forbidden.status).toBe(400);
    expect(JSON.stringify(forbidden.body)).toContain('Manage Channels');
    const otherServer = await s.call('PUT', '', {
      target: { kind: 'channel', guildId: '700', channelId: '701' },
    });
    expect(otherServer.status).toBe(400);

    const bound = await bind('601');
    expect(bound.status).toBe(200);
    expect(bound.body).toMatchObject({
      target: { kind: 'channel', label: '#alerts on Hard Knocks', guildId: '500', channelId: '601' },
      guild: { id: '500', name: 'Hard Knocks', present: true },
      installUrl: 'https://discord.com/oauth2/authorize?client_id=7001&state=home-chain',
      status: { blocked: null },
    });
  });

  it('checks the binding again before posting and holds posting up while it fails', async () => {
    const s = await setup();
    await s.call('PUT', '', { target: { kind: 'channel', guildId: '500', channelId: '601' }, kinds: ALL });
    const ping = { id: 'p', solarSystemId: 31000001, message: 'Form up', createdBy: 'a', createdAt: 0 };

    // Whoever connected it lost Manage Channels: the test send asks Discord again and refuses.
    s.discordSide.allowed.delete('a:500:601');
    const refused = await s.call('POST', '/test');
    expect(refused.body).toMatchObject({
      ok: false,
      error: expect.stringContaining('may no longer configure'),
    });
    expect(s.botPosts).toHaveLength(0);
    expect((await s.state()).status.blocked).toContain('may no longer configure');
    await s.emit('ping.created', { ...ping, createdAt: s.now() });
    s.advance(10_000);
    await s.app.flush();
    expect(s.botPosts).toHaveLength(0);

    // Allowed again: after a minute it is looked at again and posting goes on.
    s.discordSide.allowed.add('a:500:601');
    s.advance(60_000);
    await s.emit('ping.created', { ...ping, id: 'p2', createdAt: s.now() });
    s.advance(10_000);
    await s.app.flush();
    expect(s.botPosts).toHaveLength(1);
    expect(s.botPosts[0]).toMatchObject({ channelId: '601', guildId: '500' });
    expect((await s.state()).status.blocked).toBeNull();

    // The bot removed from the server: the map shows it and stops sending.
    s.discordSide.present.delete('500');
    s.advance(VERIFY_EVERY_MS);
    await s.emit('ping.created', { ...ping, id: 'p3', createdAt: s.now() });
    s.advance(10_000);
    await s.app.flush();
    expect(s.botPosts).toHaveLength(1);
    const state = await s.state();
    expect(state.guild).toMatchObject({ id: '500', present: false });
    expect(state.status.blocked).toContain('removed from Hard Knocks');
    expect(state.status.pending).toBe(0);
  });

  it('posts what the bell keeps: strategic alerts urgent, peacetime ones not', async () => {
    const s = await setup();
    await s.call('PUT', '', {
      target: { kind: 'channel', guildId: '500', channelId: '601' },
      kinds: ALL,
      mention: { kind: 'role', roleId: '42', kinds: ['alerts', 'structures'] },
    });
    const raised = (over: Record<string, unknown>) => ({
      id: `n${Math.random()}`,
      mapId: 'm1',
      kind: 'alert',
      severity: 'danger',
      title: 'Hostiles',
      body: 'Loki on the hole',
      url: null,
      author: 'Ayla Vex',
      solarSystemId: 31000001,
      createdAt: s.now(),
      ...over,
    });
    await s.emit('notification.raised', raised({ level: 'strategic', title: 'Form up' }));
    s.advance(10_000);
    await s.app.flush();
    expect(s.botPosts).toHaveLength(1);
    expect(s.botPosts[0]!.body).toMatchObject({
      content: '<@&42>',
      allowed_mentions: { parse: [], roles: ['42'] },
      embeds: [
        { title: 'Strategic: Form up', fields: [{ name: 'System' }, { name: 'From', value: 'Ayla Vex' }] },
      ],
    });

    await s.emit(
      'notification.raised',
      raised({ level: 'peacetime', severity: 'info', title: 'Ratting in J100001' }),
    );
    s.advance(10_000);
    await s.app.flush();
    expect(s.botPosts).toHaveLength(2);
    expect(s.botPosts[1]!.body.content).toBeUndefined();

    // Structures: an attack mentions, fuel for under a week does not.
    await s.emit(
      'notification.raised',
      raised({ kind: 'structure', title: 'Fortizar: Reinforced', author: null }),
    );
    await s.emit(
      'notification.raised',
      raised({
        kind: 'structure',
        severity: 'warning',
        title: 'Fortizar: Fuel for under a week',
        author: null,
      }),
    );
    s.advance(10_000);
    await s.app.flush();
    expect(s.botPosts).toHaveLength(3);
    expect(s.botPosts[2]!.body).toMatchObject({
      content: '<@&42>',
      embeds: [{ title: 'Fortizar: Reinforced' }, { title: 'Fortizar: Fuel for under a week' }],
    });

    // Quiet hours: the strategic one comes through without a mention, the peacetime one waits.
    await s.call('PUT', '', { quietHours: { enabled: true, start: '00:00', end: '23:59', timeZone: 'UTC' } });
    await s.emit('notification.raised', raised({ level: 'peacetime', severity: 'info', title: 'Quiet' }));
    await s.emit('notification.raised', raised({ level: 'strategic', title: 'Loud' }));
    s.advance(10_000);
    await s.app.flush();
    expect(s.botPosts).toHaveLength(4);
    expect(s.botPosts[3]!.body).toMatchObject({ embeds: [{ title: 'Strategic: Loud' }] });
    expect(s.botPosts[3]!.body.content).toBeUndefined();

    // A kind switched off is not posted; route alerts are their own kind.
    await s.call('PUT', '', {
      quietHours: { enabled: false, start: '00:00', end: '23:59', timeZone: 'UTC' },
    });
    await s.call('PUT', '', { kinds: { routes: false } });
    await s.emit(
      'notification.raised',
      raised({ kind: 'route', severity: 'warning', title: 'Way out closed' }),
    );
    expect((await s.state()).status.pending).toBe(0);
  });

  it('sends each kind to its own channel on the server, and queues the same news once', async () => {
    const s = await setup();
    await s.call('PUT', '', { target: { kind: 'channel', guildId: '500', channelId: '601' }, kinds: ALL });

    // A channel per kind is checked like the connected one; the connected one itself is no change.
    expect((await s.call('PUT', '', { channels: { kills: '603' } })).status).toBe(400);
    const saved = await s.call('PUT', '', { channels: { kills: '602', pings: '601' } });
    expect(saved.body).toMatchObject({
      channels: { kills: '602' },
      channelLabels: { kills: '#kills on Hard Knocks' },
    });
    expect((saved.body as DiscordNotifyStateDto).channels).not.toHaveProperty('pings');

    const kill = {
      id: 1234,
      solarSystemId: 31000002,
      time: s.now(),
      value: 250_000_000,
      npc: false,
      solo: false,
      victim: {
        character: { id: 1, name: 'Victim', ticker: null },
        corporation: null,
        alliance: null,
        ship: { id: 2, name: 'Loki', ticker: null },
      },
      finalBlow: null,
      attackerCount: 4,
      attackers: [],
    };
    await s.emit('kill.reported', kill);
    // The same kill reported again is queued once.
    await s.emit('kill.reported', kill);
    await s.emit('ping.created', {
      id: 'p',
      solarSystemId: 31000001,
      message: 'Here',
      createdBy: 'a',
      createdAt: s.now(),
    });
    expect((await s.state()).status.pending).toBe(2);
    s.advance(10_000);
    await s.app.flush();
    expect(s.botPosts.map((p) => p.channelId).sort()).toEqual(['601', '602']);
    const killPost = s.botPosts.find((p) => p.channelId === '602')!;
    expect(killPost.body).toMatchObject({ embeds: [{ title: expect.stringContaining('Kill in') }] });

    // Sending a kind back to the connected channel; a webhook has no channels per kind.
    await s.call('PUT', '', { channels: { kills: null } });
    expect((await s.state()).channels).toEqual({});
    await s.call('PUT', '', { target: { kind: 'webhook', url: HOOK } });
    expect((await s.call('PUT', '', { channels: { kills: '602' } })).status).toBe(400);
  });
});
