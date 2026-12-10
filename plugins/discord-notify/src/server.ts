// Runs from DATA_DIR/plugins, where no packages are installed: SDK imports are types only.
import type {
  ConnectionDto,
  DiscordChannelDto,
  DiscordDestinationDto,
  DiscordDestinationInput,
  DiscordMentionSet,
  DiscordNotifyGuildsDto,
  DiscordNotifyRolesDto,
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
  WayHomeDto,
} from '@darkbeacon/plugin-sdk';
import {
  deliver,
  editDelivered,
  messageBody,
  type EditResult,
  type Fetch,
  type SendResult,
} from './deliver.js';
import {
  arrival,
  connectionAdded,
  connectionChanged,
  exitOf,
  killInChain,
  nearHubs,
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
  channelKey,
  DEFAULT_SETTINGS,
  inQuietHours,
  isPingKind,
  mentionsNobody,
  NO_PING_MENTIONS,
  parseUpdate,
  PING_KINDS,
  QUIET_HOURS_KINDS,
  RequestError,
  takes,
  unionMentions,
  wants,
  type Destination,
  type StoredSettings,
} from './settings.js';
import { INSTANCE, Store, type MapConfig, type OutboxRow, type Target } from './store.js';

type Ports = 'maps' | 'universe' | 'db' | 'discord' | 'clock';
type Ctx = PluginContext<Ports>;

export interface DiscordNotifyOptions {
  fetch?: Fetch;
  /** Messages wait this long for others to share one post (burst batching). */
  batchMs?: number;
  /** How often the outbox is looked at. */
  tickMs?: number;
}

/** Where a direct message waits in the outbox (its person in `mention_user`). */
const DM = 'dm';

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
 * A notification's channel is checked again this often (the bot still on the server, whoever
 * added it still allowed to configure it); while it is held up, every minute.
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

/** Outbox rows of a way home carry this in their key (`<channel>|wayhome:<row id>`). */
const WAY_HOME_ROW = 'wayhome:';
const isWayHomeRow = (row: OutboxRow) => row.dedupKey?.includes(`|${WAY_HOME_ROW}`) === true;

/** The way home message a notification got last: its Discord id (unknown: null) and near hubs. */
interface WayHomePost {
  messageId: string | null;
  near: string[];
}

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
  /** Character ids by lower-case name (null: ESI knows no such character). */
  private readonly ids = new Map<string, number | null>();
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
    // A server's roles a notification's pings may mention, to whoever may configure its channel.
    ctx.http.route({
      method: 'GET',
      path: '/maps/:mapId/roles',
      handler: (r) => this.guard(r, () => this.roles(r.accountId!, r.query.guild, r.query.channel)),
    });
    // Members setting a way-home watch see whether it will reach Discord.
    ctx.http.route({
      method: 'GET',
      path: '/maps/:mapId/route-watches',
      handler: async (r): Promise<PluginHttpResponse> => {
        if (!r.accountId) return error(401, 'unauthenticated', 'Sign in first');
        if (r.mapRole === null || r.mapRole === 'blocked') return error(404, 'not_found', 'Map not found');
        if (r.mapRole === 'viewer') return error(403, 'forbidden', 'Only members set way-home watches');
        return { status: 200, body: await this.routeWatches(r.params.mapId!, r.accountId) };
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
    // Settings from before notifications are saved in the new shape once (they read the same).
    if (leader())
      void this.migrate()
        .then((n) => n > 0 && ctx.logger.info(`${n} maps moved to notifications`))
        .catch((error: unknown) => ctx.logger.error(`moving maps to notifications: ${message(error)}`));
    ctx.logger.info('ready');
  }

  /**
   * Saves settings from before notifications in the new shape (a channel whose name was not
   * remembered is asked of Discord). How many maps moved.
   */
  migrate(): Promise<number> {
    return this.store.migrateLegacy(this.now(), (guildId, channelId) =>
      this.ctx.ports.discord.channelLabel(guildId, channelId),
    );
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
    const mentions = settings.destinations.some((d) =>
      PING_KINDS.some((k) => takes(d, k) && !mentionsNobody(d.mentions[k])),
    );
    const installUrl =
      bot && map ? await discord.installUrl?.({ mapSlug: map.slug, mentions }).catch(() => null) : null;
    return {
      enabled: settings.enabled,
      quietHours: settings.quietHours,
      destinations: await Promise.all(settings.destinations.map((d) => this.destinationDto(mapId, d))),
      defaultMentions: settings.mentions ?? NO_PING_MENTIONS,
      bot,
      installUrl: installUrl ?? null,
      status: {
        lastSentAt: num(status?.last_sent_at),
        lastError: status?.last_error ?? null,
        lastErrorAt: num(status?.last_error_at),
        pending,
      },
    };
  }

  /** A notification as the settings show it; never a webhook URL. */
  private async destinationDto(mapId: string, d: Destination): Promise<DiscordDestinationDto> {
    const { discord } = this.ctx.ports;
    const t = d.target;
    // Whether the bot may mention @here and @everyone there, for the ping levels it holds.
    let mentionEveryone: DiscordDestinationDto['mentionEveryone'] = null;
    if (t.kind === 'channel' && discord.canMentionEveryone && PING_KINDS.some((k) => takes(d, k))) {
      const can = await discord.canMentionEveryone(t.guildId, t.channelId).catch(() => null);
      mentionEveryone = {
        strategic: takes(d, 'strategic') ? (can ?? null) : null,
        peacetime: takes(d, 'peacetime') ? (can ?? null) : null,
      };
    }
    const checked = await this.store.remember<Verified>(mapId, `verify:${d.id}`);
    return {
      id: d.id,
      kind: t.kind,
      label: d.label,
      guildId: t.kind === 'channel' ? t.guildId : null,
      channelId: t.kind === 'channel' ? t.channelId : null,
      kinds: d.kinds,
      mentions: d.mentions,
      mentionEveryone,
      blocked: checked?.blocked ?? null,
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
      ...(config?.settings.destinations ?? []).flatMap((d) =>
        d.target.kind === 'channel' ? [d.target.guildId] : [],
      ),
    ];
    const guilds = await discord.bindableGuilds(accountId, [...new Set(include)]);
    return guilds === null ? { linked: false, guilds: [] } : { linked: true, guilds };
  }

  async channels(accountId: string, guildId: string): Promise<DiscordChannelDto[]> {
    if (!/^\d{1,20}$/.test(guildId)) throw new RequestError('Pick a server');
    return (await this.ctx.ports.discord.bindableChannels?.(accountId, guildId)) ?? [];
  }

  /**
   * A server's roles for a notification's mention pickers: only for someone whose own Discord
   * user may configure that channel, as adding it asks (another server's roles never reach this
   * map's admins).
   */
  async roles(accountId: string, guildId?: string, channelId?: string): Promise<DiscordNotifyRolesDto> {
    if (!guildId || !/^\d{1,20}$/.test(guildId)) throw new RequestError('Pick a server');
    if (!channelId || !/^\d{1,20}$/.test(channelId)) throw new RequestError('Pick a channel');
    const { discord } = this.ctx.ports;
    if (!discord.bindableRoles) return { linked: true, roles: [] };
    const result = await discord.bindableRoles(accountId, guildId, channelId);
    if (result === null) return { linked: false, roles: [] };
    if (!result.ok) throw new RequestError(result.message);
    return { linked: true, roles: result.roles };
  }

  /**
   * Roles newly chosen for a notification's mentions must be roles of its server, offered to the
   * caller (the same check as `roles`); roles already chosen there stay without asking again.
   */
  private async checkRoles(
    target: Destination['target'],
    before: readonly string[],
    chosen: readonly string[],
    accountId: string | null,
  ): Promise<void> {
    const added = chosen.filter((r) => !before.includes(r));
    if (added.length === 0) return;
    if (target.kind !== 'channel')
      throw new RequestError('Mentioning roles needs a channel through the Darkbeacon bot');
    const { discord } = this.ctx.ports;
    if (!discord.bindableRoles) return;
    if (!accountId) throw new RequestError('Sign in first');
    const result = await discord.bindableRoles(accountId, target.guildId, target.channelId);
    if (result === null) throw new RequestError('Connect your Discord account first');
    if (!result.ok) throw new RequestError(result.message);
    const known = new Set(result.roles.map((r) => r.id));
    if (added.some((r) => !known.has(r))) throw new RequestError('Pick roles of that server');
  }

  async update(mapId: string, body: unknown, request?: PluginHttpRequest): Promise<DiscordNotifyStateDto> {
    const patch = parseUpdate(body);
    const saved = await this.store.config(mapId);
    const current = saved?.settings ?? DEFAULT_SETTINGS;
    const accountId = request?.accountId ?? null;
    const destinations = patch.destinations
      ? await this.destinationsFrom(mapId, current.destinations, patch.destinations, accountId)
      : current.destinations;
    const settings: StoredSettings = {
      enabled: patch.enabled ?? current.enabled,
      quietHours: patch.quietHours ?? current.quietHours,
      destinations,
      ...(current.mentions ? { mentions: current.mentions } : {}),
    };
    await this.store.saveConfig({ mapId, settings }, this.now());
    // What waited to go to a removed notification is dropped.
    await this.store.dropOthers(
      mapId,
      destinations.map((d) => d.id),
    );
    if (request) {
      // Notifications are recorded by their channel's label; a webhook URL never.
      const audited = (c: StoredSettings) => ({
        enabled: c.enabled,
        quietHours: c.quietHours,
        destinations: c.destinations.map((d) => ({
          id: d.id,
          channel: d.label,
          kinds: d.kinds,
          mentions: d.mentions,
        })),
      });
      await this.ctx.audit.configChanged(request, {
        mapId,
        before: saved ? audited(saved.settings) : null,
        after: audited(settings),
      });
    }
    return this.state(mapId);
  }

  /**
   * The notifications as saved: one kept by its id keeps its channel unless another is named; a
   * new channel, or a changed one, must be one the caller's own Discord user may configure on the
   * server named (asked of Discord now). Two notifications on one channel are refused.
   */
  private async destinationsFrom(
    mapId: string,
    before: readonly Destination[],
    inputs: readonly DiscordDestinationInput[],
    accountId: string | null,
  ): Promise<Destination[]> {
    const byId = new Map(before.map((d) => [d.id, d]));
    const ids = new Set<string>();
    const channels = new Map<string, string>();
    const result: Destination[] = [];
    for (const input of inputs) {
      const existing = input.id ? byId.get(input.id) : undefined;
      if (input.id && !existing && input.channelId === undefined)
        throw new RequestError('That notification was removed. Reload the page.');
      let target = existing?.target;
      let label = existing?.label;
      let boundBy = existing?.boundBy ?? null;
      const named =
        input.guildId !== undefined && input.channelId !== undefined
          ? { kind: 'channel' as const, guildId: input.guildId, channelId: input.channelId }
          : null;
      const moved =
        named !== null &&
        (target?.kind !== 'channel' ||
          target.guildId !== named.guildId ||
          target.channelId !== named.channelId);
      if (moved) {
        if (!(await this.ctx.ports.discord.available()))
          throw new RequestError('No Discord bot is connected');
        label = await this.allowed(mapId, accountId, named.guildId, named.channelId);
        target = named;
        boundBy = accountId;
      }
      if (!target || label === undefined) throw new RequestError('Pick a server and a channel');
      // Ids are the map's own: one given back for a notification just removed (Undo) is kept.
      const id = existing?.id ?? (input.id && !ids.has(input.id) ? input.id : crypto.randomUUID());
      if (ids.has(id)) throw new RequestError('A notification is listed twice');
      ids.add(id);
      const mentions = input.mentions ?? existing?.mentions ?? NO_PING_MENTIONS;
      for (const level of PING_KINDS)
        await this.checkRoles(
          target,
          !moved && existing ? existing.mentions[level].roles : [],
          mentions[level].roles,
          accountId,
        );
      const destination: Destination = { id, target, label, boundBy, kinds: input.kinds, mentions };
      const key = channelKey(destination);
      if (channels.has(key))
        throw new RequestError(`Two notifications go to ${label}. Tick everything for it in one.`);
      channels.set(key, id);
      if (moved) await this.store.memorize(mapId, `verify:${id}`, { at: this.now(), blocked: null });
      result.push(destination);
    }
    return result;
  }

  /**
   * Whether the caller may point the map at a channel: their own Discord user must be allowed to
   * configure it (Manage Server, or Manage Channels there), and it must be on that server, asked
   * of Discord now. Returns the channel's label; remembers the names for the settings.
   */
  private async allowed(
    mapId: string,
    accountId: string | null,
    guildId: string,
    channelId: string,
  ): Promise<string> {
    const { discord } = this.ctx.ports;
    if (!discord.checkBind) {
      // A host before SDK 1.3 (a private bot): the bot seeing the channel on that server is enough.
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
   * Checks a notification's channel again: the bot still on the server, and whoever added it
   * still allowed to configure it (asked of Discord when `fresh`, else from the last minute's
   * answers). Holds that notification up (`blocked`) while either is not so, and lets it go again
   * once it is. True when it may post.
   */
  async verify(mapId: string, destination: Destination, fresh = false): Promise<boolean> {
    const target = destination.target;
    if (target.kind !== 'channel') return true;
    const { discord } = this.ctx.ports;
    if (!discord.checkBind || !discord.guildPresent) return true;
    const key = `verify:${destination.id}`;
    const last = await this.store.remember<Verified>(mapId, key);
    const now = this.now();
    const every = last?.blocked ? VERIFY_BLOCKED_EVERY_MS : VERIFY_EVERY_MS;
    if (!fresh && last && now - last.at < every) return !last.blocked;
    let blocked: string | null = null;
    try {
      const guildName =
        (await this.store.remember<string>(mapId, `guild-name:${target.guildId}`)) ?? 'the server';
      const removed = `Darkbeacon was removed from ${guildName}. Add it to the server again, or pick another channel.`;
      if (!(await discord.guildPresent(target.guildId))) {
        blocked = removed;
      } else if (destination.boundBy) {
        const check = await discord.checkBind(destination.boundBy, target.guildId, target.channelId, {
          fresh,
        });
        if (!check.ok)
          blocked =
            check.reason === 'bot-not-in-guild'
              ? removed
              : `Whoever added this channel may no longer configure it (${check.message}). Edit it and pick the channel again.`;
      }
    } catch (error) {
      // Discord not answering is no reason to stop: keep what was known.
      this.ctx.logger.warn(`checking ${mapId}: ${message(error)}`);
      return !last?.blocked;
    }
    await this.store.memorize(mapId, key, { at: now, blocked } satisfies Verified);
    if (blocked) await this.store.drop(mapId, destination.id);
    return blocked === null;
  }

  /** Whether route alerts of the map reach Discord: switched on, and a notification takes them. */
  /**
   * Whether the caller's route alerts reach them on Discord: as a direct message, with the map's
   * Discord switched on, their Discord account linked and direct messages from the bot taken.
   */
  async routeWatches(mapId: string, accountId: string): Promise<DiscordRouteWatchesDto> {
    const config = await this.store.config(mapId);
    const on = config?.settings.enabled ?? DEFAULT_SETTINGS.enabled;
    const { discord } = this.ctx.ports;
    const available = Boolean(discord.sendDirect) && (await discord.available().catch(() => false));
    const user = available ? await this.discordUserOf(accountId) : null;
    const closed = user ? Boolean(await this.store.remember(INSTANCE, `dm-closed:${user}`)) : false;
    const dm = !available ? 'unavailable' : !user ? 'unlinked' : closed ? 'closed' : 'ok';
    const pings = on && !!config && PING_KINDS.some((kind) => wants(config.settings, kind));
    return { posting: on && dm === 'ok', dm, pings };
  }

  /** Posts one message now to each notification (no batching) and records how it went. */
  async test(mapId: string): Promise<{ ok: boolean; error: string | null }> {
    const config = await this.store.config(mapId);
    if (!config?.settings.destinations.length) throw new RequestError('Add a notification first');
    const data = await this.mapData(mapId);
    if (!data) throw new RequestError('Map not found');
    return this.sendNow(config, config.settings.destinations, testNote(data.view, this.now()).embed);
  }

  /** Posts the way home now, whatever was posted before, where it goes. */
  async testWayHome(mapId: string): Promise<{ ok: boolean; error: string | null }> {
    const config = await this.store.config(mapId);
    const destinations = (config?.settings.destinations ?? []).filter((d) => takes(d, 'wayHome'));
    if (!config || destinations.length === 0) throw new RequestError('No notification has the way home');
    const data = await this.mapData(mapId);
    if (!data) throw new RequestError('Map not found');
    const latest = await this.store.remember<WayHomeDto>(mapId, 'wayhome:latest');
    if (!latest?.home) throw new RequestError('Mark a system of the map as Home first');
    return this.sendNow(config, destinations, wayHomeNote(data.view, latest, this.now())!.embed);
  }

  /** One embed to each of these notifications now; the first refusal is the answer. */
  private async sendNow(
    config: MapConfig,
    destinations: readonly Destination[],
    embed: Embed,
  ): Promise<{ ok: boolean; error: string | null }> {
    const { mapId } = config;
    let failure: string | null = null;
    for (const d of destinations) {
      // The binding is asked of Discord again before anything is posted.
      if (!(await this.verify(mapId, d, true))) {
        failure ??=
          (await this.store.remember<Verified>(mapId, `verify:${d.id}`))?.blocked ?? 'Posting is held up';
        continue;
      }
      const target = this.store.open(d);
      if (!target) {
        failure ??= 'The webhook could not be read. Remove it and add the channel through the bot.';
        continue;
      }
      const result = await this.send(target, [embed], null, []);
      if (result.ok) await this.store.saveStatus(mapId, { last_sent_at: this.now() });
      else {
        await this.store.saveStatus(mapId, { last_error: result.error, last_error_at: this.now() });
        failure ??= result.error;
      }
    }
    return { ok: failure === null, error: failure };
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
      const key = `notification:${(event.data as { id: string }).id}`;
      const config = await this.store.config(mapId);
      // Each channel's copy, and one queued before notifications.
      await this.store.cancel(mapId, [
        key,
        ...(config?.settings.destinations ?? []).map((d) => `${channelKey(d)}|${key}`),
      ]);
      return;
    }
    if (event.type === 'routes.way_home_changed') {
      await this.store.memorize(mapId, 'wayhome:latest', event.data as WayHomeDto);
      await this.store.memorize(mapId, 'wayhome:latest-at', event.occurredAt);
    }
    const config = await this.store.config(mapId);
    // What is meant for one person goes to them alone, as a direct message, never to a channel.
    if (event.type === 'notification.raised' && (event.data as NotificationRaisedDto).accountId) {
      if (config && !config.settings.enabled) return;
      if (this.now() - event.occurredAt > STALE_MS) return;
      await this.directMessage(mapId, event.data as NotificationRaisedDto);
      return;
    }
    if (!config?.settings.enabled || config.settings.destinations.length === 0) return;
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
        if (exit && wants(config.settings, 'connections') && home?.home && this.now() - at <= STALE_MS) {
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
        // End of life and critical mass go to no channel: whoever set the connection to notify
        // when EOL gets them as a direct message (`notification.raised`, kind eol).
        return connectionChanged(view, before, c, at).filter((n) => n.kind !== 'eol');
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
        if (wants(config.settings, 'wayHome'))
          await this.store.memorize(mapId, 'wayhome:pending', { since: at });
        return [];
      case 'ping.created':
        return [rallyPing(view, event.data as PingDto, at)];
      case 'notification.raised':
        // What the bell kept: alerts (pings), structures in trouble, route alerts.
        return [await this.notificationNote(view, event.data as NotificationRaisedDto)];
      case 'kill.reported': {
        // The core reports a kill on every map showing the system; the kind is opt-in per map.
        const kill = event.data as KillmailDto;
        if (!wants(config.settings, 'kills') || view.systems.get(kill.solarSystemId)?.visible !== true)
          return [];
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
   * Queues each note for every notification that takes its kind, once per channel; quiet hours
   * let only urgent ones and route alerts through, without mentions. A route alert mentions the
   * Discord user of the one who set it.
   */
  private async enqueue(config: MapConfig, notes: readonly Note[], at: number): Promise<void> {
    const { settings } = config;
    const quiet = inQuietHours(settings.quietHours, at);
    const rows: Array<Omit<OutboxRow, 'attempts' | 'nextAttemptAt'>> = [];
    for (const n of notes) {
      // A note of an urgent kind that is not urgent itself (a peacetime alert) waits out quiet hours.
      if (quiet && !(QUIET_HOURS_KINDS.includes(n.kind) && n.urgent !== false)) continue;
      // What is for one person goes by direct message (`directMessage`), never to a channel.
      if (n.ping) continue;
      // End of life is never a channel's, whatever settings from before say.
      if (n.kind === 'eol') continue;
      const targets = settings.destinations.filter((d) => takes(d, n.kind));
      if (targets.length === 0) continue;
      for (const d of targets) {
        // The same way home is not sent to a notification twice in a row.
        if (n.contentKey) {
          const last = `wayhome:last:${d.id}`;
          if ((await this.store.remember<string>(config.mapId, last)) === n.contentKey) continue;
          await this.store.memorize(config.mapId, last, n.contentKey);
        }
        const id = this.nextId();
        rows.push({
          id,
          mapId: config.mapId,
          kind: n.kind,
          // Only pings mention, whoever the notification chose for their level.
          mention: !quiet && isPingKind(n.kind) && !mentionsNobody(d.mentions[n.kind]),
          mentionUser: null,
          destination: d.id,
          embed: n.embed,
          // A way home is marked so that it goes out as a message of its own (`postWayHome`).
          dedupKey: n.contentKey
            ? `${channelKey(d)}|${WAY_HOME_ROW}${id}`
            : n.key
              ? `${channelKey(d)}|${n.key}`
              : null,
          createdAt: this.now(),
        });
      }
    }
    await this.store.enqueue(rows);
  }

  /**
   * Queues a notification for one person as a direct message to their linked Discord account;
   * without one (or a host before SDK 1.5) nothing goes to Discord.
   */
  private async directMessage(mapId: string, n: NotificationRaisedDto): Promise<void> {
    if (!n.accountId || !this.ctx.ports.discord.sendDirect) return;
    const user = await this.discordUserOf(n.accountId);
    if (!user) return;
    const data = await this.mapData(mapId);
    if (!data) return;
    const note = notificationNote(data.view, n);
    await this.store.enqueue([
      {
        id: this.nextId(),
        mapId,
        kind: note.kind,
        mention: false,
        mentionUser: user,
        destination: DM,
        embed: note.embed,
        dedupKey: `${DM}:${user}|notification:${n.id}`,
        createdAt: this.now(),
      },
    ]);
  }

  /**
   * Sends queued direct messages, one message per person. Discord refusing them (the person takes
   * no direct messages from the bot) is remembered for the app's notice and logged once; what
   * waits for them is given up.
   */
  private async postDirect(mapId: string, rows: readonly OutboxRow[]): Promise<void> {
    const { discord } = this.ctx.ports;
    const byUser = new Map<string, OutboxRow[]>();
    for (const row of rows) {
      if (!row.mentionUser || !discord.sendDirect) {
        await this.store.discard([row.id]);
        continue;
      }
      byUser.set(row.mentionUser, [...(byUser.get(row.mentionUser) ?? []), row]);
    }
    for (const [user, list] of byUser) {
      for (let i = 0; i < list.length; i += EMBEDS_PER_MESSAGE) {
        const batch = list.slice(i, i + EMBEDS_PER_MESSAGE);
        const ids = batch.map((r) => r.id);
        const closedKey = `dm-closed:${user}`;
        try {
          await discord.sendDirect!(
            user,
            messageBody({ embeds: batch.map((r) => r.embed), mention: null }, null),
          );
          this.ctx.metrics.delivery('discord', 'ok');
          await this.store.markSent(ids, mapId, this.now());
          await this.store.forget(INSTANCE, closedKey);
        } catch (failure) {
          const text = message(failure);
          this.ctx.metrics.delivery('discord', 'failed');
          if (/Cannot send messages to this user/i.test(text)) {
            if (!(await this.store.remember(INSTANCE, closedKey)))
              this.ctx.logger.warn(`Discord user ${user} takes no direct messages from the bot`);
            await this.store.memorize(INSTANCE, closedKey, this.now());
            await this.store.discard(ids);
            continue;
          }
          const wait = /try again in (\d+) s/.exec(text);
          if (wait) await this.store.postpone(ids, this.now() + Number(wait[1]) * 1000);
          else
            await this.store.markFailed(batch, mapId, text, this.now(), (row) =>
              row.attempts < RETRIES.length ? this.now() + RETRIES[row.attempts]! : null,
            );
        }
      }
    }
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
    if (!wants(config.settings, 'wayHome')) return;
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
    for (const [mapId, queued] of byMap) {
      const fresh = queued.every((r) => r.attempts === 0 && now - r.createdAt < this.batchMs);
      if (fresh && queued.length < EMBEDS_PER_MESSAGE) continue;
      const direct = queued.filter((r) => r.destination === DM);
      if (direct.length > 0) await this.postDirect(mapId, direct);
      const list = queued.filter((r) => r.destination !== DM);
      if (list.length === 0) continue;
      const config = await this.store.config(mapId);
      if (!config?.settings.enabled || config.settings.destinations.length === 0) {
        await this.store.drop(mapId);
        continue;
      }
      // Each notification gets its own messages; one queued before notifications goes to the
      // channel that was connected then.
      const byDestination = new Map<string, OutboxRow[]>();
      for (const row of list) {
        const id = row.destination ?? 'legacy';
        byDestination.set(id, [...(byDestination.get(id) ?? []), row]);
      }
      for (const [id, queued] of byDestination) {
        const destination = config.settings.destinations.find((d) => d.id === id);
        const target = destination ? this.store.open(destination) : null;
        if (!destination || !target) {
          await this.store.discard(queued.map((r) => r.id));
          continue;
        }
        // The bot is public: a channel gets messages only while its binding still holds.
        if (!(await this.verify(mapId, destination))) continue;
        const ways = queued.filter(isWayHomeRow);
        const rest = queued.filter((r) => !isWayHomeRow(r));
        for (let i = 0; i < rest.length; i += EMBEDS_PER_MESSAGE) {
          await this.post(config, destination, target, rest.slice(i, i + EMBEDS_PER_MESSAGE));
        }
        // Only the latest way home matters: those before it are told by it.
        if (ways.length > 1)
          await this.store.markSent(
            ways.slice(0, -1).map((r) => r.id),
            mapId,
            now,
          );
        if (ways.length > 0) await this.postWayHome(config, destination, target, ways.at(-1)!);
      }
    }
  }

  private async post(
    config: MapConfig,
    destination: Destination,
    target: Target,
    rows: OutboxRow[],
  ): Promise<void> {
    const quiet = inQuietHours(config.settings.quietHours, this.now());
    // The pings in the message mention whoever the notification chose for their levels, now.
    const sets = quiet
      ? []
      : rows.flatMap((r) => (r.mention && isPingKind(r.kind) ? [destination.mentions[r.kind]] : []));
    const mention = sets.length > 0 ? unionMentions(sets) : null;
    const users = quiet ? [] : rows.flatMap((r) => (r.mentionUser ? [r.mentionUser] : []));
    const result = await this.send(
      target,
      rows.map((r) => r.embed),
      mention && !mentionsNobody(mention) ? mention : null,
      users,
    );
    await this.settle(config, destination, target, rows, result);
  }

  /**
   * Posts a way home as a message of its own, or edits the one posted before: a new message only
   * when a hub is now within `WAY_HOME_NEW_POST_JUMPS` that the message before did not have that
   * near (or there is none to edit: never posted, deleted, too old for Discord). "No connection to
   * any hub" only ever edits. The message's id and its near hubs are remembered per notification
   * (`wayhome:post:<id>`, in the database, so a restart keeps them); the timestamp is the update's.
   */
  private async postWayHome(
    config: MapConfig,
    destination: Destination,
    target: Target,
    row: OutboxRow,
  ): Promise<void> {
    const key = `wayhome:post:${destination.id}`;
    const last = await this.store.remember<WayHomePost>(config.mapId, key);
    const embed: Embed = { ...row.embed, timestamp: new Date(this.now()).toISOString() };
    const near = nearHubs(embed);
    const closer = near.some((hub) => !(last?.near ?? []).includes(hub));
    if (last?.messageId && !closer) {
      const edited = await this.edit(target, last.messageId, embed);
      if (!('gone' in edited)) {
        if (edited.ok) await this.store.memorize(config.mapId, key, { messageId: last.messageId, near });
        await this.settle(config, destination, target, [row], edited);
        return;
      }
      // Deleted, or too old for Discord to edit: a new message instead.
      await this.store.forget(config.mapId, key);
    }
    // Nothing to edit: no connection is no news of its own.
    if (!embed.fields?.length) {
      await this.store.discard([row.id]);
      return;
    }
    const result = await this.send(target, [embed], null, []);
    if (result.ok)
      await this.store.memorize(config.mapId, key, { messageId: result.messageId ?? null, near });
    await this.settle(config, destination, target, [row], result);
  }

  /** Records how a message went: sent, postponed (rate limits), retried later or given up. */
  private async settle(
    config: MapConfig,
    destination: Destination,
    target: Target,
    rows: OutboxRow[],
    result: SendResult,
  ): Promise<void> {
    const ids = rows.map((r) => r.id);
    this.ctx.metrics.delivery('discord', result.ok ? 'ok' : 'failed');
    if (result.ok) {
      await this.store.markSent(ids, config.mapId, this.now());
    } else if (result.retryAfterMs !== undefined) {
      await this.store.postpone(ids, this.now() + result.retryAfterMs);
    } else {
      // The bot removed from the server, or the channel gone: look at the binding on the next pass.
      if (target.kind === 'channel' && /Missing Access|Unknown (Channel|Guild)/i.test(result.error))
        await this.store.forget(config.mapId, `verify:${destination.id}`);
      await this.store.markFailed(rows, config.mapId, result.error, this.now(), (row) =>
        result.permanent ? null : row.attempts < RETRIES.length ? this.now() + RETRIES[row.attempts]! : null,
      );
    }
  }

  private edit(target: Target, messageId: string, embed: Embed): Promise<EditResult> {
    return editDelivered(
      target,
      messageId,
      { embeds: [embed], mention: null },
      { fetch: this.fetch, bot: this.ctx.ports.discord },
    );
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
   * since; the same way home is never posted twice in a row, and one without any connection only
   * edits the message before.
   */
  async digests(): Promise<void> {
    for (const config of await this.store.activeConfigs()) {
      // New exits left waiting by a restart are picked up again.
      if (await this.store.remember(config.mapId, 'exits:pending')) this.exitMaps.add(config.mapId);
      if (!wants(config.settings, 'wayHome')) continue;
      const pending = await this.store.remember<{ since: number }>(config.mapId, 'wayhome:pending');
      if (!pending || this.now() - pending.since < WAY_HOME_QUIET_MS) continue;
      await this.store.forget(config.mapId, 'wayhome:pending');
      const latest = await this.store.remember<WayHomeDto>(config.mapId, 'wayhome:latest');
      const data = await this.mapData(config.mapId);
      if (!latest || !data) continue;
      const note = wayHomeNote(data.view, latest, this.now());
      if (!note) continue;
      // Each notification gets it only when it says something new to it (`Note.contentKey`), and
      // mostly as an edit of the message before (`postWayHome`).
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
      if (!config?.settings.enabled || !wants(config.settings, 'connections')) continue;
      const data = await this.mapData(mapId, 0);
      const latest = await this.store.remember<WayHomeDto>(mapId, 'wayhome:latest');
      if (!data) continue;
      const note = latest?.routes.length ? wayHomeNote(data.view, latest, now, pending.exits) : null;
      if (note && latest) {
        // Remembered per notification: the same list is not posted again after the quiet period.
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

  /** A notification's note; a ping's sender and FC named by their EVE character (for portraits). */
  private async notificationNote(view: MapView, n: NotificationRaisedDto): Promise<Note> {
    if (n.kind !== 'alert') return notificationNote(view, n);
    const ids = await this.characterIds([n.author, n.fields?.fc]);
    const id = (name: string | null | undefined) => (name ? (ids.get(name.toLowerCase()) ?? null) : null);
    return notificationNote(view, n, { authorId: id(n.author), fcId: id(n.fields?.fc) });
  }

  /**
   * EVE characters by name from ESI (`POST /universe/ids`, exact names), remembered, misses too;
   * keyed by the lower-case name.
   */
  private async characterIds(names: ReadonlyArray<string | null | undefined>): Promise<Map<string, number>> {
    const wanted = [...new Set(names.flatMap((n) => (n?.trim() ? [n.trim()] : [])))];
    const missing = wanted.filter((n) => !this.ids.has(n.toLowerCase()));
    if (missing.length > 0) {
      try {
        const response = await this.fetch('https://esi.evetech.net/universe/ids', {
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
          const body = (await response.json()) as { characters?: Array<{ id: number; name: string }> };
          for (const c of body.characters ?? []) this.ids.set(c.name.toLowerCase(), c.id);
          for (const n of missing) if (!this.ids.has(n.toLowerCase())) this.ids.set(n.toLowerCase(), null);
        }
      } catch {
        // Portraits are a nicety; the ping goes out without them.
      }
    }
    const found = new Map<string, number>();
    for (const n of wanted) {
      const id = this.ids.get(n.toLowerCase());
      if (id) found.set(n.toLowerCase(), id);
    }
    return found;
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

/** When a notification's channel was last checked, and why it is held up (null: it is not). */
interface Verified {
  at: number;
  blocked: string | null;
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
