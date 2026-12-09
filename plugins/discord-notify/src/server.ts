// Runs from DATA_DIR/plugins, where no packages are installed: SDK imports are types only.
import type {
  ConnectionDto,
  DiscordChannelDto,
  DiscordMentionSet,
  DiscordNotifyGuildsDto,
  DiscordNotifyKind,
  DiscordNotifyRolesDto,
  DiscordNotifySettings,
  DiscordNotifyStateDto,
  DiscordRouteWatchesDto,
  DomainEvent,
  KillmailDto,
  MapSystemDto,
  NotificationRaisedDto,
  PingDto,
  PluginContext,
  PluginHttpRequest,
  PluginHttpResponse,
  ServerPlugin,
  UpdateDiscordNotifyRequest,
  WayHomeDto,
} from '@darkbeacon/plugin-sdk';
import { deliver, webhookInfo, type Fetch } from './deliver.js';
import {
  arrival,
  connectionAdded,
  connectionChanged,
  exitOf,
  killInChain,
  notificationNote,
  rallyPing,
  systemMarkedHostile,
  testNote,
  wayHomeNote,
  type Embed,
  type MapView,
  type NewExit,
  type Note,
} from './describe.js';
import {
  DEFAULT_SETTINGS,
  inQuietHours,
  isPingKind,
  mentionsNobody,
  NO_MENTIONS,
  parseUpdate,
  PING_KINDS,
  QUIET_HOURS_KINDS,
  RequestError,
  unionMentions,
  withDefaults,
} from './settings.js';
import { Store, type MapConfig, type OutboxRow, type Target } from './store.js';

type Ports = 'maps' | 'universe' | 'db' | 'discord' | 'clock';
type Ctx = PluginContext<Ports>;

export interface DiscordNotifyOptions {
  fetch?: Fetch;
  /** Messages wait this long for others to share one post (burst batching). */
  batchMs?: number;
  /** How often the outbox is looked at. */
  tickMs?: number;
}

/** At most this many embeds per Discord message. */
const EMBEDS_PER_MESSAGE = 10;
/** Retries after a failed post: 10 s, 1 min, 5 min; then the message is given up. */
const RETRIES = [10_000, 60_000, 5 * 60_000];
/** Events older than this when they are read (a plugin switched on again) are not posted. */
const STALE_MS = 10 * 60_000;
/**
 * The way home is posted once the map has been quiet this long since it last changed: chains
 * change in bursts while scouts map, and one message after the burst is what a fleet reads.
 */
export const WAY_HOME_QUIET_MS = 10 * 60_000;
/**
 * A new exit waits this long at most for the way home routed through it, then goes out with the
 * last one known.
 */
export const EXIT_WAIT_MS = 60_000;
/** Map data (systems, connections) is read again after this long. */
const VIEW_TTL_MS = 5_000;
/**
 * A bot channel's binding is checked again this often (the bot still on the server, whoever
 * connected it still allowed to configure it); while it is held up, every minute.
 */
export const VERIFY_EVERY_MS = 10 * 60_000;
const VERIFY_BLOCKED_EVERY_MS = 60_000;

const EVENTS = [
  'connection.added',
  'connection.updated',
  'connection.removed',
  'system.added',
  'system.updated',
  'system.removed',
  'signature.added',
  'signature.updated',
  'signature.removed',
  'ping.created',
  'character.jumped',
  'kill.reported',
  'map.removed',
  'routes.way_home_changed',
  // Route alerts (way-home watches) come through the bell as `notification.raised` (kind
  // route), once per new route; their `routes.watch_*` events are not posted again.
  'notification.raised',
  // A ping its sender took back (Undo): it is not posted unless it went out already.
  'alert.retracted',
];

/** New exits waiting to go out as one way home (exits opened within one batch window). */
interface PendingExits {
  since: number;
  exits: NewExit[];
  connections: ConnectionDto[];
}

interface MapData {
  view: MapView;
  connections: ConnectionDto[];
  at: number;
}

type Flags = Pick<ConnectionDto, 'timeStatus' | 'massStatus' | 'dangerous' | 'bubbled'>;

/** The plugin; `createDiscordNotify()` is its default export, options are for tests. */
export function createDiscordNotify(options: DiscordNotifyOptions = {}): ServerPlugin<Ports> {
  let app: DiscordNotify | null = null;
  return {
    register(ctx) {
      app = new DiscordNotify(ctx, options);
      app.start();
    },
    async dispose() {
      await app?.stop();
      app = null;
    },
  };
}

export class DiscordNotify {
  private readonly store: Store;
  private readonly fetch: Fetch;
  private readonly batchMs: number;
  private readonly maps = new Map<string, MapData>();
  private readonly names = new Map<number, string>();
  private timers: NodeJS.Timeout[] = [];
  private flushing: Promise<void> | null = null;
  /** Maps with new exits waiting for their way home (also kept in the plugin's memory). */
  private readonly exitMaps = new Set<string>();

  constructor(
    private readonly ctx: Ctx,
    private readonly options: DiscordNotifyOptions,
  ) {
    this.store = new Store(ctx.ports.db, ctx.secrets);
    this.fetch = options.fetch ?? ((url, init) => fetch(url, init));
    this.batchMs = options.batchMs ?? 10_000;
  }

  private now(): number {
    return this.ctx.ports.clock.now();
  }

  private counter = 0;

  /** Outbox ids sort in the order the notes were made (the outbox is read by time, then id). */
  private nextId(): string {
    this.counter = (this.counter + 1) % 1_000_000;
    return `${this.now().toString(36).padStart(10, '0')}-${String(this.counter).padStart(6, '0')}-${crypto.randomUUID()}`;
  }

  start(): void {
    const { ctx } = this;
    ctx.consume({ name: 'events', events: EVENTS, handle: (event) => this.onEvent(event) });
    ctx.http.route({
      method: 'GET',
      path: '/maps/:mapId',
      handler: (r) => this.guard(r, () => this.state(r.params.mapId!)),
    });
    ctx.http.route({
      method: 'PUT',
      path: '/maps/:mapId',
      handler: (r) => this.guard(r, () => this.update(r.params.mapId!, r.body, r)),
    });
    ctx.http.route({
      method: 'POST',
      path: '/maps/:mapId/test',
      handler: (r) => this.guard(r, () => this.test(r.params.mapId!)),
    });
    // The servers and channels the caller's own Discord user may point this map at.
    ctx.http.route({
      method: 'GET',
      path: '/maps/:mapId/guilds',
      handler: (r) => this.guard(r, () => this.guilds(r.params.mapId!, r.accountId!, r.query.guild)),
    });
    ctx.http.route({
      method: 'GET',
      path: '/maps/:mapId/guilds/:guildId/channels',
      handler: (r) => this.guard(r, () => this.channels(r.accountId!, r.params.guildId!)),
    });
    // The connected server's roles pings may mention, to whoever may configure the channel.
    ctx.http.route({
      method: 'GET',
      path: '/maps/:mapId/roles',
      handler: (r) => this.guard(r, () => this.roles(r.params.mapId!, r.accountId!)),
    });
    // Members setting a way-home watch see whether it will reach Discord.
    ctx.http.route({
      method: 'GET',
      path: '/maps/:mapId/route-watches',
      handler: async (r): Promise<PluginHttpResponse> => {
        if (!r.accountId) return error(401, 'unauthenticated', 'Sign in first');
        if (r.mapRole === null || r.mapRole === 'blocked') return error(404, 'not_found', 'Map not found');
        if (r.mapRole === 'viewer') return error(403, 'forbidden', 'Only members set way-home watches');
        return { status: 200, body: await this.routeWatches(r.params.mapId!) };
      },
    });
    ctx.http.route({
      method: 'POST',
      path: '/maps/:mapId/test-way-home',
      handler: (r) => this.guard(r, () => this.testWayHome(r.params.mapId!)),
    });
    // Notifications other plugins send through the core notifier reach the bell, which keeps them
    // for the map: they come here as `notification.raised` (peacetime pings), once.
    // Background work runs on one replica only (the leader); hosts before SDK 1.1 have one process.
    const leader = () => ctx.isLeader?.() ?? true;
    const every = (ms: number, work: () => Promise<unknown>) => {
      let busy = false;
      const timer = setInterval(() => {
        if (busy || !leader()) return;
        busy = true;
        work()
          .catch((error: unknown) => ctx.logger.error(message(error)))
          .finally(() => (busy = false));
      }, ms);
      timer.unref?.();
      this.timers.push(timer);
    };
    every(this.options.tickMs ?? 2_000, () => this.flush());
    every(60_000, () => this.digests());
    every(60 * 60_000, () => this.store.prune(this.now()));
    ctx.logger.info('ready');
  }

  async stop(): Promise<void> {
    for (const timer of this.timers.splice(0)) clearInterval(timer);
    await this.flushing;
  }

  // ---- HTTP ------------------------------------------------------------------------------------

  private async guard(request: PluginHttpRequest, work: () => Promise<unknown>): Promise<PluginHttpResponse> {
    if (!request.accountId) return error(401, 'unauthenticated', 'Sign in first');
    // Maps the caller cannot see are not found, as everywhere else.
    if (request.mapRole === null || request.mapRole === 'blocked')
      return error(404, 'not_found', 'Map not found');
    if (request.mapRole !== 'admin') return error(403, 'forbidden', 'Only map admins manage notifications');
    try {
      return { status: 200, body: await work() };
    } catch (failure) {
      if (failure instanceof RequestError) return error(400, 'validation', failure.message);
      throw failure;
    }
  }

  async state(mapId: string): Promise<DiscordNotifyStateDto> {
    const { discord, maps } = this.ctx.ports;
    const [config, status, pending, bot, map] = await Promise.all([
      this.store.config(mapId),
      this.store.status(mapId),
      this.store.pendingCount(mapId),
      discord.available(),
      maps.getMap(mapId),
    ]);
    const settings = config?.settings ?? DEFAULT_SETTINGS;
    const target = config?.target ?? null;
    const guild =
      target?.kind === 'channel'
        ? {
            id: target.guildId,
            name:
              (await this.store.remember<string>(mapId, `guild-name:${target.guildId}`)) ?? 'Discord server',
            present: (await discord.guildPresent?.(target.guildId).catch(() => true)) ?? true,
          }
        : null;
    const channelLabels: Partial<Record<DiscordNotifyKind, string>> = {};
    for (const [kind, channelId] of Object.entries(settings.channels ?? {})) {
      if (!channelId) continue;
      channelLabels[kind as DiscordNotifyKind] =
        (await this.store.remember<string>(mapId, `channel-label:${channelId}`)) ?? 'A channel';
    }
    const mentions = PING_KINDS.some((k) => !mentionsNobody(settings.mentions[k]));
    const installUrl =
      bot && map ? await discord.installUrl?.({ mapSlug: map.slug, mentions }).catch(() => null) : null;
    // Whether the bot may mention @here and @everyone where each ping level goes.
    let mentionEveryone: DiscordNotifyStateDto['mentionEveryone'] = null;
    if (config && target?.kind === 'channel' && discord.canMentionEveryone) {
      const [strategic, peacetime] = await Promise.all(
        PING_KINDS.map((k) => {
          const t = targetOf(config, k);
          return t.kind === 'channel'
            ? discord.canMentionEveryone!(t.guildId, t.channelId).catch(() => null)
            : null;
        }),
      );
      mentionEveryone = { strategic: strategic ?? null, peacetime: peacetime ?? null };
    }
    return {
      ...settings,
      target: target
        ? {
            kind: target.kind,
            label: config?.targetLabel ?? (target.kind === 'webhook' ? 'Webhook' : 'Discord channel'),
            guildId: target.kind === 'channel' ? target.guildId : null,
            channelId: target.kind === 'channel' ? target.channelId : null,
          }
        : null,
      bot,
      channelLabels,
      guild,
      installUrl: installUrl ?? null,
      mentionEveryone,
      status: {
        lastSentAt: num(status?.last_sent_at),
        lastError: status?.last_error ?? null,
        lastErrorAt: num(status?.last_error_at),
        pending,
        blocked: status?.blocked ?? null,
      },
    };
  }

  /**
   * The servers the caller's own Discord user may bind (the bot is public: it is in servers of
   * people who have nothing to do with this map). `hint` is a server just added to Discord.
   */
  async guilds(mapId: string, accountId: string, hint?: string): Promise<DiscordNotifyGuildsDto> {
    const { discord } = this.ctx.ports;
    if (!discord.bindableGuilds) return { linked: true, guilds: [] };
    const config = await this.store.config(mapId);
    const include = [
      ...(hint && /^\d{1,20}$/.test(hint) ? [hint] : []),
      ...(config?.target?.kind === 'channel' ? [config.target.guildId] : []),
    ];
    const guilds = await discord.bindableGuilds(accountId, include);
    return guilds === null ? { linked: false, guilds: [] } : { linked: true, guilds };
  }

  async channels(accountId: string, guildId: string): Promise<DiscordChannelDto[]> {
    if (!/^\d{1,20}$/.test(guildId)) throw new RequestError('Pick a server');
    return (await this.ctx.ports.discord.bindableChannels?.(accountId, guildId)) ?? [];
  }

  /**
   * The connected server's roles for the mention pickers: only for someone whose own Discord user
   * may configure the connected channel, as connecting it asked (another server's roles never
   * reach this map's admins).
   */
  async roles(mapId: string, accountId: string): Promise<DiscordNotifyRolesDto> {
    const config = await this.store.config(mapId);
    const target = config?.target;
    if (target?.kind !== 'channel')
      throw new RequestError('Roles need a channel connected through the Darkbeacon bot');
    const { discord } = this.ctx.ports;
    if (!discord.bindableRoles) return { linked: true, roles: [] };
    const result = await discord.bindableRoles(accountId, target.guildId, target.channelId);
    if (result === null) return { linked: false, roles: [] };
    if (!result.ok) throw new RequestError(result.message);
    return { linked: true, roles: result.roles };
  }

  /**
   * Roles newly chosen for mentions must be roles of the connected server, offered to the caller
   * (the same check as `roles`); roles already chosen stay without asking Discord again.
   */
  private async checkRoles(
    target: Target | null,
    before: readonly string[],
    chosen: readonly string[],
    accountId: string | null,
  ): Promise<void> {
    const added = chosen.filter((r) => !before.includes(r));
    if (added.length === 0) return;
    if (target?.kind !== 'channel')
      throw new RequestError('Mentioning roles needs a channel connected through the Darkbeacon bot');
    const { discord } = this.ctx.ports;
    if (!discord.bindableRoles) return;
    if (!accountId) throw new RequestError('Sign in first');
    const result = await discord.bindableRoles(accountId, target.guildId, target.channelId);
    if (result === null) throw new RequestError('Connect your Discord account first');
    if (!result.ok) throw new RequestError(result.message);
    const known = new Set(result.roles.map((r) => r.id));
    if (added.some((r) => !known.has(r))) throw new RequestError('Pick roles of the connected server');
  }

  async update(mapId: string, body: unknown, request?: PluginHttpRequest): Promise<DiscordNotifyStateDto> {
    const patch: UpdateDiscordNotifyRequest = parseUpdate(body);
    const saved = await this.store.config(mapId);
    const current: MapConfig = saved ?? {
      mapId,
      settings: DEFAULT_SETTINGS,
      target: null,
      targetLabel: null,
      boundBy: null,
    };
    let target = current.target;
    let targetLabel = current.targetLabel;
    let boundBy = current.boundBy ?? null;
    let channels: Partial<Record<DiscordNotifyKind, string>> = { ...current.settings.channels };
    let mentions = current.settings.mentions;
    let bound = false;
    if (patch.target === null) {
      target = null;
      targetLabel = null;
      boundBy = null;
      channels = {};
    } else if (patch.target) {
      if (patch.target.kind === 'webhook') {
        // Whoever has a channel's webhook URL already controls that channel.
        const info = await webhookInfo(patch.target.url, this.fetch);
        if (!info) throw new RequestError('Discord does not know this webhook. Copy its URL again.');
        target = { kind: 'webhook', url: patch.target.url };
        targetLabel = `Webhook “${info.name}”`;
        boundBy = null;
        channels = {};
        mentions = withoutRoles(mentions);
      } else {
        if (!(await this.ctx.ports.discord.available()))
          throw new RequestError('No Discord bot is connected');
        const { guildId, channelId } = patch.target;
        targetLabel = await this.allowed(mapId, request?.accountId ?? null, guildId, channelId);
        if (current.target?.kind !== 'channel' || current.target.guildId !== guildId) {
          // Another server: its channels and roles are not this one's.
          channels = {};
          mentions = withoutRoles(mentions);
        }
        target = { kind: 'channel', guildId, channelId };
        boundBy = request?.accountId ?? null;
        bound = true;
      }
    }
    if (patch.channels) {
      for (const [kind, channelId] of Object.entries(patch.channels) as Array<
        [DiscordNotifyKind, string | null]
      >) {
        if (channelId === null || (target?.kind === 'channel' && channelId === target.channelId)) {
          delete channels[kind];
          continue;
        }
        if (target?.kind !== 'channel')
          throw new RequestError('A channel per kind needs the bot: connect a channel through it first');
        if (channels[kind] === channelId) continue;
        await this.allowed(mapId, request?.accountId ?? null, target.guildId, channelId);
        channels[kind] = channelId;
      }
    }
    if (patch.mentions) {
      for (const level of PING_KINDS)
        await this.checkRoles(
          target,
          mentions[level].roles,
          patch.mentions[level].roles,
          request?.accountId ?? null,
        );
      mentions = patch.mentions;
    }
    const { target: _, channels: __, mentions: ___, ...settingsPatch } = patch;
    const settings: DiscordNotifySettings = withDefaults({
      ...current.settings,
      ...settingsPatch,
      kinds: { ...current.settings.kinds, ...settingsPatch.kinds },
      mentions,
      channels,
    });
    await this.store.saveConfig({ mapId, settings, target, targetLabel, boundBy }, this.now());
    if (!target) await this.store.drop(mapId);
    // A channel connected by someone allowed to: whatever held posting up is over.
    if (bound) await this.store.saveStatus(mapId, { blocked: null, verified_at: this.now() });
    if (request) {
      // The target is recorded by its label; a webhook URL only as a fingerprint.
      const audited = (c: Pick<MapConfig, 'settings' | 'target' | 'targetLabel'>) => ({
        ...c.settings,
        channel: c.targetLabel,
        webhookUrl: c.target?.kind === 'webhook' ? c.target.url : null,
      });
      await this.ctx.audit.configChanged(request, {
        mapId,
        before: saved ? audited(saved) : null,
        after: audited({ settings, target, targetLabel }),
      });
    }
    return this.state(mapId);
  }

  /**
   * Whether the caller may point the map at a channel: their own Discord user must be allowed to
   * configure it (Manage Server, or Manage Channels there), asked of Discord now. Returns the
   * channel's label; remembers the names for the settings.
   */
  private async allowed(
    mapId: string,
    accountId: string | null,
    guildId: string,
    channelId: string,
  ): Promise<string> {
    const { discord } = this.ctx.ports;
    if (!discord.checkBind) {
      // A host before SDK 1.3 (a private bot): the bot seeing the channel is enough.
      const label = await discord.channelLabel(guildId, channelId);
      if (!label) throw new RequestError('The bot cannot see that channel');
      return label;
    }
    if (!accountId) throw new RequestError('Sign in first');
    const check = await discord.checkBind(accountId, guildId, channelId, { fresh: true });
    if (!check.ok) throw new RequestError(check.message);
    await this.store.memorize(mapId, `guild-name:${guildId}`, check.guildName);
    await this.store.memorize(mapId, `channel-label:${channelId}`, check.channelLabel);
    return check.channelLabel;
  }

  /**
   * Checks a bot binding again: the bot still on the server, and whoever connected the channel
   * still allowed to configure it (asked of Discord when `fresh`, else from the last minute's
   * answers). Holds posting up (`blocked`) while either is not so, and lets it go again once it
   * is. True when the map may post.
   */
  async verify(config: MapConfig, fresh = false): Promise<boolean> {
    const target = config.target;
    if (target?.kind !== 'channel') return true;
    const { discord } = this.ctx.ports;
    if (!discord.checkBind || !discord.guildPresent) return true;
    const status = await this.store.status(config.mapId);
    const now = this.now();
    const every = status?.blocked ? VERIFY_BLOCKED_EVERY_MS : VERIFY_EVERY_MS;
    const checkedAt = num(status?.verified_at);
    if (!fresh && checkedAt !== null && now - checkedAt < every) return !status?.blocked;
    let blocked: string | null = null;
    try {
      const guildName =
        (await this.store.remember<string>(config.mapId, `guild-name:${target.guildId}`)) ?? 'the server';
      if (!(await discord.guildPresent(target.guildId))) {
        blocked = `Darkbeacon was removed from ${guildName}. Add it to the server again, or connect another channel.`;
      } else if (config.boundBy) {
        const check = await discord.checkBind(config.boundBy, target.guildId, target.channelId, { fresh });
        if (!check.ok)
          blocked =
            check.reason === 'bot-not-in-guild'
              ? `Darkbeacon was removed from ${guildName}. Add it to the server again, or connect another channel.`
              : `Whoever connected this channel may no longer configure it (${check.message}). Connect it again.`;
      }
    } catch (error) {
      // Discord not answering is no reason to stop: keep what was known.
      this.ctx.logger.warn(`checking ${config.mapId}: ${message(error)}`);
      return !status?.blocked;
    }
    await this.store.saveStatus(config.mapId, { blocked, verified_at: now });
    if (blocked) await this.store.drop(config.mapId);
    return blocked === null;
  }
  /** Whether route alerts of the map reach Discord: a channel, switched on, the kind on. */
  async routeWatches(mapId: string): Promise<DiscordRouteWatchesDto> {
    const config = await this.store.config(mapId);
    return {
      posting: Boolean(config?.target && config.settings.enabled && config.settings.kinds.routes),
    };
  }

  /** Posts one message now (no batching) and records how it went. */
  async test(mapId: string): Promise<{ ok: boolean; error: string | null }> {
    const config = await this.store.config(mapId);
    if (!config?.target) throw new RequestError('Connect a channel first');
    const data = await this.mapData(mapId);
    if (!data) throw new RequestError('Map not found');
    // The binding is asked of Discord again before anything is posted.
    if (!(await this.verify(config, true))) {
      const status = await this.store.status(mapId);
      return { ok: false, error: status?.blocked ?? 'Posting is held up' };
    }
    const result = await this.send(config.target, [testNote(data.view, this.now()).embed], null, []);
    if (result.ok) await this.store.saveStatus(mapId, { last_sent_at: this.now() });
    else await this.store.saveStatus(mapId, { last_error: result.error, last_error_at: this.now() });
    return { ok: result.ok, error: result.ok ? null : result.error };
  }

  /** Posts the way home now, whatever was posted before (the Discord tab's test button). */
  async testWayHome(mapId: string): Promise<{ ok: boolean; error: string | null }> {
    const config = await this.store.config(mapId);
    if (!config?.target) throw new RequestError('Connect a channel first');
    const data = await this.mapData(mapId);
    if (!data) throw new RequestError('Map not found');
    const latest = await this.store.remember<WayHomeDto>(mapId, 'wayhome:latest');
    if (!latest?.home) throw new RequestError('Mark a system of the map as Home first');
    if (!(await this.verify(config, true))) {
      const status = await this.store.status(mapId);
      return { ok: false, error: status?.blocked ?? 'Posting is held up' };
    }
    const note = wayHomeNote(data.view, latest, this.now())!;
    const result = await this.send(config.target, [note.embed], null, []);
    if (result.ok) await this.store.saveStatus(mapId, { last_sent_at: this.now() });
    else await this.store.saveStatus(mapId, { last_error: result.error, last_error_at: this.now() });
    return { ok: result.ok, error: result.ok ? null : result.error };
  }

  // ---- Events ----------------------------------------------------------------------------------

  /** Runs in the transaction that moves the plugin's cursor: notes and memory commit together. */
  async onEvent(event: DomainEvent): Promise<void> {
    // A map's events, and what it holds for one member alone (`personal:<mapId>`).
    const mapId = /^(?:map|personal):(.+)$/.exec(event.stream)?.[1] ?? null;
    if (!mapId) return;
    if (event.type === 'map.removed') {
      this.maps.delete(mapId);
      await this.store.forgetMap(mapId);
      return;
    }
    if (event.type === 'alert.retracted') {
      await this.store.cancel(mapId, `notification:${(event.data as { id: string }).id}`);
      return;
    }
    if (event.type === 'routes.way_home_changed') {
      await this.store.memorize(mapId, 'wayhome:latest', event.data as WayHomeDto);
      await this.store.memorize(mapId, 'wayhome:latest-at', event.occurredAt);
    }
    const config = await this.store.config(mapId);
    if (!config?.settings.enabled || !config.target) return;
    this.maps.delete(mapId); // the map changed: read it again
    const data = await this.mapData(mapId);
    if (!data) return;
    const notes = await this.describe(event, data, config);
    if (this.now() - event.occurredAt > STALE_MS) return;
    await this.enqueue(config, notes, event.occurredAt);
  }

  private async describe(event: DomainEvent, data: MapData, config: MapConfig): Promise<Note[]> {
    const { view } = data;
    const mapId = view.map.id;
    const at = event.occurredAt;
    switch (event.type) {
      case 'connection.added': {
        const c = event.data as ConnectionDto;
        await this.store.memorize(mapId, `c:${c.id}`, flags(c));
        await this.markDigest(config);
        // A new exit is told as the way home through it, once that is routed; several exits
        // opened within one batch window go out as one.
        const exit = exitOf(view, c);
        const home = await this.store.remember<WayHomeDto>(mapId, 'wayhome:latest');
        if (exit && config.settings.kinds.connections && home?.home && this.now() - at <= STALE_MS) {
          const pending = (await this.store.remember<PendingExits>(mapId, 'exits:pending')) ?? {
            since: at,
            exits: [],
            connections: [],
          };
          pending.exits.push(exit);
          pending.connections.push(c);
          await this.store.memorize(mapId, 'exits:pending', pending);
          this.exitMaps.add(mapId);
          return [];
        }
        return [connectionAdded(view, c, at)];
      }
      case 'connection.updated': {
        const c = event.data as ConnectionDto;
        const before = await this.store.remember<Flags>(mapId, `c:${c.id}`);
        await this.store.memorize(mapId, `c:${c.id}`, flags(c));
        return connectionChanged(view, before, c, at);
      }
      case 'connection.removed':
        await this.store.forget(mapId, `c:${(event.data as { id: string }).id}`);
        await this.markDigest(config);
        return [];
      case 'system.added':
      case 'system.updated': {
        const s = event.data as MapSystemDto;
        const before = await this.store.remember<string>(mapId, `s:${s.solarSystemId}`);
        await this.store.memorize(mapId, `s:${s.solarSystemId}`, s.status);
        if (before !== s.status) await this.markDigest(config);
        return s.status === 'hostile' && before !== 'hostile' && event.type === 'system.updated'
          ? [systemMarkedHostile(view, s, at)]
          : [];
      }
      case 'system.removed':
      case 'signature.added':
      case 'signature.updated':
      case 'signature.removed':
        await this.markDigest(config);
        return [];
      case 'routes.way_home_changed':
        if (config.settings.kinds.wayHome) await this.store.memorize(mapId, 'wayhome:pending', { since: at });
        return [];
      case 'ping.created':
        return [rallyPing(view, event.data as PingDto, at)];
      case 'notification.raised':
        // What the bell kept: alerts (pings), structures in trouble, route alerts.
        return [notificationNote(view, event.data as NotificationRaisedDto)];
      case 'kill.reported': {
        // The core reports a kill on every map showing the system; the kind is opt-in per map.
        const kill = event.data as KillmailDto;
        if (!config.settings.kinds.kills || view.systems.get(kill.solarSystemId)?.visible !== true) return [];
        return [killInChain(view, await this.namedKill(kill))];
      }
      case 'character.jumped': {
        const jump = event.data as { characterId: number; from: number; to: number };
        const inChain = (id: number) => view.systems.get(id)?.visible === true;
        if (!inChain(jump.to) || inChain(jump.from)) return [];
        const name = (await this.characterNames([jump.characterId])).get(jump.characterId) ?? 'A pilot';
        return [arrival(view, name, jump.to, at)];
      }
      default:
        return [];
    }
  }

  /**
   * Stores the notes the map wants; quiet hours let only urgent ones and route alerts through,
   * without mentions. A route alert mentions the Discord user of the one who set it.
   */
  private async enqueue(config: MapConfig, notes: readonly Note[], at: number): Promise<void> {
    const { settings } = config;
    const quiet = inQuietHours(settings.quietHours, at);
    // A note of an urgent kind that is not urgent itself (a peacetime alert) waits out quiet hours.
    const wanted = notes.filter(
      (n) => settings.kinds[n.kind] && (!quiet || (QUIET_HOURS_KINDS.includes(n.kind) && n.urgent !== false)),
    );
    const rows = [];
    for (const n of wanted) {
      rows.push({
        id: this.nextId(),
        mapId: config.mapId,
        kind: n.kind,
        // Only pings mention, whoever the map chose for their level.
        mention: !quiet && isPingKind(n.kind) && !mentionsNobody(settings.mentions[n.kind]),
        mentionUser: n.ping && !quiet ? await this.discordUserOf(n.ping.accountId) : null,
        embed: n.embed,
        dedupKey: n.key ?? null,
        createdAt: this.now(),
      });
    }
    await this.store.enqueue(rows);
  }

  /** The Discord user an account signed in with; null without one (or on hosts before SDK 1.2). */
  private async discordUserOf(accountId: string): Promise<string | null> {
    try {
      return (await this.ctx.ports.discord.userOf?.(accountId)) ?? null;
    } catch {
      return null;
    }
  }

  /** A change of the chain restarts the quiet period of a way home waiting to be posted. */
  private async markDigest(config: MapConfig): Promise<void> {
    if (!config.settings.kinds.wayHome) return;
    if (await this.store.remember(config.mapId, 'wayhome:pending'))
      await this.store.memorize(config.mapId, 'wayhome:pending', { since: this.now() });
  }

  // ---- Sending ---------------------------------------------------------------------------------

  /** Posts every batch that is due: older than the batch window, or a full message. */
  flush(): Promise<void> {
    this.flushing ??= this.flushOnce().finally(() => (this.flushing = null));
    return this.flushing;
  }

  private async flushOnce(): Promise<void> {
    await this.exitPosts();
    const now = this.now();
    const rows = await this.store.pending(now);
    const byMap = new Map<string, OutboxRow[]>();
    for (const row of rows) byMap.set(row.mapId, [...(byMap.get(row.mapId) ?? []), row]);
    for (const [mapId, list] of byMap) {
      const fresh = list.every((r) => r.attempts === 0 && now - r.createdAt < this.batchMs);
      if (fresh && list.length < EMBEDS_PER_MESSAGE) continue;
      const config = await this.store.config(mapId);
      if (!config?.settings.enabled || !config.target) {
        await this.store.drop(mapId);
        continue;
      }
      // The bot is public: a map posts only while its binding still holds.
      if (!(await this.verify(config))) continue;
      // Each kind goes to its own channel when it has one, the rest to the connected channel.
      const byTarget = new Map<string, { target: Target; rows: OutboxRow[] }>();
      for (const row of list) {
        const target = targetOf(config, row.kind);
        const key = target.kind === 'channel' ? target.channelId : 'webhook';
        const group = byTarget.get(key) ?? { target, rows: [] };
        group.rows.push(row);
        byTarget.set(key, group);
      }
      for (const { target, rows } of byTarget.values()) {
        for (let i = 0; i < rows.length; i += EMBEDS_PER_MESSAGE) {
          await this.post(config, target, rows.slice(i, i + EMBEDS_PER_MESSAGE));
        }
      }
    }
  }

  private async post(config: MapConfig, target: Target, rows: OutboxRow[]): Promise<void> {
    const quiet = inQuietHours(config.settings.quietHours, this.now());
    // The pings in the message mention whoever the map chose for their levels, now.
    const sets = quiet
      ? []
      : rows.flatMap((r) => (r.mention && isPingKind(r.kind) ? [config.settings.mentions[r.kind]] : []));
    const mention = sets.length > 0 ? unionMentions(sets) : null;
    const users = quiet ? [] : rows.flatMap((r) => (r.mentionUser ? [r.mentionUser] : []));
    const result = await this.send(
      target,
      rows.map((r) => r.embed),
      mention && !mentionsNobody(mention) ? mention : null,
      users,
    );
    const ids = rows.map((r) => r.id);
    this.ctx.metrics.delivery('discord', result.ok ? 'ok' : 'failed');
    if (result.ok) {
      await this.store.markSent(ids, config.mapId, this.now());
    } else if (result.retryAfterMs !== undefined) {
      await this.store.postpone(ids, this.now() + result.retryAfterMs);
    } else {
      // The bot removed from the server, or the channel gone: look at the binding on the next pass.
      if (target.kind === 'channel' && /Missing Access|Unknown (Channel|Guild)/i.test(result.error))
        await this.store.saveStatus(config.mapId, { verified_at: null });
      await this.store.markFailed(rows, config.mapId, result.error, this.now(), (row) =>
        result.permanent ? null : row.attempts < RETRIES.length ? this.now() + RETRIES[row.attempts]! : null,
      );
    }
  }

  private async send(
    target: Target,
    embeds: Embed[],
    mention: DiscordMentionSet | null,
    users: readonly string[],
  ): Promise<Awaited<ReturnType<typeof deliver>>> {
    const settings = await this.ctx.settings
      .get<{ username?: string }>()
      .catch(() => ({}) as { username?: string });
    return deliver(
      target,
      { embeds, mention, users },
      { fetch: this.fetch, bot: this.ctx.ports.discord, username: settings.username ?? 'Darkbeacon' },
    );
  }

  // ---- Way home and kills ----------------------------------------------------------------------

  /**
   * Posts the way home of maps where it changed and the chain has been quiet for ten minutes
   * since; the same way home is never posted twice in a row.
   */
  async digests(): Promise<void> {
    for (const config of await this.store.activeConfigs()) {
      // New exits left waiting by a restart are picked up again.
      if (await this.store.remember(config.mapId, 'exits:pending')) this.exitMaps.add(config.mapId);
      if (!config.settings.kinds.wayHome) continue;
      const pending = await this.store.remember<{ since: number }>(config.mapId, 'wayhome:pending');
      if (!pending || this.now() - pending.since < WAY_HOME_QUIET_MS) continue;
      await this.store.forget(config.mapId, 'wayhome:pending');
      const latest = await this.store.remember<WayHomeDto>(config.mapId, 'wayhome:latest');
      const data = await this.mapData(config.mapId);
      if (!latest || !data) continue;
      const note = wayHomeNote(data.view, latest, this.now());
      if (!note) continue;
      const key = JSON.stringify(latest.routes);
      if ((await this.store.remember<string>(config.mapId, 'wayhome:last')) === key) continue;
      await this.store.memorize(config.mapId, 'wayhome:last', key);
      await this.enqueue(config, [note], this.now());
    }
  }

  /**
   * Posts the way home for new exits once the batch window is over and the way home routed after
   * them is known (or it waited `EXIT_WAIT_MS`): one message for every exit opened in the window.
   * Without a home it posts the exits as new connections.
   */
  async exitPosts(): Promise<void> {
    for (const mapId of [...this.exitMaps]) {
      const pending = await this.store.remember<PendingExits>(mapId, 'exits:pending');
      if (!pending) {
        this.exitMaps.delete(mapId);
        continue;
      }
      const now = this.now();
      const routedAt = (await this.store.remember<number>(mapId, 'wayhome:latest-at')) ?? 0;
      if (now - pending.since < this.batchMs) continue;
      if (routedAt < pending.since && now - pending.since < EXIT_WAIT_MS) continue;
      await this.store.forget(mapId, 'exits:pending');
      this.exitMaps.delete(mapId);
      const config = await this.store.config(mapId);
      if (!config?.settings.enabled || !config.target || !config.settings.kinds.connections) continue;
      const data = await this.mapData(mapId, 0);
      const latest = await this.store.remember<WayHomeDto>(mapId, 'wayhome:latest');
      if (!data) continue;
      const note = latest ? wayHomeNote(data.view, latest, now, pending.exits) : null;
      if (note && latest) {
        // The same list is not posted again after the quiet period.
        await this.store.memorize(mapId, 'wayhome:last', JSON.stringify(latest.routes));
        await this.enqueue(config, [note], now);
      } else {
        await this.enqueue(
          config,
          pending.connections.map((c) => connectionAdded(data.view, c, pending.since)),
          now,
        );
      }
    }
  }

  // ---- Lookups ---------------------------------------------------------------------------------

  private async mapData(mapId: string, ttl = VIEW_TTL_MS): Promise<MapData | null> {
    const cached = this.maps.get(mapId);
    if (cached && this.now() - cached.at < ttl) return cached;
    const { maps, universe } = this.ctx.ports;
    const map = await maps.getMap(mapId);
    if (!map) return null;
    const [systems, connections] = await Promise.all([maps.listSystems(mapId), maps.listConnections(mapId)]);
    const data: MapData = {
      view: {
        map,
        systems: new Map(systems.map((s) => [s.solarSystemId, s])),
        connections,
        universe: (id) => {
          try {
            return universe.getSystem(id);
          } catch {
            return null;
          }
        },
        publicUrl: this.ctx.instance.publicUrl,
      },
      connections,
      at: this.now(),
    };
    this.maps.set(mapId, data);
    return data;
  }

  /** A killmail with the pilots, groups and ships ESI had not named yet named, where ESI can. */
  private async namedKill(kill: KillmailDto): Promise<KillmailDto> {
    const parts = [kill.victim, ...(kill.finalBlow ? [kill.finalBlow] : [])];
    const unnamed = parts
      .flatMap((p) => [p.character, p.corporation, p.alliance, p.ship])
      .flatMap((e) => (e && e.name === null ? [e.id] : []));
    if (unnamed.length === 0) return kill;
    const names = await this.characterNames(unnamed);
    const name = <T extends { id: number; name: string | null } | null>(e: T): T =>
      e && e.name === null && names.has(e.id) ? { ...e, name: names.get(e.id)! } : e;
    const named = (p: KillmailDto['victim']) => ({
      character: name(p.character),
      corporation: name(p.corporation),
      alliance: name(p.alliance),
      ship: name(p.ship),
    });
    return { ...kill, victim: named(kill.victim), finalBlow: kill.finalBlow ? named(kill.finalBlow) : null };
  }

  /** Names of characters, groups and ship types from ESI (`POST /universe/names`), remembered. */
  private async characterNames(ids: readonly number[]): Promise<Map<number, string>> {
    const missing = [...new Set(ids)].filter((id) => !this.names.has(id));
    if (missing.length > 0) {
      try {
        const response = await this.fetch('https://esi.evetech.net/universe/names', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-compatibility-date': '2020-01-01',
            'user-agent': 'Darkbeacon',
          },
          body: JSON.stringify(missing),
          signal: AbortSignal.timeout(10_000),
        });
        if (response.ok) {
          for (const e of (await response.json()) as Array<{ id: number; name: string }>)
            this.names.set(e.id, e.name);
        }
      } catch {
        // Names are a nicety; the message goes out without them.
      }
    }
    return new Map(ids.flatMap((id) => (this.names.has(id) ? [[id, this.names.get(id)!] as const] : [])));
  }
}

/** Where a kind's messages go: its own channel on the connected server, or the connected target. */
function targetOf(config: MapConfig, kind: DiscordNotifyKind): Target {
  const target = config.target!;
  const channelId = config.settings.channels?.[kind];
  return target.kind === 'channel' && channelId ? { ...target, channelId } : target;
}

/** Mentions without roles (another server's roles mean nothing here). */
function withoutRoles(mentions: DiscordNotifySettings['mentions']): DiscordNotifySettings['mentions'] {
  return {
    strategic: { ...NO_MENTIONS, ...mentions.strategic, roles: [] },
    peacetime: { ...NO_MENTIONS, ...mentions.peacetime, roles: [] },
  };
}

function flags(c: ConnectionDto): Flags {
  return { timeStatus: c.timeStatus, massStatus: c.massStatus, dangerous: c.dangerous, bubbled: c.bubbled };
}

function num(value: number | string | null | undefined): number | null {
  return value === null || value === undefined ? null : Number(value);
}

function error(status: number, code: string, text: string): PluginHttpResponse {
  return { status, body: { error: { code, message: text } } };
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const plugin: ServerPlugin<Ports> = createDiscordNotify();
export default plugin;
