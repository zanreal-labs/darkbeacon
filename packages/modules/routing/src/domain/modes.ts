import type { RouteMode, RouteWatchMode } from '@darkbeacon/shared';
import { displaySecurity, FACTION_POLICE_THRESHOLDS, isHighSec } from './security.js';

/** What the route engine knows about a system. */
export interface RouteNode {
  id: number;
  security: number;
  /** SDE wormhole class id (see UniverseSystemDto). */
  whClass: number | null;
  /** How the Triglavian invasion left a known-space system; absent when untouched or unknown. */
  invasion?: Invasion;
}

/**
 * Outcome of the Triglavian invasion: `edencom` (an EDENCOM fortress system), `triglavian` (a
 * Triglavian minor victory) or `final` (taken into Pochven).
 */
export type Invasion = 'edencom' | 'triglavian' | 'final';

/** Wormhole space: C1-C6, Thera, shattered frigate systems and the Drifter systems. */
export function isWormholeSpace(node: Pick<RouteNode, 'whClass'>): boolean {
  const c = node.whClass;
  return c !== null && ((c >= 1 && c <= 6) || (c >= 12 && c <= 18));
}

/** Known-space high-sec (wormhole space has -1.0 and never counts). */
export function isHighSecSpace(node: RouteNode): boolean {
  return !isWormholeSpace(node) && isHighSec(node.security);
}

/** Extra cost of entering a system the `safer` mode would rather avoid. */
export const SAFER_PENALTY = 50;

/**
 * How a mode treats a system on the way: whether it may be entered at all (the start never needs
 * to be) and what entering it costs. Costs are integers >= 1, so the cheapest route is also the
 * shortest one whenever no penalty applies.
 */
export interface RoutePolicy {
  /** Cache key: equal keys route the same way. */
  key: string;
  mode: RouteMode;
  allows(node: RouteNode): boolean;
  cost(node: RouteNode): number;
}

/**
 * The policy of a mode. `pilot` needs `closed`, the number of high-sec levels whose faction police
 * attack the pilot (see `closedLevels`).
 */
export function policyFor(mode: RouteMode, closed = 0): RoutePolicy {
  switch (mode) {
    case 'shortest':
      return { key: mode, mode, allows: () => true, cost: () => 1 };
    case 'safer':
      return {
        key: mode,
        mode,
        allows: () => true,
        cost: (node) => (isHighSecSpace(node) ? 1 : 1 + SAFER_PENALTY),
      };
    case 'highsec':
      // Known space only in high-sec; the chain's wormhole systems stay usable to get out.
      return {
        key: mode,
        mode,
        allows: (node) => isWormholeSpace(node) || isHighSecSpace(node),
        cost: () => 1,
      };
    case 'outlaw':
      return { key: mode, mode, allows: (node) => !isHighSecSpace(node), cost: () => 1 };
    case 'pilot': {
      const levels = FACTION_POLICE_THRESHOLDS.slice(0, Math.max(0, Math.min(closed, 6))).map((r) => r.level);
      const forbidden = (node: RouteNode) =>
        isHighSecSpace(node) &&
        levels.some((level) => Math.abs(level - displaySecurity(node.security)) < 1e-9);
      return { key: `pilot:${levels.length}`, mode, allows: (node) => !forbidden(node), cost: () => 1 };
    }
  }
}

/**
 * The policy of a route alert's rule: high-sec only and any way as the jump planner has them, and
 * `nonull`, which keeps to high- and low-sec known space (and the chain's wormholes to get out):
 * no null-sec, no Pochven.
 */
export function watchPolicy(mode: RouteWatchMode): RoutePolicy {
  if (mode !== 'nonull') return policyFor(mode);
  return {
    key: mode,
    mode: 'shortest',
    allows: (node) => isWormholeSpace(node) || (node.whClass !== 25 && node.security > 0),
    cost: () => 1,
  };
}

/**
 * The one kind of space every system of a route is in, or `mixed`: high-sec (true security of
 * 0.45 and up), low-sec (above 0.0) or null-sec (0.0 and below) known space. Wormhole space and
 * Pochven make any route `mixed`.
 */
export function routeSpace(nodes: readonly Pick<RouteNode, 'security' | 'whClass'>[]): RouteSpaceKind {
  let kind: RouteSpaceKind | null = null;
  for (const node of nodes) {
    if (isWormholeSpace(node) || node.whClass === 25) return 'mixed';
    const here: RouteSpaceKind = isHighSec(node.security) ? 'high' : node.security > 0 ? 'low' : 'null';
    if (kind !== null && kind !== here) return 'mixed';
    kind = here;
  }
  return kind ?? 'mixed';
}

export type RouteSpaceKind = 'high' | 'low' | 'null' | 'mixed';
