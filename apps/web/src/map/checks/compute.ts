import {
  LIFETIME_MARK_HOURS,
  type ConnectionDto,
  type ConnectionIntelDto,
  type LifetimeMark,
  type MapSystemDto,
  type SignatureDto,
  type SiteCheckDto,
} from '@darkbeacon/shared';

/*
 * Site checks, computed in the browser from the map as it is: how far each system is from the
 * pilot's home over the map's connections, the way there, which sites match a check, and how long
 * that way is likely to stay open. Pure functions; the widget and the canvas only show them.
 */

const HOUR = 60 * 60 * 1000;
/** "Less than 4 hours remaining": what EOL means in game, and all an EOL hole has left. */
const EOL_MS = 4 * HOUR;

/** How long one connection can still be there, and what says so. */
export type Expiry =
  | {
      /** Its lifetime (its wormhole type's, or the default for the classes it joins) since first seen. */
      basis: 'lifetime';
      at: number;
      lifetimeHours: number;
      lifetimeFrom: 'type' | 'class';
      wormholeType: string | null;
      firstSeenAt: number;
    }
  /** Marked EOL then: at most 4 hours from that moment. */
  | { basis: 'eol'; at: number; markedAt: number }
  /** A lifetime mark ("less than 16 h left") set then. */
  | { basis: 'mark'; at: number; mark: LifetimeMark; markedAt: number };

type ExpiryConnection = Pick<
  ConnectionDto,
  'id' | 'type' | 'timeStatus' | 'eolAt' | 'updatedAt' | 'lifetime' | 'massStatus'
>;
type ExpiryIntel = Pick<ConnectionIntelDto, 'wormholeType'> & {
  time: Pick<ConnectionIntelDto['time'], 'firstSeenAt' | 'lifetimeHours' | 'lifetimeFrom'>;
};

/**
 * The latest moment a wormhole can still be open, from what the map knows: its lifetime counted
 * from when the map first saw it (the server's connection intel: the wormhole type's lifetime, or
 * the classes' default), 4 hours after it was marked EOL, a lifetime mark's hours after it was set;
 * the earliest of those. The connection's own marks are read live, the intel may be a minute old.
 * Undefined for stargates and bridges (they do not close); null when nothing is known.
 */
export function connectionExpiry(
  connection: ExpiryConnection,
  intel: ExpiryIntel | undefined,
): Expiry | null | undefined {
  if (connection.type !== 'wormhole') return undefined;
  const bounds: Expiry[] = [];
  if (intel && intel.time.lifetimeHours !== null) {
    bounds.push({
      basis: 'lifetime',
      at: intel.time.firstSeenAt + intel.time.lifetimeHours * HOUR,
      lifetimeHours: intel.time.lifetimeHours,
      lifetimeFrom: intel.time.lifetimeFrom ?? (intel.wormholeType ? 'type' : 'class'),
      wormholeType: intel.wormholeType,
      firstSeenAt: intel.time.firstSeenAt,
    });
  }
  if (connection.timeStatus === 'eol') {
    // EOL with no time of its own (older records): the last change is when it was seen so at the latest.
    const markedAt = connection.eolAt ?? connection.updatedAt;
    bounds.push({ basis: 'eol', at: markedAt + EOL_MS, markedAt });
  }
  if (connection.lifetime) {
    const { mark, at } = connection.lifetime;
    bounds.push({ basis: 'mark', at: at + LIFETIME_MARK_HOURS[mark] * HOUR, mark, markedAt: at });
  }
  if (bounds.length === 0) return null;
  return bounds.reduce((least, b) => (b.at < least.at ? b : least));
}

/** How a system is reached from home: the fewest jumps, and of those the way that stays open longest. */
export interface Reach {
  solarSystemId: number;
  jumps: number;
  /** The first system out of home on the way (the branch it hangs off); null for home itself. */
  branch: number | null;
  /** Home first, this system last. */
  systems: readonly number[];
  /** The connections in between, in order. */
  connections: readonly string[];
  /**
   * When the way can close at the latest: the earliest expiry of its wormholes. Null when one of
   * them has nothing known; undefined when it has no wormhole (home, stargates, bridges).
   */
  expiry: (Expiry & { connectionId: string }) | null | undefined;
}

/**
 * Every visible system the map's connections reach from `home`, by fewest jumps (stargates and
 * bridges count as jumps too; hidden systems are never routed through). Among ways of equal length
 * the one whose earliest closing is latest wins, so a pilot is shown the way most likely to hold.
 * With `now`, a connection already closed then (`isClosed`: EOL for over 4 hours, marked expired,
 * past its lifetime) is no way at all: nothing behind it is in reach through it.
 */
export function reachFrom(
  home: number | null,
  systems: ReadonlyMap<number, Pick<MapSystemDto, 'solarSystemId' | 'visible'>>,
  connections: Iterable<ExpiryConnection & Pick<ConnectionDto, 'source' | 'target'>>,
  expiryOf: (connection: ExpiryConnection) => Expiry | null | undefined,
  now?: number,
): Map<number, Reach> {
  const reach = new Map<number, Reach>();
  if (home === null || !systems.get(home)?.visible) return reach;
  const links = new Map<number, Array<{ to: number; connection: ExpiryConnection }>>();
  const link = (from: number, to: number, connection: ExpiryConnection) => {
    if (!systems.get(to)?.visible) return;
    const list = links.get(from) ?? [];
    list.push({ to, connection });
    links.set(from, list);
  };
  const expiries = new Map<string, Expiry | null | undefined>();
  for (const c of connections) {
    if (c.source === c.target) continue;
    const own = expiryOf(c);
    if (now !== undefined && own && isClosed(own.at, now)) continue;
    expiries.set(c.id, own);
    link(c.source, c.target, c);
    link(c.target, c.source, c);
  }

  reach.set(home, {
    solarSystemId: home,
    jumps: 0,
    branch: null,
    systems: [home],
    connections: [],
    expiry: undefined,
  });
  // Layer by layer: every way of length n to a system comes from a system at n - 1, each already
  // holding its own best way, so the best of them is the best way of length n.
  let layer = [home];
  while (layer.length > 0) {
    const next = new Map<number, Reach>();
    for (const from of layer) {
      const at = reach.get(from)!;
      for (const { to, connection } of links.get(from) ?? []) {
        if (reach.has(to)) continue;
        const own = expiries.get(connection.id);
        const expiry = earliest(
          at.expiry,
          own === undefined ? undefined : own && { ...own, connectionId: connection.id },
        );
        const candidate: Reach = {
          solarSystemId: to,
          jumps: at.jumps + 1,
          branch: at.branch ?? to,
          systems: [...at.systems, to],
          connections: [...at.connections, connection.id],
          expiry,
        };
        const held = next.get(to);
        if (!held || lastsLonger(candidate.expiry, held.expiry)) next.set(to, candidate);
      }
    }
    for (const [id, r] of next) reach.set(id, r);
    layer = [...next.keys()];
  }
  return reach;
}

type WayExpiry = Reach['expiry'];

/** The earlier of two closings; unknown (null) wins over any known one, nothing (undefined) loses. */
function earliest(a: WayExpiry, b: WayExpiry): WayExpiry {
  if (a === null || b === null) return null;
  if (a === undefined) return b;
  if (b === undefined) return a;
  return b.at < a.at ? b : a;
}

/** Whether a way that closes at `a` is better than one closing at `b`: never closing, then later, then known. */
function lastsLonger(a: WayExpiry, b: WayExpiry): boolean {
  if (a === undefined) return b !== undefined;
  if (b === undefined) return false;
  if (a === null) return false;
  if (b === null) return true;
  return a.at > b.at;
}

type CheckedSignature = Pick<SignatureDto, 'solarSystemId' | 'group' | 'name'>;

/** Whether a site answers a check: its category (when the check names one) and part of its name. */
export function matchesCheck(signature: CheckedSignature, check: SiteCheckDto): boolean {
  if (check.group !== null && signature.group !== check.group) return false;
  // A name-only check looks at sites, never at wormholes or what is not scanned yet.
  if (check.group === null && (signature.group === 'wormhole' || signature.group === 'unknown')) return false;
  const part = check.name?.trim().toLowerCase();
  if (part) return (signature.name ?? '').toLowerCase().includes(part);
  return true;
}

export interface CheckSystem {
  solarSystemId: number;
  /** Matching sites in it. */
  count: number;
  /** Their names, as scanned (sites probed to the group only have none). */
  names: readonly string[];
  reach: Reach;
}

export interface CheckDistance {
  jumps: number;
  count: number;
  /** By the branch out of home the systems hang off (none at 0 jumps), most sites first. */
  branches: ReadonlyArray<{ branch: number; count: number }>;
}

export interface CheckResult {
  check: SiteCheckDto;
  total: number;
  /**
   * The sites in reach the check would count without its name part (its category, or any site):
   * what a check that finds nothing says is there instead. Equal to `total` with no name part.
   */
  withoutName: number;
  /** Nearest first. */
  distances: readonly CheckDistance[];
  /** Nearest first, then most sites. */
  systems: readonly CheckSystem[];
}

/** The matching sites within the check's reach: the total, by distance and branch, and by system. */
export function runCheck(
  check: SiteCheckDto,
  reach: ReadonlyMap<number, Reach>,
  signatures: Iterable<CheckedSignature>,
): CheckResult {
  const bySystem = new Map<number, { count: number; names: string[] }>();
  const unnamed: SiteCheckDto = { ...check, name: null };
  let withoutName = 0;
  for (const signature of signatures) {
    const r = reach.get(signature.solarSystemId);
    if (!r || r.jumps > check.maxJumps) continue;
    if (matchesCheck(signature, unnamed)) withoutName += 1;
    if (!matchesCheck(signature, check)) continue;
    const entry = bySystem.get(signature.solarSystemId) ?? { count: 0, names: [] };
    entry.count += 1;
    if (signature.name) entry.names.push(signature.name);
    bySystem.set(signature.solarSystemId, entry);
  }
  const systems: CheckSystem[] = [...bySystem].map(([id, e]) => ({
    solarSystemId: id,
    count: e.count,
    names: e.names,
    reach: reach.get(id)!,
  }));
  systems.sort(
    (a, b) => a.reach.jumps - b.reach.jumps || b.count - a.count || a.solarSystemId - b.solarSystemId,
  );

  const distances = new Map<number, { count: number; branches: Map<number, number> }>();
  for (const s of systems) {
    const d = distances.get(s.reach.jumps) ?? { count: 0, branches: new Map() };
    d.count += s.count;
    if (s.reach.branch !== null)
      d.branches.set(s.reach.branch, (d.branches.get(s.reach.branch) ?? 0) + s.count);
    distances.set(s.reach.jumps, d);
  }
  return {
    check,
    total: systems.reduce((sum, s) => sum + s.count, 0),
    withoutName,
    distances: [...distances]
      .sort(([a], [b]) => a - b)
      .map(([jumps, d]) => ({
        jumps,
        count: d.count,
        branches: [...d.branches]
          .map(([branch, count]) => ({ branch, count }))
          .sort((a, b) => b.count - a.count || a.branch - b.branch),
      })),
    systems,
  };
}

/** "1 jump", "3 jumps". */
export const jumpsText = (jumps: number) => `${jumps} jump${jumps === 1 ? '' : 's'}`;

/**
 * Whether the breakdown says more than the systems' rows: sites at more than one distance, or
 * behind more than one hole out of home. One distance through one hole only repeats the rows.
 */
export function breakdownWorthSaying(result: CheckResult): boolean {
  const branches = new Set(result.distances.flatMap((d) => d.branches.map((b) => b.branch)));
  return result.distances.length > 1 || branches.size > 1;
}

/**
 * The breakdown in one line, as a pilot says it: "3 in home, 8 at 1 jump (4 via WH1, 3 via WH2,
 * 1 via WH8)". A distance reached through one branch only names it once ("2 at 2 jumps via WH1").
 */
export function breakdownText(result: CheckResult, branchName: (branch: number) => string): string {
  return result.distances
    .map((d) => {
      const head = d.jumps === 0 ? `${d.count} in home` : `${d.count} at ${jumpsText(d.jumps)}`;
      if (d.branches.length === 0) return head;
      if (d.branches.length === 1) return `${head} via ${branchName(d.branches[0]!.branch)}`;
      return `${head} (${d.branches.map((b) => `${b.count} via ${branchName(b.branch)}`).join(', ')})`;
    })
    .join(', ');
}

/** Whether a hole (or a way) that can last until `expiresAt` is closed at `now`: its latest moment passed. */
export function isClosed(expiresAt: number, now: number): boolean {
  return expiresAt - now <= 0;
}

/** The time left as a short mark: "~6h", "<1h", or "closed" once the latest moment has passed. */
export function validityText(expiresAt: number, now: number): string {
  const left = expiresAt - now;
  if (isClosed(expiresAt, now)) return 'closed';
  if (left < HOUR) return '<1h';
  return `~${Math.floor(left / HOUR)}h`;
}

/** "45 min", "3 h", "1 d 2 h": how long ago or how long, roughly. */
export function durationText(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h`;
  const rest = hours % 24;
  return `${Math.floor(hours / 24)} d${rest ? ` ${rest} h` : ''}`;
}

/**
 * What the validity mark is based on, in one or two sentences: the hole that closes first on the
 * way and why it closes then, and a hole at critical mass on the way, which may close sooner.
 */
export function validityBasis(
  expiry: Expiry,
  hole: string,
  now: number,
  critical: readonly string[] = [],
): string {
  const lines: string[] = [];
  const upTo = `At most ${durationText(expiry.at - now)} left on this way`;
  switch (expiry.basis) {
    case 'lifetime': {
      const kind =
        expiry.lifetimeFrom === 'type' && expiry.wormholeType
          ? `a ${expiry.wormholeType} lives ${expiry.lifetimeHours} h`
          : `a hole between these classes lives ${expiry.lifetimeHours} h`;
      lines.push(
        `${upTo}: the hole into ${hole} was first seen ${durationText(now - expiry.firstSeenAt)} ago and ${kind}.`,
      );
      break;
    }
    case 'eol':
      lines.push(
        `${upTo}: the hole into ${hole} was marked EOL ${durationText(now - expiry.markedAt)} ago (EOL lasts at most 4 h).`,
      );
      break;
    case 'mark':
      lines.push(
        expiry.mark === 'expired'
          ? `The hole into ${hole} was marked as closing ${durationText(now - expiry.markedAt)} ago.`
          : `${upTo}: the hole into ${hole} was marked less than ${LIFETIME_MARK_HOURS[expiry.mark]} h left ${durationText(now - expiry.markedAt)} ago.`,
      );
      break;
  }
  if (critical.length > 0)
    lines.push(`Critical mass on the hole into ${critical.join(', ')}: it may close sooner.`);
  return lines.join(' ');
}
