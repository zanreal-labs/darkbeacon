import {
  actorRef,
  ForbiddenError,
  hasMapRole,
  mapStream,
  newEvent,
  NotFoundError,
  requireAccount,
  requireMapRole,
  ValidationError,
  type Actor,
  type Clock,
  type NewEvent,
  type EventLog,
  type MapAccess,
  type UnitOfWork,
} from '@darkbeacon/core';
import {
  ROUTE_WATCH_KEPT_UNTIL,
  ROUTE_WATCH_LIMIT,
  type CreateRouteWatchRequest,
  type RouteWatchDto,
  type RouteWatchFrom,
  type RouteWatchListDto,
  type RouteWatchMode,
  type RouteWatchRouteDto,
} from '@darkbeacon/shared';
import { findRoute, routesFrom, type RouteGraph } from '../domain/graph.js';
import { isWormholeSpace, watchPolicy } from '../domain/modes.js';
import { DEFAULT_ROUTE_OPTIONS, type RouteOptions } from '../domain/options.js';
import {
  chainTrip,
  connectedChain,
  shortestTrip,
  stepWatch,
  WAITING,
  watchTrip,
  type WatchChange,
  type WatchTrip,
} from '../domain/watches.js';
import type {
  AccountNames,
  RouteWatchRecord,
  RouteWatchRepository,
  RoutingSettingsRepository,
  RoutingUniverse,
} from '../ports/index.js';
import { yieldTurn, type Router } from './router.js';

/** A route alert that opened, for the one who set it, in the shape the bell takes. */
export interface RouteNotice {
  mapId: string;
  kind: 'route';
  severity: 'info';
  title: string;
  body: string;
  url: null;
  author: null;
  /** Only the one who set the alert gets it. */
  accountId: string;
  data: {
    alertId: string;
    destinationSystemId: number;
    exitSystemId: number;
    jumps: number;
    from: RouteWatchFrom;
  };
}

/** What `create` takes: the request, `from` and `hours` as their defaults when left out. */
export type NewRouteWatch = Omit<CreateRouteWatchRequest, 'from' | 'hours'> & {
  from?: RouteWatchFrom;
  hours?: number | null;
};

const RULE: Record<RouteWatchMode, string> = {
  highsec: 'high-sec only',
  nonull: 'no null-sec',
  shortest: 'any route',
};

export interface RouteWatchDeps {
  /**
   * Puts an opened route in the notifications of the one who set it (the bell, Web Push, and
   * whatever passes the bell on). Only for a new route: opened, or moved to another exit.
   */
  raise?(notice: RouteNotice): Promise<unknown>;
  watches: RouteWatchRepository;
  router: Router;
  universe: RoutingUniverse;
  /** Map routing settings (the Thera toggle); without it Thera is allowed. */
  settings?: RoutingSettingsRepository;
  accounts: AccountNames;
  access: MapAccess;
  events: EventLog;
  uow: UnitOfWork;
  clock: Clock;
  newId(): string;
}

const HOUR_MS = 60 * 60_000;
const ROUTING: Actor = { kind: 'system', id: 'routing' };

/**
 * Route alerts (way-home watches): a member asks to be told when the chain opens a route to a
 * known-space system within so many jumps, counted from the map's Home (the whole trip) or from
 * any system in the chain (the jumps from the exit), high-sec only, without null-sec, or any way.
 * `evaluate` looks at a map's alerts after its chain changed and every minute (expiry, a route
 * gone for five minutes) and publishes `routes.watch_opened` / `routes.watch_closed`; a new route
 * (opened, or through another exit) also lands in the notifications of the one who set it, once:
 * looking again at a route that stands says nothing. Alerts end when they expire, when removed, or
 * at the next look after the one who set it is no longer a member of the map.
 */
export class RouteWatches {
  /** One look at a map at a time, so a change and the minute timer never both announce. */
  private readonly running = new Map<string, Promise<void>>();

  constructor(private readonly deps: RouteWatchDeps) {}

  /** The caller's watches on the map; map admins see everyone's (they may remove any). */
  async list(actor: Actor | null, mapId: string): Promise<RouteWatchListDto> {
    const role = await requireMapRole(this.deps.access, actor, mapId, 'member');
    const account = requireAccount(actor);
    const now = this.deps.clock.now();
    const watches = (await this.deps.watches.list(mapId)).filter(
      (w) => w.expiresAt > now && (role === 'admin' || w.accountId === account.id),
    );
    return { watches: await this.dtos(watches), home: await this.home(mapId) };
  }

  /**
   * Sets a watch for the caller (members). A second watch from the same system replaces the first
   * (new limits, waiting again); at most `ROUTE_WATCH_LIMIT` per account and map.
   */
  async create(actor: Actor | null, mapId: string, request: NewRouteWatch): Promise<RouteWatchDto> {
    await requireMapRole(this.deps.access, actor, mapId, 'member');
    const account = requireAccount(actor);
    const system = this.deps.universe.getSystem(request.solarSystemId);
    if (!system) throw new ValidationError(`Unknown solar system ${request.solarSystemId}`);
    if (isWormholeSpace(system))
      throw new ValidationError('Pick a known-space system: a route alert leads to known space');
    const now = this.deps.clock.now();
    const hours = request.hours === undefined ? 24 : request.hours;
    const record: RouteWatchRecord = {
      id: this.deps.newId(),
      mapId,
      accountId: account.id,
      targetSystemId: system.id,
      maxJumps: request.maxJumps,
      mode: request.mode,
      from: request.from ?? 'home',
      expiresAt: hours === null ? ROUTE_WATCH_KEPT_UNTIL : now + hours * HOUR_MS,
      createdAt: now,
      state: WAITING,
      route: null,
    };
    return this.deps.uow.transaction(async () => {
      const own = (await this.deps.watches.list(mapId)).filter(
        (w) => w.accountId === account.id && w.expiresAt > now,
      );
      const replaced = own.find((w) => w.targetSystemId === system.id);
      if (!replaced && own.length >= ROUTE_WATCH_LIMIT)
        throw new ValidationError(
          `You already have ${ROUTE_WATCH_LIMIT} route alerts on this map; remove one first`,
        );
      const events: NewEvent[] = [];
      if (replaced) {
        await this.deps.watches.remove(mapId, replaced.id);
        events.push(await this.removedEvent(actor!, replaced, 'removed', now));
      }
      await this.deps.watches.insert(record);
      const [dto] = await this.dtos([record]);
      events.push(
        newEvent({
          stream: mapStream(mapId),
          type: 'routes.watch_added',
          actor: actorRef(actor!),
          data: dto!,
          occurredAt: now,
        }),
      );
      await this.deps.events.append(events);
      return dto!;
    });
  }

  /** Removes a watch: one's own, or anyone's for map admins. */
  async remove(actor: Actor | null, mapId: string, watchId: string): Promise<void> {
    const role = await requireMapRole(this.deps.access, actor, mapId, 'member');
    const account = requireAccount(actor);
    await this.deps.uow.transaction(async () => {
      const watch = await this.deps.watches.find(mapId, watchId);
      if (!watch) throw new NotFoundError('Watch');
      if (watch.accountId !== account.id && role !== 'admin')
        throw new ForbiddenError("Only map admins may remove someone else's watch");
      await this.deps.watches.remove(mapId, watchId);
      await this.deps.events.append([
        await this.removedEvent(actor!, watch, 'removed', this.deps.clock.now()),
      ]);
    });
  }

  /** Looks at every map with watches (expiry, ways gone long enough to call closed). */
  async tick(): Promise<void> {
    for (const mapId of await this.deps.watches.mapsWithWatches()) await this.evaluate(mapId);
  }

  /** Looks at a map's watches now; runs one at a time per map. */
  evaluate(mapId: string): Promise<void> {
    const previous = this.running.get(mapId) ?? Promise.resolve();
    const next = previous.then(() => this.look(mapId));
    const settled = next.catch(() => undefined);
    this.running.set(mapId, settled);
    void settled.then(() => {
      if (this.running.get(mapId) === settled) this.running.delete(mapId);
    });
    return next;
  }

  async forgetMap(mapId: string): Promise<void> {
    await this.deps.watches.forgetMap(mapId);
  }

  private async look(mapId: string): Promise<void> {
    const watches = await this.deps.watches.list(mapId);
    if (watches.length === 0) return;
    const now = this.deps.clock.now();
    // An alert lives only while the one who set it may still set it: one kept until removed would
    // otherwise go on telling a pilot who left the map (or lost member access) about its chain.
    const members = new Map<string, Promise<boolean>>();
    const isMember = (accountId: string) => {
      let answer = members.get(accountId);
      if (!answer) {
        answer = this.deps.access
          .roleOf({ kind: 'account', id: accountId, instanceRole: 'user' }, mapId)
          .then((role) => hasMapRole(role, 'member'));
        members.set(accountId, answer);
      }
      return answer;
    };
    const live: RouteWatchRecord[] = [];
    for (const watch of watches) {
      const expired = watch.expiresAt <= now;
      if (!expired && (await isMember(watch.accountId))) {
        live.push(watch);
        continue;
      }
      await this.deps.uow.transaction(async () => {
        await this.deps.watches.remove(mapId, watch.id);
        await this.deps.events.append([
          await this.removedEvent(ROUTING, watch, expired ? 'expired' : 'removed', now),
        ]);
      });
    }
    if (live.length === 0) return;

    const chain = await this.deps.router.chain(mapId);
    if (!chain) return;
    const homeId = chain.systems.find((s) => s.status === 'home')?.solarSystemId;
    const homeSystem = homeId === undefined ? null : this.deps.universe.getSystem(homeId);
    // Counted from the chain: the systems joined to Home (or to anything) through its connections.
    const chainIds = connectedChain(
      chain.systems.map((s) => s.solarSystemId),
      chain.connections,
      homeId,
    );
    // The route as the Discord digest has it: no end-of-life holes, Thera where the map allows.
    const thera = (await this.deps.settings?.mapSettings(mapId))?.thera ?? true;
    const options: RouteOptions = { ...DEFAULT_ROUTE_OPTIONS, skip: ['eol'], thera };
    const needed = homeSystem || (live.some((w) => w.from === 'chain') && chainIds.length > 0);
    const graph = needed ? await this.deps.router.graphFor(mapId, options, null) : null;

    for (const watch of live) {
      let trip: WatchTrip | null = null;
      if (graph) {
        // A search over the universe per watch: let requests through between them.
        await yieldTurn();
        trip =
          watch.from === 'chain'
            ? fromChain(graph, watch.targetSystemId, chainIds, watch.mode, watch.maxJumps)
            : homeSystem
              ? toHome(graph, watch.targetSystemId, homeSystem.id, watch.mode, watch.maxJumps)
              : null;
      }
      const step = stepWatch(watch.state, trip && { mouthId: trip.mouthId }, now);
      const route = step.state.open ? (trip ? this.routeDto(trip) : watch.route) : null;
      if (
        step.change === null &&
        JSON.stringify(step.state) === JSON.stringify(watch.state) &&
        JSON.stringify(route) === JSON.stringify(watch.route)
      )
        continue;
      const next: RouteWatchRecord = { ...watch, state: step.state, route };
      await this.deps.uow.transaction(async () => {
        await this.deps.watches.save(next);
        if (step.change === null) return;
        const [dto] = await this.dtos([next]);
        const home = { solarSystemId: homeSystem?.id ?? 0, name: homeSystem?.name ?? '' };
        const event =
          step.change === 'closed'
            ? newEvent({
                stream: mapStream(mapId),
                type: 'routes.watch_closed',
                actor: actorRef(ROUTING),
                data: {
                  watch: dto!,
                  mouth: this.system(step.closedMouthId!),
                  home: homeSystem ? home : null,
                },
                occurredAt: now,
              })
            : newEvent({
                stream: mapStream(mapId),
                type: 'routes.watch_opened',
                actor: actorRef(ROUTING),
                data: { watch: dto!, route: route!, home, change: step.change },
                occurredAt: now,
              });
        await this.deps.events.append([event]);
      });
      if (isNewRoute(step.change) && route) await this.notify(next, route);
    }
  }

  /** A new route of an alert, in the notifications of the one who set it. */
  private async notify(watch: RouteWatchRecord, route: RouteWatchRouteDto): Promise<void> {
    if (!this.deps.raise) return;
    const target = this.system(watch.targetSystemId);
    const exit = `${route.mouth.name} (${securityText(route.mouth.security)})`;
    const jumps = plural(route.jumps, 'jump');
    const body =
      watch.from === 'chain'
        ? route.jumps === 0
          ? `The chain opens into ${target.name}.`
          : `${jumps} from the exit ${exit}.`
        : route.wormholeJumps === 0
          ? `${jumps} from home, the hole is in ${exit}.`
          : `${jumps} from home: ${plural(route.wormholeJumps, 'wormhole jump')} to the exit ${exit}, then ${plural(route.gates, 'gate')}.`;
    await this.deps.raise({
      mapId: watch.mapId,
      kind: 'route',
      severity: 'info',
      title: `Route to ${target.name}: ${jumps}, ${RULE[watch.mode]}`,
      body,
      url: null,
      author: null,
      accountId: watch.accountId,
      data: {
        alertId: watch.id,
        destinationSystemId: watch.targetSystemId,
        exitSystemId: route.mouth.solarSystemId,
        jumps: route.jumps,
        from: watch.from,
      },
    });
  }

  private async removedEvent(
    actor: Actor,
    watch: RouteWatchRecord,
    reason: 'removed' | 'expired',
    now: number,
  ): Promise<NewEvent> {
    const [before] = await this.dtos([watch]);
    return newEvent({
      stream: mapStream(watch.mapId),
      type: 'routes.watch_removed',
      actor: actorRef(actor),
      data: { id: watch.id, accountId: watch.accountId, reason },
      before: before!,
      occurredAt: now,
    });
  }

  private async home(mapId: string): Promise<RouteWatchListDto['home']> {
    const chain = await this.deps.router.chain(mapId);
    if (!chain) throw new NotFoundError('Map');
    const id = chain.systems.find((s) => s.status === 'home')?.solarSystemId;
    const system = id === undefined ? null : this.deps.universe.getSystem(id);
    return system ? { solarSystemId: system.id, name: system.name } : null;
  }

  private async dtos(watches: readonly RouteWatchRecord[]): Promise<RouteWatchDto[]> {
    const names = await this.deps.accounts.names([...new Set(watches.map((w) => w.accountId))]);
    return watches
      .map((w) => ({
        id: w.id,
        mapId: w.mapId,
        accountId: w.accountId,
        ownerName: names.get(w.accountId) ?? 'Someone',
        target: this.system(w.targetSystemId),
        maxJumps: w.maxJumps,
        mode: w.mode,
        from: w.from,
        expiresAt: w.expiresAt,
        kept: w.expiresAt >= ROUTE_WATCH_KEPT_UNTIL,
        createdAt: w.createdAt,
        route: w.route,
      }))
      .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  }

  private routeDto(trip: WatchTrip): RouteWatchRouteDto {
    return {
      jumps: trip.jumps,
      gates: trip.gates,
      wormholeJumps: trip.wormholeJumps,
      mouth: this.system(trip.mouthId),
    };
  }

  private system(solarSystemId: number): RouteWatchRouteDto['mouth'] {
    const system = this.deps.universe.getSystem(solarSystemId);
    return { solarSystemId, name: system?.name ?? String(solarSystemId), security: system?.security ?? 0 };
  }
}

/** A route that is new to the pilot: it opened, or now leaves through another exit. */
function isNewRoute(change: WatchChange | null): boolean {
  return change === 'opened' || change === 'moved';
}

/** The whole trip from the destination to Home, through the chain. */
function toHome(
  graph: RouteGraph,
  targetId: number,
  homeId: number,
  mode: RouteWatchMode,
  maxJumps: number,
): WatchTrip | null {
  const steps = findRoute(graph, targetId, homeId, watchPolicy(mode));
  return watchTrip(steps?.flatMap((s) => graph.node(s.id) ?? []) ?? null, maxJumps);
}

/**
 * The shortest route from any system of the chain to the destination: one search out of the
 * destination, then the nearest chain system it reaches (an exit, unless the chain opens into the
 * destination itself).
 */
function fromChain(
  graph: RouteGraph,
  targetId: number,
  chainIds: readonly number[],
  mode: RouteWatchMode,
  maxJumps: number,
): WatchTrip | null {
  const tree = routesFrom(graph, targetId, watchPolicy(mode));
  return shortestTrip(
    chainIds.map((id) => {
      const steps = tree.to(id);
      // The search ran from the destination: the trip starts in the chain.
      return chainTrip(steps ? [...steps].reverse() : null, maxJumps);
    }),
  );
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Security as the game shows it: one decimal, 0.0 < s < 0.05 as 0.1. */
function securityText(security: number): string {
  return (security > 0 && security < 0.05 ? 0.1 : Math.round(security * 10) / 10).toFixed(1);
}
