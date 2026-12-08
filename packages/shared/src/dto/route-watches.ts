import { z } from 'zod';
import { EveId, Id, Timestamp } from './common.js';

/*
 * Route alerts (first called way-home watches): a pilot asks to be told when the chain opens a
 * route to a system (a trade hub, or where they wait in known space) within so many jumps, from
 * the map's Home (the whole trip) or from any system in the chain (the jumps from the exit).
 * Served under /api/maps/:mapId/route-watches (members); each one that opens lands in the pilot's
 * notifications, and the Discord notifier posts what `routes.watch_opened` and
 * `routes.watch_closed` say.
 */

/**
 * How the route may run: high-sec gates and wormholes only (`highsec`), anything but null-sec
 * and Pochven (`nonull`), or any way (`shortest`).
 */
export const RouteWatchMode = z.enum(['highsec', 'nonull', 'shortest']);
export type RouteWatchMode = z.infer<typeof RouteWatchMode>;

/**
 * Where the jumps count from: the map's Home, the whole trip through the chain (`home`), or the
 * nearest system of the chain, which is an exit into known space (`chain`).
 */
export const RouteWatchFrom = z.enum(['home', 'chain']);
export type RouteWatchFrom = z.infer<typeof RouteWatchFrom>;

/** What a route alert kept until removed stores as its end (23:59 on 31 December 9999). */
export const ROUTE_WATCH_KEPT_UNTIL = Date.UTC(9999, 11, 31, 23, 59);

/** Jumps a watch may allow at most, the whole trip counted. */
export const ROUTE_WATCH_MAX_JUMPS = 60;
/** How long a watch may stay, in hours; 24 when not given. */
export const ROUTE_WATCH_MAX_HOURS = 72;
export const ROUTE_WATCH_DEFAULT_HOURS = 24;
/** Watches one account may keep on one map. */
export const ROUTE_WATCH_LIMIT = 5;

const WatchSystem = z.object({ solarSystemId: EveId, name: z.string(), security: z.number() });

/**
 * A route a watch found: the jumps it counts, the gate jumps between the destination and the
 * mouth, the wormhole jumps between the mouth and Home (0 counted from the chain).
 */
export const RouteWatchRouteDto = z.object({
  jumps: z.number().int().nonnegative(),
  /** Jumps from the watched system to the mouth (stargates, bridges, Thera). */
  gates: z.number().int().nonnegative(),
  /** Jumps from the mouth through the chain to Home. */
  wormholeJumps: z.number().int().nonnegative(),
  /** The known-space system with the hole into the chain. */
  mouth: WatchSystem,
});
export type RouteWatchRouteDto = z.infer<typeof RouteWatchRouteDto>;

export const RouteWatchDto = z.object({
  id: Id,
  mapId: Id,
  /** Who set it: the only one it pings. */
  accountId: Id,
  ownerName: z.string(),
  target: WatchSystem,
  maxJumps: z.number().int().positive(),
  mode: RouteWatchMode,
  /** Optional: a server from before it counts from Home. */
  from: RouteWatchFrom.optional(),
  expiresAt: Timestamp,
  /** Kept until removed (`expiresAt` is then `ROUTE_WATCH_KEPT_UNTIL`). */
  kept: z.boolean().optional(),
  createdAt: Timestamp,
  /** The way home announced and still standing; null while the watch waits. */
  route: RouteWatchRouteDto.nullable(),
});
export type RouteWatchDto = z.infer<typeof RouteWatchDto>;

/** GET: the caller's watches on the map (every watch for map admins), and the Home they lead to. */
export const RouteWatchListDto = z.object({
  watches: z.array(RouteWatchDto),
  home: z.object({ solarSystemId: EveId, name: z.string() }).nullable(),
});
export type RouteWatchListDto = z.infer<typeof RouteWatchListDto>;

export const CreateRouteWatchRequest = z.object({
  /** The known-space system the route leads to (a trade hub, where the pilot waits). */
  solarSystemId: EveId,
  maxJumps: z.number().int().min(1).max(ROUTE_WATCH_MAX_JUMPS),
  mode: RouteWatchMode.default('highsec'),
  from: RouteWatchFrom.default('home'),
  /** How long it stays; null keeps it until removed. */
  hours: z.number().int().min(1).max(ROUTE_WATCH_MAX_HOURS).nullable().default(ROUTE_WATCH_DEFAULT_HOURS),
});
export type CreateRouteWatchRequest = z.infer<typeof CreateRouteWatchRequest>;
/** The request as a client sends it: what has a default may be left out. */
export type CreateRouteWatchInput = z.input<typeof CreateRouteWatchRequest>;

/**
 * `routes.watch_opened`: a way home within the watch's limits opened (`opened`), moved to another
 * mouth (`moved`), or came back through the mouth announced last within 15 minutes of closing
 * (`again`, posted without a mention).
 */
export const RouteWatchOpenedEvent = z.object({
  watch: RouteWatchDto,
  route: RouteWatchRouteDto,
  home: z.object({ solarSystemId: EveId, name: z.string() }),
  change: z.enum(['opened', 'moved', 'again']),
});
export type RouteWatchOpenedEvent = z.infer<typeof RouteWatchOpenedEvent>;

/** `routes.watch_closed`: the way announced has been gone for five minutes. */
export const RouteWatchClosedEvent = z.object({
  watch: RouteWatchDto,
  mouth: WatchSystem,
  home: z.object({ solarSystemId: EveId, name: z.string() }).nullable(),
});
export type RouteWatchClosedEvent = z.infer<typeof RouteWatchClosedEvent>;

/** `routes.watch_removed`: the watch was removed by someone (`removed`) or ran out (`expired`). */
export const RouteWatchRemovedEvent = z.object({
  id: Id,
  accountId: Id,
  reason: z.enum(['removed', 'expired']),
});
export type RouteWatchRemovedEvent = z.infer<typeof RouteWatchRemovedEvent>;
