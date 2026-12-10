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
import { up as upDestinations } from './migrations/0004_destinations.js';
import { COLORS, WAY_HOME_NEW_POST_JUMPS } from './describe.js';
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
  strategic: true,
  peacetime: true,
};
const NOBODY = { here: false, everyone: false, roles: [] as string[] };

const UNIVERSE: Record<number, Partial<UniverseSystemDto>> = {
  31000001: { name: 'J100001', whClass: 3 },
  31000002: { name: 'J100002', whClass: 5 },
  30002537: { name: 'Amamake', whClass: 8 },
  30000142: { name: 'Jita', whClass: 7 },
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
    await upDestinations(t.db.db());
    let now = Date.UTC(2026, 9, 12, 12, 0);
    const posts: Array<Record<string, unknown>> = [];
    const botPosts: Array<{
      id: string;
      channelId: string;
      guildId?: string;
      body: Record<string, unknown>;
    }> = [];
    /** Edits of messages: the bot's by channel, a webhook's as `webhook`; ids of deleted messages. */
    const edits: Array<{ channelId: string; messageId: string; body: Record<string, unknown> }> = [];
    const deleted = new Set<string>();
    /** Direct messages the bot sent, and the Discord users who take none. */
    const dms: Array<{ userId: string; body: Record<string, unknown> }> = [];
    const dmClosed = new Set<string>();
    const warnings: string[] = [];
    // The public bot: on these servers, and these accounts' Discord users may configure these
    // channels (`<account>:<guild>:<channel>`).
    const discordSide = {
      present: new Set(['500']),
      members: new Set(['a:500']),
      allowed: new Set(['a:500:601', 'a:500:602']),
      /** Channels by id: their name and the server they are on. */
      channels: new Map([
        ['601', { name: 'alerts', guild: '500' }],
        ['602', { name: 'kills', guild: '500' }],
        ['603', { name: 'staff', guild: '500' }],
      ]),
      linked: new Set(['a']),
      roles: [
        { id: '42', name: 'FC', color: '#e67e22', mentionable: true },
        { id: '43', name: 'Logi', color: null, mentionable: false },
      ],
      /** Channels where the bot has Mention Everyone. */
      mentionEveryone: new Set(['601']),
    };
    let answer = () => new Response(JSON.stringify({ id: `w${posts.length}` }), { status: 200 });
    const fetchFn = async (url: string, init?: RequestInit) => {
      if (url === HOOK && !init?.method)
        return new Response(JSON.stringify({ name: 'Alerts' }), { status: 200 });
      if (url === `${HOOK}?wait=true`) {
        posts.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return answer();
      }
      const edited = url.startsWith(`${HOOK}/messages/`) ? url.slice(`${HOOK}/messages/`.length) : null;
      if (edited && init?.method === 'PATCH') {
        const known = /^w(\d+)$/.exec(edited) && Number(edited.slice(1)) <= posts.length;
        if (!known || deleted.has(edited))
          return new Response(JSON.stringify({ message: 'Unknown Message', code: 10008 }), { status: 404 });
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        edits.push({ channelId: 'webhook', messageId: edited, body });
        posts[Number(edited.slice(1)) - 1] = body;
        return new Response(JSON.stringify({ id: edited }), { status: 200 });
      }
      if (url.endsWith('/universe/names')) {
        return new Response(JSON.stringify([{ id: 2112000001, name: 'Ayla Vex' }]), { status: 200 });
      }
      if (url.endsWith('/universe/ids')) {
        const asked = JSON.parse(String(init?.body)) as string[];
        const known = [{ id: 2112000001, name: 'Ayla Vex' }];
        return new Response(
          JSON.stringify({
            characters: known.filter((c) => asked.some((a) => a.toLowerCase() === c.name.toLowerCase())),
          }),
          { status: 200 },
        );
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
          channelLabel: async (guildId: string, channelId: string) => {
            const channel = discordSide.channels.get(channelId);
            return channel?.guild === guildId ? `#${channel.name} on Hard Knocks` : null;
          },
          send: async (channelId: string, body: Record<string, unknown>) =>
            void botPosts.push({ id: `b${botPosts.length + 1}`, channelId, body }),
          sendTo: async (guildId: string, channelId: string, body: Record<string, unknown>) => {
            const id = `b${botPosts.length + 1}`;
            botPosts.push({ id, channelId, guildId, body });
            return id;
          },
          editMessage: async (
            _guildId: string,
            channelId: string,
            messageId: string,
            body: Record<string, unknown>,
          ) => {
            const post = botPosts.find((p) => p.id === messageId && p.channelId === channelId);
            if (!post || deleted.has(messageId)) return false;
            post.body = body;
            edits.push({ channelId, messageId, body });
            return true;
          },
          userOf: async (accountId: string) => (accountId === 'pilot' ? '777000111' : null),
          sendDirect: async (userId: string, body: Record<string, unknown>) => {
            if (dmClosed.has(userId))
              throw new Error(
                "Discord refused: Cannot send messages to this user (check the bot's channel permissions)",
              );
            dms.push({ userId, body });
          },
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
                  .map(([id, c]) => ({ id, name: c.name, kind: 'text' as const, category: null }))
              : null,
          checkBind: async (accountId: string, guildId: string, channelId: string) => {
            if (!discordSide.linked.has(accountId))
              return { ok: false, reason: 'not-linked', message: 'Connect your Discord account first' };
            if (!discordSide.present.has(guildId))
              return { ok: false, reason: 'bot-not-in-guild', message: 'Darkbeacon is not on that server' };
            if (!discordSide.members.has(`${accountId}:${guildId}`))
              return { ok: false, reason: 'not-member', message: 'Your Discord account is not a member' };
            const channel = discordSide.channels.get(channelId);
            // A channel of another server is not on this one.
            if (channel?.guild !== guildId)
              return { ok: false, reason: 'unknown-channel', message: 'That channel is not there' };
            const name = channel.name;
            if (!discordSide.allowed.has(`${accountId}:${guildId}:${channelId}`))
              return { ok: false, reason: 'forbidden', message: 'You need Manage Channels there' };
            return { ok: true, guildName: 'Hard Knocks', channelLabel: `#${name} on Hard Knocks` };
          },
          installUrl: async ({ mapSlug }: { mapSlug: string }) =>
            `https://discord.com/oauth2/authorize?client_id=7001&state=${mapSlug}`,
          bindableRoles: async (accountId: string, guildId: string, channelId: string) => {
            if (!discordSide.linked.has(accountId)) return null;
            if (!discordSide.allowed.has(`${accountId}:${guildId}:${channelId}`))
              return { ok: false, reason: 'forbidden', message: 'You need Manage Channels there' };
            return { ok: true, roles: discordSide.roles };
          },
          canMentionEveryone: async (_guildId: string, channelId: string) =>
            discordSide.mentionEveryone.has(channelId),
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
      logger: { debug() {}, info() {}, warn: (text: string) => void warnings.push(text), error() {} },
      metrics: { delivery: (channel: string, outcome: string) => deliveries.push(`${channel}:${outcome}`) },
    } as unknown as PluginContext<'maps' | 'universe' | 'db' | 'discord' | 'clock'>;

    app = new DiscordNotify(ctx, { fetch: fetchFn as typeof fetch, tickMs: 3_600_000 });
    app.start();
    /** Stops the plugin and starts it again on the same database (a deploy, a restart). */
    const restart = async () => {
      await app!.stop();
      app = new DiscordNotify(ctx, { fetch: fetchFn as typeof fetch, tickMs: 3_600_000 });
      app.start();
      return app;
    };
    const call = async (
      method: string,
      suffix: string,
      body?: unknown,
      mapRole: string | null = 'admin',
      extra: { accountId?: string; params?: Record<string, string>; query?: Record<string, string> } = {},
    ) => {
      const route = routes.findLast((r) => r.method === method && r.path === `/maps/:mapId${suffix}`)!;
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
    /** The notifications as saved now, as the PUT takes them back. */
    const inputs = async () =>
      (await state()).destinations.map((d) => ({
        id: d.id,
        ...(d.guildId && d.channelId ? { guildId: d.guildId, channelId: d.channelId } : {}),
        kinds: d.kinds,
        mentions: d.mentions,
      }));
    /** Adds a notification for a channel of server 500. */
    const add = async (
      channelId: string,
      kinds: string[],
      mentions?: unknown,
      extra: { accountId?: string } = {},
    ) =>
      call(
        'PUT',
        '',
        {
          destinations: [
            ...(await inputs()),
            { guildId: '500', channelId, kinds, ...(mentions ? { mentions } : {}) },
          ],
        },
        'admin',
        extra,
      );
    /** Changes what goes to one notification. */
    const retick = async (id: string, kinds: string[]) =>
      call('PUT', '', {
        destinations: (await inputs()).map((d) => (d.id === id ? { ...d, kinds } : d)),
      });
    /** Settings as discord-notify 2.4 and before saved them: one channel, kinds switched on. */
    const legacy = async (
      settings: Record<string, unknown> = {},
      target: Record<string, unknown> | null = { kind: 'webhook', url: HOOK },
      columns: { guild_id?: string | null; bound_by?: string | null; target_label?: string | null } = {},
    ) => {
      const row = {
        map_id: 'm1',
        settings: JSON.stringify({ enabled: true, ...settings }),
        target: target ? `sealed:${JSON.stringify(target)}` : null,
        target_label:
          target?.kind === 'webhook' ? 'Webhook “Alerts”' : target ? '#alerts on Hard Knocks' : null,
        updated_at: now,
        guild_id: target?.kind === 'channel' ? (target.guildId as string) : null,
        bound_by: target?.kind === 'channel' ? 'a' : null,
        ...columns,
      };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (t.db.db() as any).insertInto('discord_notify_config').values(row).execute();
    };
    const remember = async (key: string, value: unknown) =>
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (t.db.db() as any)
        .insertInto('discord_notify_memory')
        .values({ map_id: 'm1', key, value: JSON.stringify(value) })
        .execute();
    let seq = 0;
    const emit = (type: string, data: unknown, at = now) =>
      t.db.transaction(() =>
        consumers.at(-1)!.handle({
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
      restart,
      posts,
      botPosts,
      edits,
      deleted,
      dms,
      dmClosed,
      warnings,
      discordSide,
      call,
      state,
      inputs,
      add,
      retick,
      legacy,
      remember,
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

  it('is managed by map admins, starts empty and keeps a webhook from before working, its URL secret', async () => {
    const s = await setup();
    expect((await s.call('GET', '', undefined, 'member')).status).toBe(403);
    expect((await s.call('GET', '', undefined, null)).status).toBe(404);
    expect(await s.state()).toMatchObject({
      enabled: true,
      destinations: [],
      bot: true,
      status: { pending: 0 },
    });
    // A page from before notifications is stale: it saves nothing.
    expect((await s.call('PUT', '', { target: { kind: 'webhook', url: HOOK } })).status).toBe(400);
    expect((await s.call('PUT', '', { kinds: { kills: true } })).status).toBe(400);

    // A webhook connected before stays, as a notification of its own.
    await s.legacy({ kinds: { kills: true } });
    const state = await s.state();
    expect(state.destinations).toEqual([
      {
        id: 'legacy',
        kind: 'webhook',
        label: 'Webhook “Alerts”',
        guildId: null,
        channelId: null,
        kinds: ['strategic', 'peacetime', 'kills'],
        mentions: { strategic: NOBODY, peacetime: NOBODY },
        mentionEveryone: null,
        blocked: null,
      },
    ]);
    expect(JSON.stringify(state)).not.toContain('abcdefghijklmnop');
    // What goes there can change; the URL never comes back, and the change is audited by label.
    const saved = await s.retick('legacy', ['kills']);
    expect(saved.status).toBe(200);
    expect(JSON.stringify(saved.body)).not.toContain('abcdefghijklmnop');
    expect(s.audits.at(-1)).toMatchObject({
      mapId: 'm1',
      after: { destinations: [{ id: 'legacy', channel: 'Webhook “Alerts”', kinds: ['kills'] }] },
    });
    expect(JSON.stringify(s.audits)).not.toContain('abcdefghijklmnop');

    const test = await s.call('POST', '/test');
    expect(test.body).toEqual({ ok: true, error: null });
    expect(s.posts).toHaveLength(1);
    expect((await s.state()).status.lastSentAt).toBe(s.now());
  });

  it('posts end of life to no channel: only who set it hears, by direct message', async () => {
    const s = await setup();
    // Settings from before with every kind on, EOL too, and a channel of its own.
    await s.legacy({ kinds: ALL, mentions: { strategic: NOBODY, peacetime: NOBODY } });
    expect((await s.add('603', ['eol'])).status).toBe(400);
    await s.emit('connection.added', connection('c1', 31000001, 31000002));
    const before = (await s.state()).status.pending;

    // Flagged by two pilots, marked EOL, then critical: no channel gets either.
    const flagged = { notifyEolBy: ['pilot', 'alt'] };
    await s.emit(
      'connection.updated',
      connection('c1', 31000001, 31000002, { ...flagged, timeStatus: 'eol' }),
    );
    await s.emit(
      'connection.updated',
      connection('c1', 31000001, 31000002, { ...flagged, timeStatus: 'eol', massStatus: 'critical' }),
    );
    expect((await s.state()).status.pending).toBe(before);

    // The bell tells each of them (notification.raised, kind eol, theirs alone).
    let n = 0;
    const eolNotice = (accountId: string) => ({
      id: `eol${++n}`,
      mapId: 'm1',
      kind: 'eol',
      severity: 'warning',
      title: 'End of life: J100001 ↔ J100002',
      body: 'Less than 4 hours left.',
      url: null,
      author: null,
      solarSystemId: 31000002,
      accountId,
      data: { connectionId: 'c1', what: 'eol' },
      createdAt: s.now(),
    });
    // Discord linked: one direct message, nothing in any channel.
    await s.emit('notification.raised', eolNotice('pilot'));
    // Not linked: the bell only, nothing for Discord.
    await s.emit('notification.raised', eolNotice('alt'));
    s.advance(10_000);
    await s.app.flush();
    expect(s.posts).toHaveLength(before > 0 ? 1 : 0);
    expect(JSON.stringify(s.posts)).not.toContain('End of life');
    expect(s.botPosts).toHaveLength(0);
    expect(s.dms).toHaveLength(1);
    expect(s.dms[0]!.userId).toBe('777000111');
    expect((s.dms[0]!.body.embeds as Array<Record<string, unknown>>)[0]).toMatchObject({
      title: 'End of life: J100001 ↔ J100002',
      description: expect.stringContaining('Less than 4 hours left.'),
    });
    // The same notice read again is not sent twice.
    await s.emit('notification.raised', { ...eolNotice('pilot'), id: 'eol1' });
    s.advance(10_000);
    await s.app.flush();
    expect(s.dms).toHaveLength(1);
  });

  it('turns map events into batched embeds, with mentions only for pings', async () => {
    const s = await setup();
    // Nothing is kept before a channel is connected.
    await s.emit('connection.added', connection('c0', 31000001, 31000002));
    await s.legacy({
      kinds: ALL,
      mentions: { strategic: { here: true, everyone: false, roles: [] }, peacetime: NOBODY },
    });
    expect((await s.state()).status.pending).toBe(0);

    await s.emit('connection.added', connection('c2', 31000001, 30002537));
    // End of life goes to no channel, even flagged (its own test).
    const eol = { timeStatus: 'eol' as const, notifyEolBy: ['pilot'] };
    await s.emit('connection.updated', connection('c2', 31000001, 30002537, eol));
    await s.emit('character.jumped', { characterId: 2112000001, from: 30000142, to: 31000002 });
    // Moving inside the chain is not an arrival.
    await s.emit('character.jumped', { characterId: 2112000001, from: 31000002, to: 31000001 });
    // Read long after it happened (the plugin was off): not posted.
    await s.emit(
      'ping.created',
      { id: 'p', solarSystemId: 31000001, message: 'old', createdBy: 'a', createdAt: 0 },
      0,
    );
    expect((await s.state()).status.pending).toBe(2);

    // Inside the batch window nothing goes out; after it, one message with every embed.
    await s.app.flush();
    expect(s.posts).toHaveLength(0);
    s.advance(10_000);
    await s.app.flush();
    expect(s.posts).toHaveLength(1);
    const [post] = s.posts;
    // No ping in it: it mentions nobody.
    expect(post).toMatchObject({ username: 'Darkbeacon', allowed_mentions: { parse: [] } });
    expect(post).not.toHaveProperty('content');
    // Without a way home known yet, a new exit is told as a new connection.
    expect((post!.embeds as Array<{ title: string; url: string }>).map((e) => e.title)).toEqual([
      'New exit to Amamake',
      'Ayla Vex entered the chain',
    ]);
    expect((post!.embeds as Array<{ url: string }>)[0]!.url).toBe(
      'https://beacon.example/m/home-chain?system=30002537',
    );
    expect(await s.state()).toMatchObject({ status: { pending: 0, lastSentAt: s.now(), lastError: null } });

    // A strategic ping mentions the strategic set; a rally made through the API is a peacetime
    // ping, which mentions nobody by default.
    await s.emit('notification.raised', {
      id: 'n1',
      mapId: 'm1',
      kind: 'alert',
      severity: 'danger',
      title: 'Form up',
      body: '',
      url: null,
      author: 'Ayla Vex',
      level: 'strategic',
      createdAt: s.now(),
    });
    await s.emit('ping.created', {
      id: 'p9',
      solarSystemId: 31000001,
      message: 'Here',
      createdBy: 'a',
      createdByName: 'Ayla',
      characterName: 'Ayla Vex',
      createdAt: s.now(),
    });
    s.advance(10_000);
    await s.app.flush();
    expect(s.posts[1]).toMatchObject({ content: '@here', allowed_mentions: { parse: ['everyone'] } });
    expect(
      (s.posts[1]!.embeds as Array<{ title: string; footer: { text: string } }>).map((e) => e.title),
    ).toEqual(['Form up', 'Ping in J100001 (Home)']);
  });

  it('retries failed posts, waits out rate limits and reports the last error', async () => {
    const s = await setup();
    await s.legacy();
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
    await s.legacy({
      kinds: ALL,
      mentions: {
        strategic: { here: true, everyone: true, roles: [] },
        peacetime: { here: true, everyone: false, roles: [] },
      },
      quietHours: { enabled: true, start: '11:00', end: '13:00', timeZone: 'UTC' },
    });
    await s.emit('connection.added', connection('c3', 31000001, 31000002));
    const alert = (level: string, title: string) => ({
      id: `n-${level}`,
      mapId: 'm1',
      kind: 'alert',
      severity: 'danger',
      title,
      body: '',
      url: null,
      author: 'Ayla Vex',
      level,
      createdAt: s.now(),
    });
    await s.emit('notification.raised', alert('peacetime', 'Ratting'));
    await s.emit('notification.raised', alert('strategic', 'Form up'));
    s.advance(10_000);
    await s.app.flush();
    expect(s.posts).toHaveLength(1);
    expect(s.posts[0]).not.toHaveProperty('content');
    expect(s.posts[0]!.allowed_mentions).toEqual({ parse: [] });
    expect((s.posts[0]!.embeds as Array<{ title: string }>).map((e) => e.title)).toEqual(['Form up']);
  });

  it('posts no ping its sender took back before it went out, and only what the ping has', async () => {
    const s = await setup();
    await s.legacy({ kinds: ALL, mentions: { strategic: NOBODY, peacetime: NOBODY } });
    const ping = (id: string, title: string, fields?: Record<string, unknown>) => ({
      id,
      mapId: 'm1',
      kind: 'alert',
      severity: 'info',
      title,
      body: '',
      url: null,
      author: 'Ayla Vex',
      level: 'peacetime',
      ...(fields ? { fields } : {}),
      createdAt: s.now(),
    });
    await s.emit('notification.raised', ping('n-undone', 'Oops'));
    await s.emit('notification.raised', ping('n-kept', 'Form up', { doctrine: 'Harpy fleet' }));
    await s.emit('alert.retracted', { id: 'n-undone', mapId: 'm1' });
    s.advance(10_000);
    await s.app.flush();
    const embeds = s.posts.flatMap(
      (p) => p.embeds as Array<{ title: string; fields?: Array<{ name: string }> }>,
    );
    expect(embeds.map((e) => e.title)).toEqual(['Form up']);
    // Not every ping has an FC: none is made up from its sender.
    expect((embeds[0]!.fields ?? []).map((f) => f.name)).not.toContain('FC');
  });

  it('sends what is for one person only as a direct message to their linked Discord account', async () => {
    const s = await setup();
    const watches = async (accountId: string, mapRole = 'member') =>
      (await s.call('GET', '/route-watches', undefined, mapRole, { accountId })).body;
    // Members ask whether their route alerts reach them; viewers set none.
    expect((await s.call('GET', '/route-watches', undefined, 'viewer')).status).toBe(403);
    // No Discord account linked: nothing goes to Discord, and the app says to link one.
    expect(await watches('a')).toEqual({ posting: false, dm: 'unlinked', pings: false });
    expect(await watches('pilot')).toMatchObject({ posting: true, dm: 'ok' });
    // Channels never take route alerts, even settings from before that had them on.
    await s.legacy({
      kinds: ALL,
      mentions: { strategic: { here: true, everyone: false, roles: [] }, peacetime: NOBODY },
    });
    expect((await s.state()).destinations[0]!.kinds).not.toContain('routes');
    // A notification with ping levels: members without Discord linked are asked to link it.
    expect(await watches('a')).toMatchObject({ pings: true });
    expect((await s.call('PUT', '', { destinations: [{ id: 'legacy', kinds: ['routes'] }] })).status).toBe(
      400,
    );

    let n = 0;
    const routeAlert = (accountId: string, title: string, body: string, exitSystemId = 30002537) => ({
      id: `n${++n}`,
      mapId: 'm1',
      kind: 'route',
      severity: 'info',
      title,
      body,
      url: null,
      author: null,
      accountId,
      data: { alertId: 'w1', destinationSystemId: 30002187, exitSystemId, jumps: 3, from: 'chain' },
      createdAt: s.now(),
    });
    await s.emit(
      'notification.raised',
      routeAlert('pilot', 'Route to Amarr: 3 jumps, high-sec only', '3 jumps from the exit Amamake (0.7).'),
    );
    expect((await s.state()).status.pending).toBe(1);
    s.advance(10_000);
    await s.app.flush();
    // A direct message, with no mention; no channel got it.
    expect(s.posts).toHaveLength(0);
    expect(s.botPosts).toHaveLength(0);
    expect(s.dms).toHaveLength(1);
    expect(s.dms[0]!.userId).toBe('777000111');
    expect(s.dms[0]!.body).not.toHaveProperty('content');
    expect(s.dms[0]!.body.allowed_mentions).toEqual({ parse: [] });
    expect((s.dms[0]!.body.embeds as Array<Record<string, unknown>>)[0]).toMatchObject({
      title: 'Route to Amarr: 3 jumps, high-sec only',
      description: '3 jumps from the exit Amamake (0.7).',
      url: 'https://beacon.example/m/home-chain?system=30002537',
    });

    // Someone without Discord linked: nothing at all.
    await s.emit(
      'notification.raised',
      routeAlert('alt', 'Route to Amarr: 9 jumps, any route', '9 jumps from Home.'),
    );
    expect((await s.state()).status.pending).toBe(0);

    // Quiet hours: still sent, it is theirs.
    await s.call('PUT', '', { quietHours: { enabled: true, start: '11:00', end: '13:00', timeZone: 'UTC' } });
    await s.emit(
      'notification.raised',
      routeAlert('pilot', 'Route to Amarr: 4 jumps, no null-sec', '4 jumps.'),
    );
    s.advance(10_000);
    await s.app.flush();
    expect(s.dms).toHaveLength(2);

    // Direct messages refused: given up, logged once, and the app says so.
    s.dmClosed.add('777000111');
    for (const title of ['Route to Hek: 5 jumps, any route', 'Route to Rens: 6 jumps, any route']) {
      await s.emit('notification.raised', routeAlert('pilot', title, 'Soon.'));
      s.advance(10_000);
      await s.app.flush();
    }
    expect(s.dms).toHaveLength(2);
    expect(s.warnings.filter((w) => w.includes('777000111'))).toHaveLength(1);
    expect(await watches('pilot')).toMatchObject({ posting: false, dm: 'closed' });
    expect((await s.state()).status).toMatchObject({ pending: 0, lastError: null });
    // Taken again: sent, and the notice goes away.
    s.dmClosed.delete('777000111');
    await s.emit('notification.raised', routeAlert('pilot', 'Route to Jita: 7 jumps, any route', 'Now.'));
    s.advance(10_000);
    await s.app.flush();
    expect(s.dms).toHaveLength(3);
    expect(await watches('pilot')).toMatchObject({ posting: true, dm: 'ok' });

    // The map's Discord switched off: nothing.
    await s.call('PUT', '', { enabled: false });
    expect(await watches('pilot')).toMatchObject({ posting: false, dm: 'ok' });
    await s.emit(
      'notification.raised',
      routeAlert('pilot', 'Route to Amarr: 3 jumps, any route', '3 jumps.'),
    );
    expect((await s.state()).status.pending).toBe(0);
  });

  it('posts the way home after ten quiet minutes, once per change, and forgets a deleted map', async () => {
    const s = await setup();
    await s.legacy({ kinds: { ...ALL, connections: false } });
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
      author: { name: 'Home chain' },
      title: 'Way home to J100001',
      fields: [{ name: 'Jita', value: '7J - Amamake (LS, NS)' }],
    });
    // The same way home again, after the chain changed and was quiet: nothing new to say, even
    // when what it does not show differs (through Thera now, the hub's security read again).
    await s.emit('connection.added', connection('c2', 31000001, 31000002));
    const same = wayHome(7);
    same.routes[0] = {
      ...same.routes[0]!,
      viaEveScout: true,
      hub: { ...same.routes[0]!.hub, security: 0.94 },
    };
    await s.emit('routes.way_home_changed', same);
    s.advance(11 * 60_000);
    await s.app.digests();
    expect((await s.state()).status.pending).toBe(0);
    // A jump more: that is news, told by editing the message through the webhook (no hub came
    // within 5 jumps).
    await s.emit('routes.way_home_changed', wayHome(8));
    s.advance(11 * 60_000);
    await s.app.digests();
    expect((await s.state()).status.pending).toBe(1);
    s.advance(10_000);
    await s.app.flush();
    expect(s.posts).toHaveLength(1);
    expect(s.edits.map((e) => [e.channelId, e.messageId])).toEqual([['webhook', 'w1']]);
    expect((s.posts[0]!.embeds as Array<{ fields: Array<{ value: string }> }>)[0]!.fields[0]!.value).toBe(
      '8J - Amamake (LS, NS)',
    );
    // The webhook's message deleted in Discord: the next change is a new message.
    s.deleted.add('w1');
    await s.emit('routes.way_home_changed', wayHome(9));
    s.advance(11 * 60_000);
    await s.app.digests();
    s.advance(10_000);
    await s.app.flush();
    expect(s.posts).toHaveLength(2);
    expect((s.posts[1]!.embeds as Array<{ fields: Array<{ value: string }> }>)[0]!.fields[0]!.value).toBe(
      '9J - Amamake (LS, NS)',
    );
    // The test button posts it anyway.
    expect((await s.call('POST', '/test-way-home')).body).toEqual({ ok: true, error: null });
    expect(s.posts).toHaveLength(3);

    await s.emit('map.removed', { id: 'm1' });
    expect(await s.state()).toMatchObject({ destinations: [], status: { lastSentAt: null } });
  });

  it("posts every destination of the map's Routes with a connection, nearest first, on change", async () => {
    const s = await setup();
    // A channel for the way home and one for kills: only the first gets it.
    expect((await s.add('601', ['wayHome'])).status).toBe(200);
    expect((await s.add('602', ['kills'])).status).toBe(200);
    const hub = (solarSystemId: number, name: string, security: number) => ({
      solarSystemId,
      name,
      security,
      kind: 'map',
      near: null,
    });
    const trosquesere = { solarSystemId: 30002668, name: 'Trosquesere', security: 0.871457 };
    const tama = { solarSystemId: 30002813, name: 'Tama', security: 0.282556 };
    const k6 = { solarSystemId: 30000773, name: 'K-6K16', security: -0.3 };
    type Space = 'high' | 'low' | 'null';
    const route = (h: ReturnType<typeof hub>, jumps: number, mouth: typeof tama, spaces: Space[]) => ({
      hub: h,
      jumps,
      mouth,
      space: spaces.every((k) => k === 'high') ? 'high' : spaces.includes('high') ? 'mixed' : 'low',
      spaces,
      viaEveScout: false,
    });
    // The map's Routes, Map tab: Amarr, C-J6MT, Dodixie, Hek, Jita, Rens and UALX-3. Hek and Jita
    // say "No connection", so the way home routed for the map leaves them out; Amarr's shortest
    // way goes through low-sec, and its longer high-sec way is a route of its own.
    const amarr = hub(30002187, 'Amarr', 0.949);
    const cj = hub(30000772, 'C-J6MT', -0.288745);
    const dodixie = hub(30002659, 'Dodixie', 0.868407);
    const rens = hub(30002510, 'Rens', 0.894582);
    const ualx = hub(30004807, 'UALX-3', -0.186762);
    const routes = [
      route(ualx, 14, tama, ['low', 'null']),
      route(amarr, 11, trosquesere, ['high']),
      route(rens, 9, tama, ['high', 'low']),
      route(dodixie, 5, trosquesere, ['high']),
      route(cj, 8, k6, ['null']),
      route(amarr, 6, tama, ['high', 'low']),
    ];
    const home = { solarSystemId: 31000001, name: 'J100001' };
    await s.emit('routes.way_home_changed', { home, routes });
    s.advance(11 * 60_000);
    await s.app.digests();
    s.advance(10_000);
    await s.app.flush();

    expect(s.posts).toHaveLength(0);
    expect(s.botPosts.map((p) => p.channelId)).toEqual(['601']);
    const embeds = s.botPosts[0]!.body.embeds as Array<{ fields: Array<{ name: string; value: string }> }>;
    expect(embeds).toEqual([
      {
        author: { name: 'Home chain', url: 'https://beacon.example/m/home-chain' },
        title: 'Way home to J100001',
        url: 'https://beacon.example/m/home-chain?system=31000001',
        color: COLORS.exit,
        fields: [
          { name: 'Dodixie', value: '5J - Trosquesere (HS)' },
          { name: 'Amarr', value: '6J - Tama (HS, LS)' },
          { name: 'C-J6MT', value: '8J - K-6K16 (NS)' },
          { name: 'Rens', value: '9J - Tama (HS, LS)' },
          { name: 'Amarr', value: '11J - Trosquesere (HS)' },
          { name: 'UALX-3', value: '14J - Tama (LS, NS)' },
        ],
        // When it was posted (or last edited).
        timestamp: new Date(s.now()).toISOString(),
      },
    ]);
    // As Discord shows it: a hub, and under it its line; nothing side by side.
    expect(embeds[0]!.fields.map((f) => `${f.name}\n${f.value}`).join('\n')).toBe(
      [
        'Dodixie',
        '5J - Trosquesere (HS)',
        'Amarr',
        '6J - Tama (HS, LS)',
        'C-J6MT',
        '8J - K-6K16 (NS)',
        'Rens',
        '9J - Tama (HS, LS)',
        'Amarr',
        '11J - Trosquesere (HS)',
        'UALX-3',
        '14J - Tama (LS, NS)',
      ].join('\n'),
    );
    expect(JSON.stringify(embeds)).not.toMatch(/[·…]|inline|Hek|Jita/);

    // The same routes again, in another order: nothing new to say.
    await s.emit('routes.way_home_changed', { home, routes: [...routes].reverse() });
    s.advance(11 * 60_000);
    await s.app.digests();
    expect((await s.state()).status.pending).toBe(0);

    // No destination has a connection: the message says so, edited; nothing new is posted.
    await s.emit('routes.way_home_changed', { home, routes: [] });
    s.advance(11 * 60_000);
    await s.app.digests();
    s.advance(10_000);
    await s.app.flush();
    expect(s.botPosts).toHaveLength(1);
    expect(s.botPosts[0]!.body.embeds).toEqual([
      {
        author: { name: 'Home chain', url: 'https://beacon.example/m/home-chain' },
        title: 'Way home to J100001',
        description: 'No connection to any hub',
        url: 'https://beacon.example/m/home-chain?system=31000001',
        color: COLORS.exit,
        timestamp: new Date(s.now()).toISOString(),
      },
    ]);
    // They come back with Dodixie 5 jumps away, which the message no longer had: a new message.
    await s.emit('routes.way_home_changed', { home, routes });
    s.advance(11 * 60_000);
    await s.app.digests();
    s.advance(10_000);
    await s.app.flush();
    expect(s.botPosts.map((p) => p.channelId)).toEqual(['601', '601']);

    // One route a jump longer: the new message is edited, in the way-home channel only.
    await s.emit('routes.way_home_changed', {
      home,
      routes: [...routes.slice(0, 2), route(rens, 10, tama, ['high', 'low']), ...routes.slice(3)],
    });
    s.advance(11 * 60_000);
    await s.app.digests();
    s.advance(10_000);
    await s.app.flush();
    expect(s.botPosts.map((p) => p.channelId)).toEqual(['601', '601']);
    expect(s.edits.map((e) => [e.channelId, e.messageId])).toEqual([
      ['601', 'b1'],
      ['601', 'b2'],
    ]);
    const last = s.botPosts[1]!.body.embeds as Array<{ fields: Array<{ value: string }> }>;
    expect(last[0]!.fields[3]!.value).toBe('10J - Tama (HS, LS)');
  });

  it('edits the way home unless a hub comes within 5 jumps, and posts anew when the message is gone', async () => {
    expect(WAY_HOME_NEW_POST_JUMPS).toBe(5);
    const s = await setup();
    expect((await s.add('601', ['wayHome'])).status).toBe(200);
    const home = { solarSystemId: 31000001, name: 'J100001' };
    const tama = { solarSystemId: 30002813, name: 'Tama', security: 0.282556 };
    const wayHome = (...list: Array<[string, number]>) => ({
      home,
      routes: list.map(([name, jumps], i) => ({
        hub: { solarSystemId: 30000000 + i, name, security: 0.9, kind: 'map', near: null },
        jumps,
        mouth: tama,
        space: 'mixed',
        spaces: ['high', 'low'],
        viaEveScout: false,
      })),
    });
    let app = s.app;
    /** The way home changes, the chain is quiet for ten minutes, and the batch goes out. */
    const change = async (routes: ReturnType<typeof wayHome>) => {
      await s.emit('routes.way_home_changed', routes);
      s.advance(11 * 60_000);
      await app.digests();
      s.advance(10_000);
      await app.flush();
    };
    const fields = (id: string) =>
      (
        s.botPosts.find((p) => p.id === id)!.body.embeds as Array<{ fields?: Array<{ value: string }> }>
      )[0]!.fields?.map((f) => f.value) ?? [];
    const timestamp = (id: string) =>
      (s.botPosts.find((p) => p.id === id)!.body.embeds as Array<{ timestamp: string }>)[0]!.timestamp;

    // No connection and nothing posted before: nothing to edit, nothing new.
    await change(wayHome());
    expect(s.botPosts).toHaveLength(0);

    // The first way home is a message.
    await change(wayHome(['Amarr', 7], ['Jita', 9]));
    expect(s.botPosts.map((p) => p.id)).toEqual(['b1']);

    // A new exit brings Amarr to 4 jumps: a hub newly within 5, a new message.
    await change(wayHome(['Amarr', 4], ['Jita', 9]));
    expect(s.botPosts.map((p) => p.id)).toEqual(['b1', 'b2']);
    expect(fields('b2')).toEqual(['4J - Tama (HS, LS)', '9J - Tama (HS, LS)']);

    // Amarr already within 5 changes its count, Jita gets longer: the message is edited, its
    // timestamp the edit's.
    await change(wayHome(['Amarr', 5], ['Jita', 12]));
    expect(s.botPosts.map((p) => p.id)).toEqual(['b1', 'b2']);
    expect(s.edits.map((e) => e.messageId)).toEqual(['b2']);
    expect(fields('b2')).toEqual(['5J - Tama (HS, LS)', '12J - Tama (HS, LS)']);
    expect(timestamp('b2')).toBe(new Date(s.now()).toISOString());

    // A restart: the message id is in the database, and the next change still edits it.
    app = await s.restart();
    await change(wayHome(['Jita', 11], ['Amarr', 5]));
    expect(s.botPosts).toHaveLength(2);
    expect(s.edits.map((e) => e.messageId)).toEqual(['b2', 'b2']);

    // Someone deleted the message: the edit fails, and a new message takes its place.
    s.deleted.add('b2');
    await change(wayHome(['Amarr', 5], ['Jita', 14]));
    expect(s.botPosts.map((p) => p.id)).toEqual(['b1', 'b2', 'b3']);
    expect(fields('b3')).toEqual(['5J - Tama (HS, LS)', '14J - Tama (HS, LS)']);

    // No connection left: that message says so, edited; nothing new.
    await change(wayHome());
    expect(s.botPosts).toHaveLength(3);
    expect(s.edits.at(-1)!.messageId).toBe('b3');
    expect(s.botPosts[2]!.body.embeds).toMatchObject([
      { title: 'Way home to J100001', description: 'No connection to any hub' },
    ]);
    expect(fields('b3')).toEqual([]);

    // A connection again, but none within 5 jumps: the same message, edited.
    await change(wayHome(['Jita', 9]));
    expect(s.botPosts).toHaveLength(3);
    expect(fields('b3')).toEqual(['9J - Tama (HS, LS)']);
    // Amarr 3 jumps away is new within 5: a new message.
    await change(wayHome(['Amarr', 3], ['Jita', 9]));
    expect(s.botPosts.map((p) => p.id)).toEqual(['b1', 'b2', 'b3', 'b4']);
    expect(s.warnings).toEqual([]);
  });

  it('tells new exits as the way home through them, one list for exits opened together', async () => {
    const s = await setup();
    await s.legacy({ kinds: { connections: true, wayHome: true } });
    const hub = (name: string, id: number) => ({
      solarSystemId: id,
      name,
      security: 0.9,
      kind: 'map',
      near: null,
    });
    const amamake = { solarSystemId: 30002537, name: 'Amamake', security: 0.4 };
    const wayHome = (routes: Array<{ name: string; jumps: number; space: string }>) => ({
      home: { solarSystemId: 31000001, name: 'J100001' },
      routes: routes.map((r, i) => ({
        hub: hub(r.name, i + 1),
        jumps: r.jumps,
        mouth: amamake,
        space: r.space,
        viaEveScout: false,
      })),
    });
    await s.emit('routes.way_home_changed', wayHome([{ name: 'Rens', jumps: 14, space: 'mixed' }]));
    s.advance(60_000);

    // Two exits within the batch window, then the way home routed through them.
    s.systems.push(system(30000142));
    await s.emit('connection.added', connection('c8', 31000002, 30002537));
    s.advance(3_000);
    await s.emit('connection.added', connection('c9', 31000001, 30000142));
    await s.emit(
      'routes.way_home_changed',
      wayHome([
        { name: 'Hek', jumps: 6, space: 'high' },
        { name: 'Rens', jumps: 12, space: 'low' },
      ]),
    );
    // Inner connections are not exits.
    await s.emit('connection.added', connection('c10', 31000001, 31000002));
    s.advance(8_000);
    await s.app.flush();
    s.advance(10_000);
    await s.app.flush();
    // The way home is a message of its own, which later changes edit.
    expect(s.posts).toHaveLength(2);
    const titles = (k: number) => (s.posts[k]!.embeds as Array<{ title: string }>).map((e) => e.title);
    expect([titles(0), titles(1)]).toEqual([
      ['New connection: J100001 (Home) ↔ J100002'],
      ['Way home to J100001'],
    ]);
    const embeds = s.posts[1]!.embeds as Array<{ title: string; fields: Array<{ value: string }> }>;
    // Every hub with a way in, however far.
    expect(embeds[0]!.fields).toEqual([
      { name: 'Hek', value: '6J - Amamake (HS)' },
      { name: 'Rens', value: '12J - Amamake (LS, NS)' },
    ]);
    // The quiet-period way home does not post the same list again.
    s.advance(11 * 60_000);
    await s.app.digests();
    expect((await s.state()).status.pending).toBe(0);
  });
  it("adds only channels the caller's own Discord user may configure, on the server named", async () => {
    const s = await setup();
    // Map members are not map admins: they add nothing, nor list the servers.
    const asMember = await s.call(
      'PUT',
      '',
      { destinations: [{ guildId: '500', channelId: '601', kinds: ['kills'] }] },
      'member',
    );
    expect(asMember.status).toBe(403);
    expect((await s.call('GET', '/guilds', undefined, 'member')).status).toBe(403);
    expect((await s.state()).destinations).toEqual([]);

    // Without a Discord account linked, nothing is offered and nothing is added.
    expect((await s.call('GET', '/guilds', undefined, 'admin', { accountId: 'b' })).body).toEqual({
      linked: false,
      guilds: [],
    });
    const unlinked = await s.add('601', ['kills'], undefined, { accountId: 'b' });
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
    const forbidden = await s.add('603', ['kills']);
    expect(forbidden.status).toBe(400);
    expect(JSON.stringify(forbidden.body)).toContain('Manage Channels');

    // A server the caller does not manage, even with the bot on it and a channel they may see.
    s.discordSide.present.add('700');
    s.discordSide.channels.set('701', { name: 'their-pings', guild: '700' });
    const notMine = await s.call('PUT', '', {
      destinations: [{ guildId: '700', channelId: '701', kinds: [] }],
    });
    expect(notMine.status).toBe(400);
    expect(JSON.stringify(notMine.body)).toContain('not a member');
    // A channel of another server, named on one the caller manages, is refused too.
    s.discordSide.members.add('a:700');
    s.discordSide.allowed.add('a:700:701');
    const elsewhere = await s.call('PUT', '', {
      destinations: [{ guildId: '500', channelId: '701', kinds: ['kills'] }],
    });
    expect(elsewhere.status).toBe(400);
    expect(JSON.stringify(elsewhere.body)).toContain('not there');
    expect((await s.state()).destinations).toEqual([]);

    const added = await s.add('601', []);
    expect(added.status).toBe(200);
    expect(added.body).toMatchObject({
      destinations: [
        { kind: 'channel', label: '#alerts on Hard Knocks', guildId: '500', channelId: '601', kinds: [] },
      ],
      installUrl: 'https://discord.com/oauth2/authorize?client_id=7001&state=home-chain',
    });
    // One channel, one notification.
    const twice = await s.add('601', ['kills']);
    expect(twice.status).toBe(400);
    expect(JSON.stringify(twice.body)).toContain('Two notifications go to #alerts on Hard Knocks');

    // Another map's notifications are its own: none of this one's shows there, and an id of
    // this one's names nothing there (it cannot be taken over by its id).
    const other = await s.call('GET', '', undefined, 'admin', { params: { mapId: 'm2' } });
    expect((other.body as DiscordNotifyStateDto).destinations).toEqual([]);
    const id = (added.body as DiscordNotifyStateDto).destinations[0]!.id;
    const takeover = await s.call('PUT', '', { destinations: [{ id, kinds: ['kills'] }] }, 'admin', {
      params: { mapId: 'm2' },
    });
    expect(takeover.status).toBe(400);
    expect((await s.state()).destinations.map((d) => d.kinds)).toEqual([[]]);
  });

  it('checks the binding again before posting and holds posting up while it fails', async () => {
    const s = await setup();
    await s.add('601', ['strategic', 'peacetime']);
    const ping = { id: 'p', solarSystemId: 31000001, message: 'Form up', createdBy: 'a', createdAt: 0 };

    // Whoever connected it lost Manage Channels: the test send asks Discord again and refuses.
    s.discordSide.allowed.delete('a:500:601');
    const refused = await s.call('POST', '/test');
    expect(refused.body).toMatchObject({
      ok: false,
      error: expect.stringContaining('may no longer configure'),
    });
    expect(s.botPosts).toHaveLength(0);
    expect((await s.state()).destinations[0]!.blocked).toContain('may no longer configure');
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
    expect((await s.state()).destinations[0]!.blocked).toBeNull();

    // The bot removed from the server: the map shows it and stops sending.
    s.discordSide.present.delete('500');
    s.advance(VERIFY_EVERY_MS);
    await s.emit('ping.created', { ...ping, id: 'p3', createdAt: s.now() });
    s.advance(10_000);
    await s.app.flush();
    expect(s.botPosts).toHaveLength(1);
    const state = await s.state();
    expect(state.destinations[0]!.blocked).toContain('removed from Hard Knocks');
    expect(state.status.pending).toBe(0);
  });

  it('posts what the bell keeps: strategic pings urgent, peacetime ones not', async () => {
    const s = await setup();
    await s.add('601', ['strategic', 'peacetime', 'structures'], {
      strategic: { here: false, everyone: false, roles: ['42'] },
      peacetime: NOBODY,
    });
    expect((await s.state()).destinations[0]!.mentions.strategic).toEqual({
      here: false,
      everyone: false,
      roles: ['42'],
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
    expect(s.botPosts[0]!.body).toEqual({
      content: '<@&42>',
      allowed_mentions: { parse: [], roles: ['42'] },
      embeds: [
        {
          author: { name: 'Home chain', url: 'https://beacon.example/m/home-chain' },
          title: 'Form up',
          description: 'Loki on the hole',
          url: 'https://beacon.example/m/home-chain?system=31000001',
          color: 0xe05a5a,
          fields: [
            { name: 'Level', value: 'Strategic' },
            { name: 'Where', value: '[J100001 (Home)](https://beacon.example/m/home-chain?system=31000001)' },
          ],
          thumbnail: { url: 'https://images.evetech.net/characters/2112000001/portrait?size=128' },
          footer: {
            text: 'Sent by Ayla Vex',
            icon_url: 'https://images.evetech.net/characters/2112000001/portrait?size=64',
          },
          timestamp: '2026-10-12T12:00:00.000Z',
        },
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

    // Structures never mention (only pings do); both go out.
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
      allowed_mentions: { parse: [] },
      embeds: [{ title: 'Fortizar: Reinforced' }, { title: 'Fortizar: Fuel for under a week' }],
    });
    expect(s.botPosts[2]!.body.content).toBeUndefined();

    // Quiet hours: the strategic one comes through without a mention, the peacetime one waits.
    await s.call('PUT', '', { quietHours: { enabled: true, start: '00:00', end: '23:59', timeZone: 'UTC' } });
    await s.emit('notification.raised', raised({ level: 'peacetime', severity: 'info', title: 'Quiet' }));
    await s.emit('notification.raised', raised({ level: 'strategic', title: 'Loud' }));
    s.advance(10_000);
    await s.app.flush();
    expect(s.botPosts).toHaveLength(4);
    expect(s.botPosts[3]!.body).toMatchObject({ embeds: [{ title: 'Loud' }] });
    expect(s.botPosts[3]!.body.content).toBeUndefined();

    // A kind switched off is not posted; route alerts are their own kind.
    await s.call('PUT', '', {
      quietHours: { enabled: false, start: '00:00', end: '23:59', timeZone: 'UTC' },
    });
    await s.retick((await s.state()).destinations[0]!.id, ['strategic', 'peacetime']);
    await s.emit(
      'notification.raised',
      raised({ kind: 'route', severity: 'warning', title: 'Way out closed' }),
    );
    expect((await s.state()).status.pending).toBe(0);
  });

  it('sends each notification what it takes, the same news once per channel', async () => {
    const s = await setup();
    await s.add('601', ['strategic', 'peacetime', 'kills']);
    await s.add('602', ['kills']);
    expect((await s.state()).destinations.map((d) => [d.label, d.kinds])).toEqual([
      ['#alerts on Hard Knocks', ['strategic', 'peacetime', 'kills']],
      ['#kills on Hard Knocks', ['kills']],
    ]);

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
    // The kill to each channel once (reported twice), the ping to the one taking pings.
    expect((await s.state()).status.pending).toBe(3);
    s.advance(10_000);
    await s.app.flush();
    expect(s.botPosts.map((p) => p.channelId).sort()).toEqual(['601', '602']);
    const killPost = s.botPosts.find((p) => p.channelId === '602')!;
    expect(killPost.body).toMatchObject({ embeds: [{ title: 'Loki destroyed' }] });
    expect(s.botPosts.find((p) => p.channelId === '601')!.body.embeds).toHaveLength(2);

    // Removed: what waits for it is dropped, the rest stays.
    await s.emit('kill.reported', { ...kill, id: 1235 });
    const [first] = await s.inputs();
    await s.call('PUT', '', { destinations: [first] });
    expect((await s.state()).destinations).toHaveLength(1);
    expect((await s.state()).status.pending).toBe(1);
  });

  it("lists a server's roles only to who may configure the channel, and mentions mixes of them", async () => {
    const s = await setup();
    const roles = (accountId = 'a', mapRole = 'admin', query = { guild: '500', channel: '601' }) =>
      s.call('GET', '/roles', undefined, mapRole, { accountId, query });
    // The channel is named: without it, no roles.
    expect((await s.call('GET', '/roles')).status).toBe(400);

    // Members are not map admins; an admin without Discord, or without Manage Channels there,
    // sees no roles and cannot pick any.
    expect((await roles('a', 'member')).status).toBe(403);
    expect((await roles('b')).body).toEqual({ linked: false, roles: [] });
    s.discordSide.linked.add('c');
    s.discordSide.members.add('c:500');
    const outsider = await roles('c');
    expect(outsider.status).toBe(400);
    expect(JSON.stringify(outsider.body)).not.toContain('Logi');
    const mix = {
      strategic: { here: true, everyone: false, roles: ['42', '43'] },
      peacetime: { here: false, everyone: false, roles: ['43'] },
    };
    await s.add('601', ['strategic', 'peacetime']);
    const [added] = await s.inputs();
    const put = (mentions: unknown, accountId = 'a') =>
      s.call('PUT', '', { destinations: [{ ...added, mentions }] }, 'admin', { accountId });
    expect((await put(mix, 'c')).status).toBe(400);
    // A role of another server is refused.
    expect((await put({ ...mix, peacetime: { ...NOBODY, roles: ['999'] } })).status).toBe(400);

    expect((await roles()).body).toEqual({ linked: true, roles: s.discordSide.roles });
    const saved = await put(mix);
    expect(saved.status).toBe(200);
    expect((saved.body as DiscordNotifyStateDto).destinations[0]).toMatchObject({
      mentions: mix,
      mentionEveryone: { strategic: true, peacetime: true },
    });
    // Saving it again later needs no check for roles already chosen.
    expect((await put(mix, 'c')).status).toBe(200);

    const alert = (id: string, level: string) => ({
      id,
      mapId: 'm1',
      kind: 'alert',
      severity: 'danger',
      title: '@everyone <@&99> form up',
      body: '@here',
      url: null,
      author: 'Ayla Vex',
      level,
      createdAt: s.now(),
    });
    await s.emit('notification.raised', alert('n1', 'strategic'));
    s.advance(10_000);
    await s.app.flush();
    expect(s.botPosts[0]!.body).toMatchObject({
      content: '@here <@&42> <@&43>',
      allowed_mentions: { parse: ['everyone'], roles: ['42', '43'] },
    });
    await s.emit('notification.raised', alert('n2', 'peacetime'));
    s.advance(10_000);
    await s.app.flush();
    expect(s.botPosts[1]!.body).toMatchObject({
      content: '<@&43>',
      allowed_mentions: { parse: [], roles: ['43'] },
    });

    // Pings going to a channel where the bot lacks Mention Everyone: its card says so.
    await s.add('602', ['peacetime'], { strategic: NOBODY, peacetime: { ...NOBODY, here: true } });
    expect((await s.state()).destinations[1]!.mentionEveryone).toEqual({ strategic: null, peacetime: false });
  });

  it("moves production's settings into notifications: pings and kills each to their channel, still on", async () => {
    const s = await setup();
    await s.legacy(
      {
        enabled: true,
        kinds: { strategic: true, peacetime: true, kills: true, pings: true, alerts: true },
        mentions: {
          strategic: { here: false, everyone: true, roles: [] },
          peacetime: { here: true, everyone: false, roles: [] },
        },
        channels: { kills: '602' },
      },
      { kind: 'channel', guildId: '500', channelId: '601' },
      { target_label: '#❗-ping-❗ on Dziurawce' },
    );
    await s.remember('channel-label:602', '#💣-kille-w-dziurze on Dziurawce');
    expect(await s.app.migrate()).toBe(1);
    expect(await s.app.migrate()).toBe(0);
    const state = await s.state();
    expect(state.enabled).toBe(true);
    expect(state.destinations.map((d) => [d.label, d.kinds, d.mentions])).toEqual([
      [
        '#❗-ping-❗ on Dziurawce',
        ['strategic', 'peacetime'],
        {
          strategic: { here: false, everyone: true, roles: [] },
          peacetime: { here: true, everyone: false, roles: [] },
        },
      ],
      ['#💣-kille-w-dziurze on Dziurawce', ['kills'], { strategic: NOBODY, peacetime: NOBODY }],
    ]);
    // Switched off stays off.
    await s.call('PUT', '', { enabled: false });
    expect((await s.state()).enabled).toBe(false);
  });

  it('moves settings whose channel was dropped: the kills channel alone, mentions kept for the pings', async () => {
    const s = await setup();
    // As a form from before saved it at 09:02: no connected channel, kills kept their own.
    await s.legacy(
      {
        enabled: true,
        kinds: { strategic: true, peacetime: true, kills: true, pings: true, alerts: true },
        mentions: {
          strategic: { here: false, everyone: true, roles: [] },
          peacetime: { here: true, everyone: false, roles: [] },
        },
        channels: { kills: '602' },
      },
      null,
    );
    await s.remember('guild-name:500', 'Hard Knocks');
    // Its label was not remembered: Discord is asked for it.
    expect(await s.app.migrate()).toBe(1);
    const state = await s.state();
    expect(state.enabled).toBe(true);
    expect(state.destinations).toMatchObject([
      { kind: 'channel', guildId: '500', channelId: '602', label: '#kills on Hard Knocks', kinds: ['kills'] },
    ]);
    expect(state.defaultMentions).toEqual({
      strategic: { here: false, everyone: true, roles: [] },
      peacetime: { here: true, everyone: false, roles: [] },
    });
    // Kills go there; the pings wait for a notification of their own.
    await s.emit('ping.created', {
      id: 'p',
      solarSystemId: 31000001,
      message: 'Here',
      createdBy: 'a',
      createdAt: s.now(),
    });
    expect((await s.state()).status.pending).toBe(0);
  });
});
