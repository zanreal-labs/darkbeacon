'use client';

import { useMemo } from 'react';
import { useQueries } from '@tanstack/react-query';
import { routeSummary } from '../../jump/holes';
import { useSystemMarks } from '../../jump/marks';
import type { PinnedWay } from '../SystemNode';
import { routeQuery, useRoutePreferences } from './api';

/** The ways are asked again this often: EVE-Scout's holes and the chain change. */
const AGAIN_MS = 2 * 60_000;
const NONE: readonly number[] = [];

/**
 * How far the systems I pinned (Turnur...) are from each exit of the chain on its own, with my
 * route options (gates, Thera and Turnur holes, bridges) but none of the map's wormholes, for the
 * chips under the exits: scanning down a new hole shows at once whether it leads anywhere near.
 * The pins are the jump planner's, kept with my preferences. Asked again every two minutes.
 */
export function usePinnedWays(
  mapId: string,
  exits: readonly number[],
  enabled: boolean,
): ReadonlyMap<number, PinnedWay[]> {
  const marks = useSystemMarks(enabled);
  const pins = enabled ? marks.routes : NONE;
  const routing = useRoutePreferences(pins.length > 0 && exits.length > 0);
  const pairs = useMemo(
    () => exits.flatMap((from) => pins.filter((to) => to !== from).map((to) => ({ from, to }))),
    [exits, pins],
  );
  const answers = useQueries({
    queries: pairs.map(({ from, to }) => ({
      ...routeQuery(mapId, from, to, routing.preferences, true),
      enabled: routing.loaded,
      refetchInterval: AGAIN_MS,
      retry: false,
    })),
    combine: (results) => results.map((r) => r.data),
  });
  return useMemo(() => {
    const byExit = new Map<number, PinnedWay[]>();
    pairs.forEach(({ from, to }, k) => {
      const route = answers[k];
      if (!route) return;
      const summary = routeSummary(route);
      // A way that does not exist says nothing about its target's name: leave it out.
      if (route.steps.length === 0) return;
      const way: PinnedWay = {
        solarSystemId: to,
        name: route.steps[route.steps.length - 1]?.name ?? String(to),
        jumps: summary?.jumps ?? null,
        hole: summary?.hole?.hub ?? null,
      };
      const list = byExit.get(from) ?? [];
      list.push(way);
      byExit.set(from, list);
    });
    // In the order they were pinned.
    for (const list of byExit.values())
      list.sort((a, b) => pins.indexOf(a.solarSystemId) - pins.indexOf(b.solarSystemId));
    return byExit;
  }, [pairs, pins, answers]);
}
