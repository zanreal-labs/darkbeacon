'use client';

import { useQuery } from '@tanstack/react-query';
import {
  routes,
  type RouteDto,
  type RouteHoleDto,
  type TheraConnectionDto,
  type TheraDto,
} from '@darkbeacon/shared';
import { api } from '../lib/api';
import type { StarModel } from './model';
import { THERA, TURNUR } from './travel';

/** The server reads EVE-Scout every five minutes; the map asks as often. */
const EVE_SCOUT_EVERY_MS = 5 * 60_000;

/**
 * EVE-Scout's public Thera and Turnur holes, as the server last read them (the same query the
 * map's routing settings use, so they share one cache).
 */
export function useEveScout(enabled = true) {
  return useQuery({
    queryKey: ['eve-scout'],
    queryFn: ({ signal }) => api<TheraDto>(routes.routing.eveScout.path, { signal }),
    enabled,
    staleTime: 60_000,
    refetchInterval: EVE_SCOUT_EVERY_MS,
    retry: false,
  });
}

/** A hole's far side on the star map. */
export interface HoleMark {
  hub: 'thera' | 'turnur';
  /** Star map index of the far side. */
  at: number;
}

/** Where the listed holes come out in known space, as star map indexes (j-space ends are not drawn). */
export function holeMarks(feed: TheraDto | undefined, model: StarModel): HoleMark[] {
  return (feed?.connections ?? []).flatMap((c) => {
    const at = model.indexById.get(c.solarSystemId);
    return at === undefined ? [] : [{ hub: c.hub, at }];
  });
}

/**
 * The holes a system's card lists: those coming out there, or every hole of the hub when the
 * system is Turnur (the far sides nearest first by name of region, then system).
 */
export function holesFor(feed: TheraDto | undefined, eveId: number): TheraConnectionDto[] {
  const all = feed?.connections ?? [];
  if (eveId === TURNUR || eveId === THERA) {
    const hub = eveId === TURNUR ? 'turnur' : 'thera';
    return all
      .filter((c) => c.hub === hub)
      .sort((a, b) => a.regionName.localeCompare(b.regionName) || a.name.localeCompare(b.name));
  }
  return all.filter((c) => c.solarSystemId === eveId);
}

/** EVE-Scout's ship sizes in the game's words. */
const SIZES: Record<string, string> = {
  small: 'Frigate',
  medium: 'Cruiser',
  large: 'Battleship',
  xlarge: 'Freighter',
  capital: 'Capital',
};

export function shipSizeLabel(size: string | null): string | null {
  return size === null ? null : (SIZES[size] ?? size);
}

/** "14 h left", "40 min left"; null when EVE-Scout gives no end. */
export function hoursLeft(hole: { remainingHours: number | null }): string | null {
  const h = hole.remainingHours;
  if (h === null) return null;
  return h >= 1 ? `${Math.floor(h)} h left` : `${Math.max(1, Math.round(h * 60))} min left`;
}

/** What a pinned route says: how far, and the first Thera or Turnur hole it takes. */
export interface RouteSummary {
  jumps: number;
  /** The first EVE-Scout hole on the way, with the system it is entered from. */
  hole: { hub: 'thera' | 'turnur'; from: string; to: string; hole: RouteHoleDto } | null;
  /** Holes on the way (EVE-Scout's and the chain's), not counting stargates or bridges. */
  holes: number;
}

export function routeSummary(route: RouteDto): RouteSummary | null {
  if (route.jumps === null) return null;
  let first: RouteSummary['hole'] = null;
  let holes = 0;
  for (let k = 1; k < route.steps.length; k++) {
    const step = route.steps[k]!;
    const prev = route.steps[k - 1]!;
    if (step.edge === 'eve-scout' || step.via === 'wormhole') holes++;
    if (first === null && step.edge === 'eve-scout' && step.hole) {
      const hub = step.hole.hubSystemId === TURNUR ? 'turnur' : 'thera';
      first = { hub, from: prev.name, to: step.name, hole: step.hole };
    }
  }
  return { jumps: route.jumps, hole: first, holes };
}
