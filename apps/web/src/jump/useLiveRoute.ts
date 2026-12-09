'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  buildPath,
  pingPlace,
  routes,
  type MapSnapshot,
  type PlaceMap,
  type StreamSnapshotDto,
  type TheraDto,
} from '@darkbeacon/shared';
import { api } from '../lib/api';
import { myTrackingKey } from '../lib/characters';
import { useStream } from '../lib/RealtimeProvider';
import { useUniverseSystems } from '../lib/universe';
import { routeKeys } from '../map/routes/api';
import { useToast } from '../ui';
import { chainChange, changeText, holeWarning, hopOf, progressOn, type Hop } from './live';
import type { StarModel } from './model';
import { missingHoles, type TravelLeg, type TravelSystem } from './travel';

/** Map events after which the chain (its holes, signatures, labels) is read again. */
const CHAIN_EVENTS = /^(system|connection|signature)\./;
/** Events of a tracked character: where mine are is read again at once. */
const CHARACTER_EVENTS = new Set(['character.moved', 'character.jumped', 'character.online_changed']);

const legsKey = (legs: readonly TravelLeg[] | null) =>
  legs === null
    ? null
    : legs.map((l) => `${l.from.id}>${l.to.id}:${l.kind}:${l.connectionId ?? ''}`).join(',');

interface Progress {
  /** The route this follows: destination and stops (a new one starts over). */
  key: string;
  /** The pilot's system when last seen. */
  here: number | null;
  flown: TravelLeg[];
  /** The way on from `here`: the answer for it, else what was left of the one before. */
  route: TravelLeg[] | null;
  routeKey: string | null;
  /** How many times the pilot left the route, and where they were then. */
  offRoute: number;
  offAt: number | null;
}

export interface LiveRouteState {
  /** Legs flown since the route was set, oldest first. */
  flown: readonly TravelLeg[];
  /** The way on from the pilot's system; null while it is asked for the first time. */
  ahead: readonly TravelLeg[] | null;
  /** The pilot's system as the route shows it. */
  here: TravelSystem | null;
  /** A system as the map writes a place: "J014348 (Home)", "Amamake (WH2)". */
  place(id: number, name: string): string;
  hop(leg: TravelLeg): Hop | null;
  warning(leg: TravelLeg): 'EOL' | 'Critical' | null;
}

/**
 * The bookkeeping of a route flown live. `legs` is the way from `here` to the destination as the
 * routing answers it (null while asked). When the pilot jumps along it, the legs behind count as
 * flown; when they land anywhere else, the route is asked again from there (`legs` follows `here`)
 * and one toast says so. The map's chain is read on every change of its holes: a hole ahead that
 * closes, goes end of life or critical (or an EVE-Scout hole that is gone) asks the route again and
 * says so in one toast.
 */
export function useLiveRoute({
  on,
  mapId,
  here,
  routeOf,
  legs,
  model,
  scout,
}: {
  on: boolean;
  mapId: string | null;
  here: number | null;
  /** Destination and stops, as ids: a new route starts over. */
  routeOf: string;
  legs: TravelLeg[] | null;
  model: StarModel;
  scout: TheraDto | null | undefined;
}): LiveRouteState {
  const client = useQueryClient();
  const toast = useToast();
  const stream = on && mapId !== null ? `map:${mapId}` : null;

  // The chain as the map has it: its holes (closed, end of life, critical), the signatures to warp
  // to, and its systems and Labels to write places.
  const chainKey = ['jump-live-chain', mapId] as const;
  const chain = useQuery({
    queryKey: chainKey,
    queryFn: ({ signal }) =>
      api<StreamSnapshotDto>(buildPath(routes.realtime.snapshot.path, { stream: `map:${mapId}` }), {
        signal,
      }).then((answer) => answer.data as MapSnapshot),
    enabled: stream !== null,
    staleTime: 30_000,
    retry: false,
  });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  useStream(stream, (message) => {
    if (message.op !== 'event') return;
    const type = message.event.type;
    if (CHARACTER_EVENTS.has(type)) {
      void client.invalidateQueries({ queryKey: myTrackingKey });
      return;
    }
    if (!CHAIN_EVENTS.test(type)) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      void client.invalidateQueries({ queryKey: chainKey });
      void client.invalidateQueries({ queryKey: routeKeys.all(mapId!) });
    }, 400);
  });

  // Where the pilot is on the route: what they flew, what is left.
  const key = `${on ? 'on' : 'off'}|${routeOf}`;
  const fresh = legsKey(legs);
  const [state, setState] = useState<Progress>(() => ({
    key,
    here,
    flown: [],
    route: legs,
    routeKey: fresh,
    offRoute: 0,
    offAt: null,
  }));
  let next = state;
  if (state.key !== key) {
    next = { ...state, key, here, flown: [], route: legs, routeKey: fresh, offAt: null };
  } else if (here !== state.here) {
    const before = state.route;
    const k = before !== null && here !== null ? progressOn(before, here) : null;
    const left = k === null && state.here !== null && here !== null && (before?.length ?? 0) > 0;
    next = {
      ...state,
      here,
      flown: k ? [...state.flown, ...before!.slice(0, k)] : state.flown,
      route: k !== null ? before!.slice(k) : null,
      routeKey: null,
      offRoute: left ? state.offRoute + 1 : state.offRoute,
      offAt: left ? here : state.offAt,
    };
  }
  if (legs !== null && fresh !== next.routeKey && (legs.length === 0 || legs[0]!.from.id === here))
    next = { ...next, route: legs, routeKey: fresh };
  if (next !== state) setState(next);

  // What changed on the chain ahead, counted, with its line.
  const connections = chain.data?.connections ?? null;
  const [seen, setSeen] = useState<{
    connections: MapSnapshot['connections'] | null;
    gone: string;
    count: number;
    text: string | null;
  }>({ connections, gone: '', count: 0, text: null });
  // Names of the systems on the way (wormhole space too: the star map has known space only).
  const routeNames = useMemo(() => {
    const names = new Map<number, string>();
    for (const leg of [...next.flown, ...(next.route ?? [])]) {
      names.set(leg.from.id, leg.from.name);
      names.set(leg.to.id, leg.to.name);
    }
    return names;
  }, [next.flown, next.route]);
  const nameOf = useCallback(
    (id: number) => {
      const i = model.indexById.get(id);
      return i === undefined ? routeNames.get(id) : model.names[i];
    },
    [model, routeNames],
  );
  const placeMap = useMemo((): PlaceMap | null => {
    const data = chain.data;
    if (!data?.systems || !data.connections) return null;
    return {
      systems: data.systems,
      connections: data.connections,
      systemLabels: data.map?.systemLabels ?? [],
      nameOf,
    };
  }, [chain.data, nameOf]);
  const place = useCallback((id: number, name: string) => pingPlace(id, placeMap, name), [placeMap]);
  const ahead = next.route;
  let seenNext = seen;
  if (on && connections && connections !== seen.connections) {
    const change = seen.connections && ahead ? chainChange(ahead, seen.connections, connections) : null;
    seenNext = {
      ...seenNext,
      connections,
      count: change ? seenNext.count + 1 : seenNext.count,
      text: change ? changeText(change, place) : seenNext.text,
    };
  }
  const gone = on && scout && ahead ? missingHoles(ahead, scout) : [];
  const goneKey = gone.map((leg) => leg.hole!.id).join(',');
  if (goneKey !== seenNext.gone) {
    const first = gone[0];
    seenNext = {
      ...seenNext,
      gone: goneKey,
      count: first ? seenNext.count + 1 : seenNext.count,
      text: first
        ? `The ${first.kind === 'turnur' ? 'Turnur' : 'Thera'} hole in ${place(first.from.id, first.from.name)} is gone. Route planned again.`
        : seenNext.text,
    };
  }
  if (seenNext !== seen) setSeen(seenNext);

  // One toast per change: the pilot left the route, or a hole on it changed.
  const said = useRef({ off: 0, chain: 0 });
  useEffect(() => {
    if (state.offRoute <= said.current.off) return;
    said.current.off = state.offRoute;
    if (state.offAt === null) return;
    const name = nameOf(state.offAt) ?? 'here';
    toast({ id: 'live-route', title: `Off the route. Planned again from ${place(state.offAt, name)}.` });
  }, [state.offRoute, state.offAt, nameOf, place, toast]);
  useEffect(() => {
    if (seen.count <= said.current.chain || !seen.text) return;
    said.current.chain = seen.count;
    if (mapId) void client.invalidateQueries({ queryKey: routeKeys.all(mapId) });
    toast({ id: 'live-route', title: seen.text, tone: 'warning' });
  }, [seen.count, seen.text, mapId, client, toast]);

  // The pilot's system: from the route when it has it, else the universe data.
  const info = useUniverseSystems(on && here !== null && ahead?.[0]?.from.id !== here ? [here] : []);
  const hereSystem = useMemo((): TravelSystem | null => {
    if (here === null) return null;
    if (ahead?.[0]?.from.id === here) return ahead[0].from;
    const last = next.flown.at(-1);
    if (last?.to.id === here) return last.to;
    const u = info.get(here);
    const name = u?.name ?? nameOf(here);
    if (!name) return null;
    return {
      id: here,
      name,
      security: u?.security ?? model.security[model.indexById.get(here) ?? -1] ?? 0,
      region: u?.regionName ?? '',
      whClass: u?.whClass ?? null,
      classLabel: null,
    };
  }, [here, ahead, next.flown, info, nameOf, model]);

  const signatures = chain.data?.signatures;
  const hop = useCallback((leg: TravelLeg) => hopOf(leg, signatures, scout), [signatures, scout]);
  const warning = useCallback((leg: TravelLeg) => holeWarning(leg, connections), [connections]);
  return { flown: next.flown, ahead, here: hereSystem, place, hop, warning };
}
