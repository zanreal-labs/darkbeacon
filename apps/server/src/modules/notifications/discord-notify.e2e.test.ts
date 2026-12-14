import type { AddressInfo } from 'node:net';
import { afterEach, expect, it, vi } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { describeEachDialect } from '@darkbeacon/db/testing';
import type {
  DiscordChannelDto,
  DiscordNotifyGuildsDto,
  DiscordNotifyStateDto,
  MapDto,
  MapSystemDto,
  PluginDto,
} from '@darkbeacon/shared';
import { Inbox } from '@darkbeacon/notifications';
import { DISCORD_CLIENT, FakeNetwork } from '../../adapters/identity/fake-network.js';
import { SecretBox } from '../../adapters/identity/secret-box.js';
import { createApp } from '../../app.js';
import { parseEnv } from '../../config/config.js';
import { EventConsumers } from '../../platform/event-consumers.js';
import { tempDir } from '../../plugins/packages.test-support.js';
import { Browser } from '../../test-support/browser.js';

const HOOK = 'https://discord.com/api/webhooks/42/abcdefghijklmnopqrstuvwxyz';
const SECRET_KEY = 'x'.repeat(32);

/**
 * The bundled discord-notify plugin through the real app: installed from the catalogue (its
 * built files, `pnpm build` or `tsc -b`), set up on a map, fed by its durable consumer.
 */
describeEachDialect('Discord notifications of a map', (t) => {
  let app: NestFastifyApplication;
  const realFetch = globalThis.fetch;

  afterEach(async () => {
    vi.unstubAllGlobals();
    await app?.close();
  });

  /**
   * A map's Discord settings as discord-notify 2.4 saved them: one channel webhook, sealed the
   * way the host seals the plugin's secrets. Webhooks are no longer added; these keep working.
   */
  const webhookFromBefore = (mapId: string, settings: Record<string, unknown>) =>
    t.db
      .db<{
        discord_notify_config: {
          map_id: string;
          settings: string;
          target: string | null;
          target_label: string | null;
          updated_at: number;
          guild_id: string | null;
          bound_by: string | null;
        };
      }>()
      .insertInto('discord_notify_config')
      .values({
        map_id: mapId,
        settings: JSON.stringify({ enabled: true, ...settings }),
        target: new SecretBox(SECRET_KEY, 'plugin:discord-notify').seal(
          JSON.stringify({ kind: 'webhook', url: HOOK }),
        ),
        target_label: 'Webhook “Alerts”',
        updated_at: Date.now(),
        guild_id: null,
        bound_by: null,
      })
      .execute();

  it('posts a map change to the map webhook, batched, through the plugin', async () => {
    const posted: Array<Record<string, unknown>> = [];
    // The plugin calls Discord with the global fetch; everything else goes through.
    vi.stubGlobal('fetch', async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      if (target === HOOK) return new Response(JSON.stringify({ name: 'Alerts' }), { status: 200 });
      if (target === `${HOOK}?wait=true`) {
        posted.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return new Response(JSON.stringify({ id: 'm' }), { status: 200 });
      }
      if (target.startsWith('https://')) return new Response('{}', { status: 404 });
      return realFetch(url, init);
    });

    const config = {
      ...parseEnv({
        NODE_ENV: 'test',
        DATA_DIR: tempDir('dbk-notify-'),
        DEMO_MODE: 'true',
        PUBLIC_URL: 'https://beacon.example',
      }),
      secretKey: SECRET_KEY,
    };
    app = await createApp(config, { database: t.db, logger: false });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const owner = new Browser(`127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`);
    await owner.json('/api/auth/dev', { method: 'POST', json: { name: 'owner' } });

    const plugin = await owner.json<PluginDto>('/api/admin/plugins', {
      method: 'POST',
      json: { source: 'catalog:discord-notify' },
    });
    expect(plugin).toMatchObject({ id: 'discord-notify', error: null });
    await owner.json(`/api/admin/plugins/discord-notify/enabled`, { method: 'PUT', json: { enabled: true } });

    const map = await owner.json<MapDto>('/api/maps', { method: 'POST', json: { name: 'Home chain' } });
    const path = `/api/plugins/discord-notify/maps/${map.id}`;
    await webhookFromBefore(map.id, { kinds: { connections: true } });
    const saved = await owner.json<DiscordNotifyStateDto>(path);
    expect(saved.destinations).toMatchObject([{ kind: 'webhook', label: 'Webhook “Alerts”' }]);
    expect(JSON.stringify(saved)).not.toContain('abcdefghijklmnop');

    // Two systems and a connection between them: the connection is a notification.
    await owner.json<MapSystemDto>(`/api/maps/${map.id}/systems`, {
      method: 'POST',
      json: { solarSystemId: 31002238 },
    });
    await owner.json<MapSystemDto>(`/api/maps/${map.id}/systems`, {
      method: 'POST',
      json: { solarSystemId: 30002537 },
    });
    await owner.json(`/api/maps/${map.id}/connections`, {
      method: 'POST',
      json: { source: 31002238, target: 30002537 },
    });
    await vi.waitFor(async () => {
      await app.get(EventConsumers).wake();
      expect((await owner.json<DiscordNotifyStateDto>(path)).status.pending).toBe(1);
    });

    // The test post goes out at once, without waiting for a batch.
    expect(await owner.json(`${path}/test`, { method: 'POST' })).toEqual({ ok: true, error: null });
    expect(posted).toHaveLength(1);
    expect((posted[0]!.embeds as Array<{ title: string }>)[0]!.title).toBe('Darkbeacon is connected');

    // Somebody else on the instance may not see or change it.
    const other = new Browser(`127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`);
    await other.json('/api/auth/dev', { method: 'POST', json: { name: 'other' } });
    expect((await other.request(path)).status).toBe(404);
  });

  it('posts a ping sent on the map with its details, mentioning only what the map chose', async () => {
    const posted: Array<Record<string, unknown>> = [];
    vi.stubGlobal('fetch', async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      if (target === HOOK) return new Response(JSON.stringify({ name: 'Alerts' }), { status: 200 });
      if (target === `${HOOK}?wait=true`) {
        posted.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return new Response(JSON.stringify({ id: 'm' }), { status: 200 });
      }
      if (target.startsWith('https://')) return new Response('{}', { status: 404 });
      return realFetch(url, init);
    });
    const config = {
      ...parseEnv({
        NODE_ENV: 'test',
        DATA_DIR: tempDir('dbk-notify-'),
        DEMO_MODE: 'true',
        PUBLIC_URL: 'https://beacon.example',
      }),
      secretKey: SECRET_KEY,
    };
    app = await createApp(config, { database: t.db, logger: false });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const owner = new Browser(`127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`);
    await owner.json('/api/auth/dev', { method: 'POST', json: { name: 'owner' } });
    await owner.json('/api/admin/plugins', { method: 'POST', json: { source: 'catalog:discord-notify' } });
    await owner.json(`/api/admin/plugins/discord-notify/enabled`, { method: 'PUT', json: { enabled: true } });
    const map = await owner.json<MapDto>('/api/maps', { method: 'POST', json: { name: 'Home chain' } });
    const path = `/api/plugins/discord-notify/maps/${map.id}`;
    await webhookFromBefore(map.id, {
      mentions: {
        strategic: { here: true, everyone: false, roles: [] },
        peacetime: { here: false, everyone: false, roles: [] },
      },
    });
    const saved = await owner.json<DiscordNotifyStateDto>(path);
    // Settings from before with nothing chosen posted pings and nothing else.
    expect(saved.destinations.map((d) => d.kinds)).toEqual([['strategic', 'peacetime']]);
    await owner.json<MapSystemDto>(`/api/maps/${map.id}/systems`, {
      method: 'POST',
      json: { solarSystemId: 31002238 },
    });
    await owner.json(`/api/maps/${map.id}/notifications`, {
      method: 'POST',
      json: {
        title: 'Hostiles @everyone',
        body: 'Form up <@&123> now',
        level: 'strategic',
        fields: {
          fc: 'Ayla Vex',
          formup: 31002238,
          comms: 'Op 1 https://discord.gg/op1',
          doctrine: 'Ferox fleet',
        },
      },
    });
    await vi.waitFor(async () => {
      await app.get(EventConsumers).wake();
      expect((await owner.json<DiscordNotifyStateDto>(path)).status.pending).toBe(1);
    });
    await vi.waitFor(
      async () => {
        await app.get(EventConsumers).wake();
        expect(posted).toHaveLength(1);
      },
      { timeout: 20_000, interval: 500 },
    );
    const body = posted[0]!;
    expect(body.content).toBe('@here');
    expect(body.allowed_mentions).toEqual({ parse: ['everyone'] });
    const embed = (body.embeds as Array<Record<string, unknown>>)[0]!;
    expect(embed).toMatchObject({
      author: { name: 'Home chain' },
      title: 'Hostiles @everyone',
      description: 'Form up <@&123> now',
      fields: [
        { name: 'Level', value: 'Strategic' },
        {
          name: 'Where',
          value: expect.stringMatching(
            /^\[J\d+[^\]]*\]\(https:\/\/beacon\.example\/m\/.+\?system=31002238\)$/,
          ),
        },
        { name: 'FC', value: 'Ayla Vex' },
        { name: 'Comms', value: 'Op 1 [discord.gg/op1](https://discord.gg/op1)' },
        { name: 'Doctrine', value: 'Ferox fleet' },
      ],
      footer: { text: expect.stringMatching(/^Sent by .+$/) },
      timestamp: expect.any(String),
    });
  }, 40_000);
  it('lets a map admin bind only Discord servers and channels their own Discord user manages', async () => {
    const network = new FakeNetwork();
    const config = {
      ...parseEnv({
        NODE_ENV: 'test',
        DATA_DIR: tempDir('dbk-notify-'),
        DEMO_MODE: 'true',
        PUBLIC_URL: 'https://beacon.example',
        DISCORD_CLIENT_ID: DISCORD_CLIENT.clientId,
        DISCORD_CLIENT_SECRET: DISCORD_CLIENT.clientSecret,
      }),
      secretKey: SECRET_KEY,
    };
    app = await createApp(config, { database: t.db, logger: false, fetch: network.fetch });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const base = `127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
    const owner = new Browser(base);
    await owner.json('/api/auth/dev', { method: 'POST', json: { name: 'owner' } });
    await owner.json('/api/admin/settings', { method: 'PATCH', json: { loginMethod: 'eve' } });
    await owner.json('/api/admin/plugins', { method: 'POST', json: { source: 'catalog:discord-notify' } });
    await owner.json(`/api/admin/plugins/discord-notify/enabled`, { method: 'PUT', json: { enabled: true } });

    // A public bot on two unrelated servers. On Hard Knocks the owner's Discord user keeps
    // channels (Manage Channels), except #kills; the other alliance's server they are not on.
    network.botTokens.add('b'.repeat(40));
    network.botGuilds.push(
      { id: '500', name: 'Hard Knocks', icon: null },
      { id: '700', name: 'Other', icon: null },
    );
    network.botGuildDetails.set('500', {
      ownerId: '1',
      roles: [
        { id: '500', permissions: '1024' },
        { id: '510', permissions: '32' }, // Manage Server
        { id: '520', permissions: '16' }, // Manage Channels
      ],
    });
    network.botChannels.set('500', [
      { id: '601', name: 'alerts', type: 0, position: 0 },
      {
        id: '602',
        name: 'kills',
        type: 0,
        position: 1,
        permission_overwrites: [{ id: '520', type: 0, allow: '0', deny: '16' }],
      },
    ]);
    network.botChannels.set('700', [{ id: '701', name: 'general', type: 0, position: 0 }]);
    await owner.json('/api/admin/discord-bot', { method: 'PUT', json: { token: 'b'.repeat(40) } });

    const map = await owner.json<MapDto>('/api/maps', { method: 'POST', json: { name: 'Home chain' } });
    const path = `/api/plugins/discord-notify/maps/${map.id}`;
    const bind = (guildId: string, channelId: string) =>
      owner.request(path, { method: 'PUT', json: { destinations: [{ guildId, channelId, kinds: [] }] } });

    // Without a Discord account connected, nothing is offered and nothing binds.
    expect(await owner.json<DiscordNotifyGuildsDto>(`${path}/guilds`)).toEqual({ linked: false, guilds: [] });
    expect((await bind('500', '601')).status).toBe(400);
    const state = await owner.json<DiscordNotifyStateDto>(path);
    expect(new URL(state.installUrl!).searchParams.get('redirect_uri')).toBe(
      'https://beacon.example/api/discord/installed',
    );

    // Connecting Discord on an EVE instance asks who you are, nothing more, and keeps no tokens.
    const start = await owner.request('/api/auth/discord/connect?returnTo=/account');
    expect(new URL(start.headers.get('location')!).searchParams.get('scope')).toBe('identify');
    const user = { id: '3001', username: 'owner#1', global_name: 'Owner', avatar: null };
    expect(
      await owner.oauth('/api/auth/discord/connect?returnTo=/account', (c) =>
        network.approveDiscord(user, c),
      ),
    ).toBe('/account');
    expect(
      await t.db
        .db<{ discord_link: { account_id: string } }>()
        .selectFrom('discord_link')
        .selectAll()
        .execute(),
    ).toEqual([]);
    network.botMembers.set('500:3001', ['520']);

    // Only Hard Knocks is offered (the bot is on the other server too), and there only #alerts.
    expect(await owner.json<DiscordNotifyGuildsDto>(`${path}/guilds`)).toEqual({
      linked: true,
      guilds: [{ id: '500', name: 'Hard Knocks', iconUrl: null, manage: 'channels' }],
    });
    expect(await owner.json<DiscordChannelDto[]>(`${path}/guilds/500/channels`)).toEqual([
      { id: '601', name: 'alerts', kind: 'text', category: null },
    ]);
    // The core pickers show a map admin only servers they are on, too.
    expect((await owner.json<Array<{ id: string }>>('/api/discord/guilds')).map((g) => g.id)).toEqual([
      '500',
      '700',
    ]);

    expect((await bind('700', '701')).status).toBe(400);
    expect((await bind('500', '602')).status).toBe(400);
    const bound = await owner.json<DiscordNotifyStateDto>(path, {
      method: 'PUT',
      json: { destinations: [{ guildId: '500', channelId: '601', kinds: [] }] },
    });
    expect(bound.destinations).toMatchObject([{ label: '#alerts on Hard Knocks', guildId: '500' }]);
    expect(await owner.json(`${path}/test`, { method: 'POST' })).toEqual({ ok: true, error: null });
    expect(network.discordMessages.map((m) => m.to)).toEqual(['601']);

    // Someone else on the instance, not on the map, gets nothing.
    const other = new Browser(base);
    await other.json('/api/auth/dev', { method: 'POST', json: { name: 'other' } });
    expect((await other.request(`${path}/guilds`)).status).toBe(404);

    // The owner's role on the server is taken away: the next test send asks Discord again.
    network.botMembers.set('500:3001', []);
    expect(await owner.json(`${path}/test`, { method: 'POST' })).toMatchObject({ ok: false });
    expect((await owner.json<DiscordNotifyStateDto>(path)).destinations[0]!.blocked).toMatch(
      /may no longer configure/,
    );
    expect(network.discordMessages).toHaveLength(1);

    // The bot leaves the server: the map says so.
    network.botMembers.set('500:3001', ['510']);
    network.botGuilds.splice(0, 1);
    const gone = await owner.json<{ ok: boolean; error: string }>(`${path}/test`, { method: 'POST' });
    expect(gone.error).toMatch(/removed from Hard Knocks/);
  });

  it("comes back from adding the bot to the map's Discord settings with the server picked", async () => {
    const config = {
      ...parseEnv({ NODE_ENV: 'test', DATA_DIR: tempDir('dbk-notify-'), DEMO_MODE: 'true' }),
      secretKey: SECRET_KEY,
    };
    app = await createApp(config, { database: t.db, logger: false });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const browser = new Browser(`127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`);
    const back = await browser.request('/api/discord/installed?state=home-chain&guild_id=500&code=x');
    expect(back.status).toBe(302);
    expect(back.headers.get('location')).toBe('/m/home-chain?settings=discord&guild=500');
    const odd = await browser.request('/api/discord/installed?state=../admin&guild_id=x');
    expect(odd.headers.get('location')).toBe('/');
  });
  it('keeps a personal route alert off the map stream and webhooks, and still posts it with the mention', async () => {
    const network = new FakeNetwork();
    const config = {
      ...parseEnv({
        NODE_ENV: 'test',
        DATA_DIR: tempDir('dbk-notify-'),
        DEMO_MODE: 'true',
        PUBLIC_URL: 'https://beacon.example',
        DISCORD_CLIENT_ID: DISCORD_CLIENT.clientId,
        DISCORD_CLIENT_SECRET: DISCORD_CLIENT.clientSecret,
      }),
      secretKey: SECRET_KEY,
    };
    app = await createApp(config, { database: t.db, logger: false, fetch: network.fetch });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const owner = new Browser(`127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`);
    await owner.json('/api/auth/dev', { method: 'POST', json: { name: 'owner' } });
    await owner.json('/api/admin/settings', { method: 'PATCH', json: { loginMethod: 'eve' } });
    await owner.json('/api/admin/plugins', { method: 'POST', json: { source: 'catalog:discord-notify' } });
    await owner.json(`/api/admin/plugins/discord-notify/enabled`, { method: 'PUT', json: { enabled: true } });
    network.botTokens.add('b'.repeat(40));
    network.botGuilds.push({ id: '500', name: 'Hard Knocks', icon: null });
    network.botGuildDetails.set('500', { ownerId: '3001', roles: [{ id: '500', permissions: '1024' }] });
    network.botChannels.set('500', [{ id: '601', name: 'alerts', type: 0, position: 0 }]);
    await owner.json('/api/admin/discord-bot', { method: 'PUT', json: { token: 'b'.repeat(40) } });
    const user = { id: '3001', username: 'owner#1', global_name: 'Owner', avatar: null };
    await owner.oauth('/api/auth/discord/connect?returnTo=/account', (c) => network.approveDiscord(user, c));
    network.botMembers.set('500:3001', []);

    const map = await owner.json<MapDto>('/api/maps', { method: 'POST', json: { name: 'Home chain' } });
    const path = `/api/plugins/discord-notify/maps/${map.id}`;
    await owner.json(path, {
      method: 'PUT',
      json: {
        destinations: [{ guildId: '500', channelId: '601', kinds: ['strategic', 'peacetime'] }],
      },
    });
    const hook = await owner.json<{ id: string }>(`/api/maps/${map.id}/webhooks`, {
      method: 'POST',
      json: { url: 'https://hooks.example/darkbeacon', events: ['notification.*'] },
    });
    const me = await owner.json<{ account: { id: string } }>('/api/accounts/me');

    // A route alert for the owner alone, and an alert for everyone on the map.
    const inbox = app.get(Inbox);
    await inbox.raise({
      mapId: map.id,
      kind: 'route',
      severity: 'info',
      title: 'Route to Amarr: 3 jumps, high-sec only',
      body: '3 jumps from the exit Amamake (0.7).',
      url: null,
      author: null,
      accountId: me.account.id,
      data: { alertId: 'w1', destinationSystemId: 30002187, exitSystemId: 30002537, jumps: 3, from: 'chain' },
    });
    await inbox.raise({
      mapId: map.id,
      kind: 'alert',
      severity: 'danger',
      title: 'Hostiles',
      body: '',
      url: null,
      author: null,
    });
    const outbox = () =>
      t.db
        .db<{
          discord_notify_outbox: { kind: string; mention_user: string | null; destination: string | null };
        }>()
        .selectFrom('discord_notify_outbox')
        .select(['kind', 'mention_user', 'destination'])
        .orderBy('kind')
        .execute();
    await vi.waitFor(async () => {
      await app.get(EventConsumers).wake();
      expect(await outbox()).toHaveLength(2);
    });

    // Discord got both: the alert for the channel, the route alert as a direct message to the
    // owner's Discord user.
    expect(await outbox()).toEqual([
      { kind: 'peacetime', mention_user: null, destination: expect.any(String) },
      { kind: 'routes', mention_user: '3001', destination: 'dm' },
    ]);
    // The map's stream (what browsers and the events API read) has only the alert for everyone.
    const page = await owner.json<{ events: Array<{ type: string; data: { title: string } }> }>(
      `/api/maps/${map.id}/events?sinceSeq=0&limit=500`,
    );
    const raised = page.events.filter((e) => e.type === 'notification.raised').map((e) => e.data.title);
    expect(raised).toEqual(['Hostiles']);
    expect(JSON.stringify(page)).not.toContain('Route to Amarr');
    // Nobody can follow the personal stream.
    expect((await owner.request(`/api/streams/personal:${map.id}/snapshot`)).status).not.toBe(200);
    // Webhooks get only the alert for everyone.
    const deliveries = await owner.json<Array<{ eventType: string; eventId: string }>>(
      `/api/maps/${map.id}/webhooks/${hook.id}/deliveries`,
    );
    expect(deliveries.map((d) => d.eventType)).toEqual(['notification.raised']);
    const delivered = page.events.find((e) => e.type === 'notification.raised') as unknown as { id: string };
    expect(deliveries[0]!.eventId).toBe(delivered.id);
  });
});
