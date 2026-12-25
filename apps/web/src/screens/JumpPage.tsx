'use client';

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import {
  keepPreviousData,
  useQueries,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query';
import {
  fatigueMinutesLeft,
  jumpRouteKey,
  routes,
  standingTone,
  type JumpMetaDto,
  type JumpFuelPricesDto,
  type JumpPlanDto,
  type JumpPlannerRouteDto,
  type JumpRouteDto,
  type JumpPlanRequest,
  type JumpShareCreatedDto,
  type JumpShareRequest,
  type JumpUniverseDto,
  type MapIntelDto,
  type RouteDto,
  type ThreatKind,
} from '@darkbeacon/shared';
import { api } from '../lib/api';
import { useMapTrackingSettings, useMyTracking } from '../lib/characters';
import { useKnownStructures, useRangeLookups } from '../lib/known-structures';
import { useMe } from '../lib/session';
import { usePageView } from '../lib/useTelemetry';
import { useBreadcrumbs } from '../shell/breadcrumbs';
import { ErrorState, useToast } from '../ui';
import type { Overlay, RouteLeg } from '../jump/draw';
import { endpointsReducer, settleTrip, type Trip } from '../jump/endpoints';
import {
  FreightPanel,
  JumpPanel,
  RouteChoices,
  TravelTotalsBubble,
  type ForeignSpace,
} from '../jump/JumpPanel';
import { holderStanding, useStandings } from '../lib/intel';
import { useThreats } from '../lib/threats';
import { useSystemMarks } from '../jump/marks';
import { MapFilter } from '../jump/MapFilter';
import { HolesToggle } from '../jump/HolesToggle';
import { holeMarks, holesFor, useEveScout } from '../jump/holes';
import { PinnedRoutes } from '../jump/PinnedRoutes';
import { MapSearch } from '../jump/MapSearch';
import { SystemCard } from '../jump/SystemCard';
import { SystemMenu } from '../jump/SystemMenu';
import {
  buildStarModel,
  distanceLy,
  hasStation,
  isHighSec,
  noCynoReason,
  type StarModel,
} from '../jump/model';
import { useFatigueClock, useJumpPilot } from '../jump/pilot';
import { loadSettings, saveSettings, type PlannerSettings } from '../jump/settings';
import { readLocalRoute, rememberPlan, restoreRoute, routeOf, useRouteSync } from '../jump/savedRoute';
import { useMapBridges } from '../jump/bridges';
import { useDockSystems } from '../jump/docks';
import { StarMap, type StarMapHandle } from '../jump/StarMap';
import { mapLegs, travelPlan, TURNUR, type TravelLeg } from '../jump/travel';
import { routeQuery, useRoutePreferences } from '../map/routes/api';
import { FLEET_SKIP, fleetFromParam, fleetParam, LIVE_POLL_MS, livePilot } from '../jump/live';
import { LiveRoute } from '../jump/LiveRoute';
import { useLiveRoute } from '../jump/useLiveRoute';
import { pushRecent, suggestionsFor, type CharacterPlace, type SuggestionSources } from '../jump/suggest';
import styles from '../jump/jump.module.css';
import { JumpLoading } from './JumpLoading';
import type { PlannerMap } from './JumpPlannerClient';

/**
 * `/jump`: the jump planner. A map of all known space where a capital's jump route is planned
 * from A to B; the route comes from the server (`POST /api/jumps/plan`), the map data once per
 * dataset version (cached by the browser for good). Its travel mode plans a trip for any ship
 * over stargates, the viewer's map's chain and the Thera and Turnur holes, through the map's
 * routing (`GET /api/maps/:mapId/route`, one request per two points of the trip).
 */
export function JumpPage({ meta, chain = null }: { meta: JumpMetaDto; chain?: PlannerMap | null }) {
  useBreadcrumbs([{ label: 'Planner' }]);
  usePageView('jump');
  const universe = useQuery({
    queryKey: ['jumps', 'universe', meta.version],
    queryFn: () =>
      api<JumpUniverseDto>(`${routes.jumps.universe.path}?v=${encodeURIComponent(meta.version)}`),
    staleTime: Infinity,
    gcTime: Infinity,
    retry: 1,
  });
  const model = useMemo(() => (universe.data ? buildStarModel(universe.data) : null), [universe.data]);
  if (universe.isError)
    return (
      <div className={styles.page} data-immersive>
        <div className={styles.overlayCard}>
          <ErrorState
            title="The star map did not load"
            error={universe.error}
            onRetry={() => void universe.refetch()}
          />
        </div>
      </div>
    );
  if (!model) return <JumpLoading />;
  return <Planner meta={meta} model={model} chain={chain} />;
}

const PLAN_STALE = 5 * 60_000;

const planKey = (request: JumpPlanRequest | null) => ['jumps', 'plan', request] as const;

function fetchPlan(request: JumpPlanRequest, signal: AbortSignal): Promise<JumpPlanDto> {
  return api<JumpPlanDto>(routes.jumps.plan.path, { method: 'POST', json: request, signal });
}

/** What the planner keeps of each route request of a trip (only what changes with the answer). */
function tripAnswers(results: Array<UseQueryResult<RouteDto>>) {
  return results.map((r) => ({ data: r.data, error: r.error }));
}

/** The systems of a route in order: where it starts, then where each leg ends. */
function routeSystems(legs: readonly RouteLeg[]): number[] {
  return [legs[0]!.from, ...legs.map((l) => l.to)];
}

interface Pinned {
  system: number;
  at: { x: number; y: number };
}

/** Below the shell's phone breakpoint the controls become a bottom sheet. */
const PHONE = '(max-width: 767px)';

function readQuery(): URLSearchParams {
  return typeof window === 'undefined' ? new URLSearchParams() : new URLSearchParams(window.location.search);
}

function Planner({ meta, model, chain }: { meta: JumpMetaDto; model: StarModel; chain: PlannerMap | null }) {
  const mapRef = useRef<StarMapHandle>(null);
  const indexByName = useMemo(() => {
    const map = new Map<string, number>();
    for (let i = 0; i < model.size; i++) map.set(model.keys[i]!, i);
    return map;
  }, [model]);
  const regionByName = useMemo(
    () => new Map(model.regionNames.map((name, i) => [name.toLowerCase(), i])),
    [model],
  );
  const find = (name: string | null) => (name ? (indexByName.get(name.toLowerCase()) ?? null) : null);
  const viaOf = (query: URLSearchParams) =>
    (query.get('via') ?? '')
      .split(',')
      .map((name) => find(name.trim()))
      .filter((i): i is number => i !== null);

  // The route I left (kept for my account, and in this browser so it draws before any request),
  // unless the address names another one: a link wins. The plan last shown for it is drawn again
  // at once, and asked again only once it is old.
  const client = useQueryClient();
  const [opening] = useState(() => {
    const local = readLocalRoute();
    const query = readQuery();
    const kept = local?.route ? restoreRoute(local.route, model) : null;
    const named = query.has('from') || query.has('to') || query.has('via');
    const address = {
      origin: find(query.get('from')),
      destination: find(query.get('to')),
      stops: viaOf(query),
    };
    const same =
      kept !== null &&
      kept.origin === address.origin &&
      kept.destination === address.destination &&
      kept.stops.join(',') === address.stops.join(',');
    const fromAddress = named && !same;
    if (!fromAddress && local?.plan)
      client.setQueryData(planKey(JSON.parse(local.plan.request) as JumpPlanRequest), local.plan.answer, {
        updatedAt: local.plan.at,
      });
    return { local, kept: fromAddress ? null : kept, fromAddress };
  });

  // The planner renders in the browser only, so remembered settings and the address
  // (?from=&to=&ship=) are read straight away.
  // An address with `mode=travel` opens the travel mode; one with a ship, that ship's jump mode.
  const [settings, setSettings] = useState<PlannerSettings>(() => {
    const stored = loadSettings();
    if (opening.kept) return { ...stored, ...opening.kept.settings };
    const query = readQuery();
    // A shared route says how big the fleet's ships are (`fleet=`); without it, as kept here.
    const fleet = fleetFromParam(query.get('fleet'));
    if (query.get('mode') === 'travel')
      return {
        ...stored,
        mode: 'travel',
        ...(fleet ? { fleet } : query.has('to') ? { fleet: 'small' } : {}),
      };
    const ship = query.get('ship');
    return ship ? { ...stored, ship, mode: 'jump' } : stored;
  });
  const travel = settings.mode === 'travel';
  // Start and destination change in one step (a reorder is never seen half done).
  const [ends, dispatch] = useReducer(endpointsReducer, null, () =>
    opening.kept
      ? { origin: opening.kept.origin, destination: opening.kept.destination }
      : { origin: find(readQuery().get('from')), destination: find(readQuery().get('to')) },
  );
  const { origin, destination } = ends;
  // Stops on the way, in order; an empty picker (null) until a system is chosen for it.
  const [stops, setStops] = useState<Array<number | null>>(() =>
    opening.kept ? [...opening.kept.stops] : viaOf(readQuery()),
  );
  // The alternative picked on the kept route, chosen again once the plan answers.
  const [wantedRoute, setWantedRoute] = useState<string | null>(() => opening.kept?.route ?? null);
  const via = useMemo(() => stops.filter((i): i is number => i !== null), [stops]);
  // A trip through stops may end where it started (C-J6MT > Amamake > C-J6MT): then the ends may
  // be one system; without a stop, picking the other end's system swaps them as before.
  const looping = stops.some((s) => s !== null);
  // Every change to the points (a stop added, removed, moved) leaves the last system in the list
  // as the destination; the plan is asked again for it.
  const setTrip = (next: Trip) => {
    const trip = settleTrip(next);
    dispatch({ type: 'set', origin: trip.origin, destination: trip.destination });
    setStops([...trip.stops]);
  };
  // "Add stop" adds an empty stop before the destination, as a maps app does: the destination
  // stays the last system and the route on screen stays until the stop is picked.
  const addStop = () => {
    if (destination === null) {
      document.querySelector<HTMLInputElement>('[data-picker="destination"] input')?.focus();
      return;
    }
    const row = stops.length + 1;
    setStops((s) => [...s, null]);
    requestAnimationFrame(() =>
      document.querySelector<HTMLInputElement>(`[data-point="${row}"] input`)?.focus(),
    );
  };
  const removeStop = (n: number) => setTrip({ origin, destination, stops: stops.filter((_, k) => k !== n) });
  // A system picked for either end is remembered as a recent pick (reorders and the address are not).
  const remember = useCallback(
    (system: number | null) => {
      if (system === null) return;
      const name = model.names[system]!;
      setSettings((s) => (s.recent[0] === name ? s : { ...s, recent: pushRecent(s.recent, name) }));
    },
    [model],
  );
  const setOrigin = useCallback(
    (system: number | null) => {
      if (looping && system !== null && system === destination)
        dispatch({ type: 'set', origin: system, destination });
      else dispatch({ type: 'origin', system });
      remember(system);
    },
    [remember, looping, destination],
  );
  const pickDestination = (system: number | null) => {
    // Taking the destination away makes the last stop the destination.
    if (system === null && stops.length > 0) {
      setTrip({ origin, destination: null, stops });
      return;
    }
    if (looping && system !== null && system === origin)
      dispatch({ type: 'set', origin, destination: system });
    else dispatch({ type: 'destination', system });
    remember(system);
  };
  const [hover, setHover] = useState<Pinned | null>(null);
  const [pinned, setPinned] = useState<Pinned | null>(null);
  // The system right-clicked (on touch, held) and where in the window its menu opens.
  const [menu, setMenu] = useState<Pinned | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const [activeLeg, setActiveLeg] = useState<number | null>(null);
  // A route system clicked in the panel: the map shows the range of a jump from it (on that route).
  const [rangeOn, setRangeOn] = useState<{ legs: unknown; at: number } | null>(null);
  // Phones start with the sheet folded, so the map shows first.
  const [panelOpen, setPanelOpen] = useState(() => !(window.matchMedia?.(PHONE).matches ?? false));
  const [phone, setPhone] = useState(() => window.matchMedia?.(PHONE).matches ?? false);

  useEffect(() => {
    const media = window.matchMedia?.(PHONE);
    if (!media) return;
    const update = () => setPhone(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

  useEffect(() => saveSettings(settings), [settings]);

  const ship =
    meta.ships.find((s) => s.name === settings.ship) ??
    meta.ships.find((s) => s.name === 'Ark') ??
    meta.ships[0]!;

  useEffect(() => {
    const query = new URLSearchParams();
    const set = (key: string, value: string | null) => (value ? query.set(key, value) : query.delete(key));
    set('from', origin === null ? null : model.names[origin]!);
    set('to', destination === null ? null : model.names[destination]!);
    set('via', via.length > 0 ? via.map((i) => model.names[i]!).join(',') : null);
    set('ship', travel ? null : ship.name);
    set('mode', travel ? 'travel' : null);
    set('fleet', travel ? fleetParam(settings.fleet) : null);
    const search = query.toString();
    window.history.replaceState(
      window.history.state,
      '',
      `${window.location.pathname}${search ? `?${search}` : ''}`,
    );
  }, [origin, destination, via, ship.name, travel, settings.fleet, model]);

  const avoidSystems = useMemo(
    () => new Set(settings.avoidSystems.flatMap((name) => find(name) ?? [])),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- find reads indexByName
    [settings.avoidSystems, indexByName],
  );
  const avoidRegions = useMemo(
    () => settings.avoidRegions.flatMap((name) => regionByName.get(name.toLowerCase()) ?? []),
    [settings.avoidRegions, regionByName],
  );
  const exits = useMemo(
    () => (chain?.exits ?? []).flatMap((id) => model.indexById.get(id) ?? []),
    [chain, model],
  );

  // What the pickers offer before anything is typed: where my characters are, the map's exits
  // and known-space systems, and what was picked here before.
  const me = useMe();
  // A route without a start follows my character: its place is read as often as the server reads
  // it from ESI while that route is on screen.
  const wantsLive = travel && chain !== null && origin === null && destination !== null;
  const tracking = useMyTracking({ every: wantsLive ? LIVE_POLL_MS : 30_000 });
  const characters = useMemo((): CharacterPlace[] => {
    const names = new Map((me.data?.characters ?? []).map((c) => [c.id, c.name]));
    return (tracking.data?.characters ?? []).flatMap((c) => {
      const system = c.solarSystemId === null ? undefined : model.indexById.get(c.solarSystemId);
      const name = names.get(c.characterId);
      return system === undefined || name === undefined ? [] : [{ system, name, online: c.online === true }];
    });
  }, [me.data, tracking.data, model]);
  const mapSystems = useMemo(
    () => (chain?.systems ?? []).flatMap((id) => model.indexById.get(id) ?? []),
    [chain, model],
  );
  const recent = useMemo(
    () => settings.recent.flatMap((name) => find(name) ?? []),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- find reads indexByName
    [settings.recent, indexByName],
  );
  const marks = useSystemMarks();
  const favourites = useMemo(
    () => marks.favourites.flatMap((id) => model.indexById.get(id) ?? []),
    [marks.favourites, model],
  );
  const favouriteSet = useMemo(() => new Set(favourites), [favourites]);
  const suggestions = useMemo(() => {
    const sources: SuggestionSources = { characters, exits, mapSystems, recent, favourites };
    return {
      origin: suggestionsFor('origin', sources, looping ? null : destination),
      destination: suggestionsFor('destination', sources, looping ? null : origin),
    };
  }, [characters, exits, mapSystems, recent, favourites, origin, destination, looping]);
  // Skills set by hand win over ESI's until ESI is asked again or the pilot changes (a training
  // level can be planned ahead); ESI's fatigue wins until edited, and counts down while open.
  const fill = useJumpPilot(settings.pilot);
  const fatigueClock = useFatigueClock(
    fill.fatigueExpiresAt !== undefined && fill.fatigueExpiresAt !== null,
    fill.answeredAt,
  );
  const skills = settings.skillsByHand ? settings.skills : (fill.skills ?? settings.skills);
  const fatigueNow =
    fill.fatigueExpiresAt === undefined
      ? settings.fatigueNow
      : fatigueMinutesLeft(fill.fatigueExpiresAt, fatigueClock);
  const shown = useMemo(() => ({ ...settings, skills, fatigueNow }), [settings, skills, fatigueNow]);

  // Ansiblex bridges come from the maps I can see, only when the pilot turned them on.
  const bridgesOn = !travel && ship.ansiblex && settings.ansiblex;
  const ansiblex = useMapBridges(bridgesOn);
  // Systems with the Upwell structures the pilot lands at: public ones and the map's own notes.
  const dockSystems = useDockSystems(travel ? [] : settings.filter, chain?.id ?? null);
  // The systems that pass the filter (an NPC station, or a structure of a kind picked); null
  // without one. The map shows only these, and jumps land only there.
  const filtering = !travel && settings.filter.length > 0;
  const passes = useMemo(() => {
    if (!filtering) return null;
    const out = new Uint8Array(model.size);
    for (const id of dockSystems.bySystem.keys()) {
      const i = model.indexById.get(id);
      if (i !== undefined) out[i] = 1;
    }
    if (settings.filter.includes('station'))
      for (let i = 0; i < model.size; i++) if (hasStation(model, i)) out[i] = 1;
    return out;
  }, [filtering, settings.filter, dockSystems.bySystem, model]);
  const landOnly = useMemo(() => {
    if (!passes) return null;
    const ids: number[] = [];
    for (let i = 0; i < model.size; i++) if (passes[i] === 1) ids.push(model.ids[i]!);
    return ids.sort((a, b) => a - b);
  }, [passes, model]);

  const requestFor = (
    from: number | null,
    to: number | null,
    stopsOn: readonly number[],
  ): JumpPlanRequest | null =>
    from !== null && to !== null && (from !== to || stopsOn.length > 0)
      ? {
          shipTypeId: ship.typeId,
          origin: model.ids[from]!,
          destination: model.ids[to]!,
          via: stopsOn.map((i) => model.ids[i]!),
          skills,
          avoidSystems: [...avoidSystems].map((i) => model.ids[i]!),
          avoidRegions: avoidRegions.map((r) => model.regionIds[r]!),
          // Without a filter, NPC stations are preferred where they cost no jump (as before).
          preferStations: !filtering,
          docks: [],
          landOnly,
          // Stargates only where a cyno cannot be lit: into high-sec, after the last jump.
          gates: [from, ...stopsOn, to].some((i) => isHighSec(model, i)) ? 'finish' : 'never',
          outlaw: settings.outlaw,
          ansiblex: bridgesOn ? ansiblex : [],
          maxFatigueMinutes: settings.maxFatigue,
          fatigueNowMinutes: fatigueNow,
          bridgeTonnes: ship.bridges ? settings.bridgeTonnes : null,
        }
      : null;
  // The travel mode asks the map's routing instead of the jump planner. A plan waits for the
  // structures the pilot lands at, so it is not planned twice.
  const request = travel || !dockSystems.ready ? null : requestFor(origin, destination, via);
  const plan = useQuery({
    queryKey: planKey(request),
    queryFn: ({ signal }) => fetchPlan(request!, signal),
    enabled: request !== null,
    staleTime: PLAN_STALE,
    placeholderData: keepPreviousData,
    retry: false,
  });
  const answer = request !== null ? (plan.data ?? null) : null;

  // Travel mode: the route between each two points of the trip, with the viewer's route options
  // (as the map's Routes, Routes By and the rally card ask, so they share one cache).
  const mapId = chain?.id ?? null;
  const routing = useRoutePreferences((travel || marks.routes.length > 0) && mapId !== null);
  // The pinned ways start at the start, else where my characters are (one online first).
  const pinFrom = useMemo((): { at: number; name: string } | null => {
    if (origin !== null) return { at: origin, name: model.names[origin]! };
    const c = characters.find((p) => p.online) ?? characters[0];
    return c ? { at: c.system, name: `${model.names[c.system]!} (${c.name})` } : null;
  }, [origin, characters, model]);
  // EVE-Scout's Thera and Turnur holes: drawn on the map, listed on the cards where they come out.
  const scout = useEveScout();
  const holes = useMemo(
    () =>
      settings.holes
        ? { turnur: model.indexById.get(TURNUR) ?? null, marks: holeMarks(scout.data, model) }
        : null,
    [settings.holes, scout.data, model],
  );
  // Gate camps and battles going on: marked on the map, on the route's systems and their cards.
  const threats = useThreats();
  const threatMarks = useMemo(
    () =>
      new Map<number, ThreatKind>(
        [...threats].flatMap(([id, list]) => {
          const at = model.indexById.get(id);
          return at === undefined ? [] : [[at, list[0]!.kind]];
        }),
      ),
    [threats, model],
  );
  // A route without a start is flown live: it starts where my character is (wormhole space too)
  // and follows it, the one the map follows (or my main there) first.
  const mapTracking = useMapTrackingSettings(mapId ?? '', { enabled: wantsLive && mapId !== null });
  // Flown from the place read now, not the one the page came with (it may be a jump behind).
  const freshPlace = tracking.isFetchedAfterMount;
  const pilot = useMemo(
    () =>
      wantsLive && freshPlace
        ? livePilot(
            tracking.data?.characters ?? [],
            mapTracking.settings.followCharacterId ?? mapTracking.settings.mainCharacterId,
          )
        : null,
    [wantsLive, freshPlace, tracking.data, mapTracking.settings],
  );
  const here = pilot?.solarSystemId ?? null;
  const liveOn = here !== null;
  // A stop the pilot reached is behind them: it leaves the trip (and the ones before it).
  const [passedAt, setPassedAt] = useState<number | null>(null);
  if (here !== passedAt) {
    setPassedAt(here);
    const k = here === null ? -1 : stops.findIndex((s) => s !== null && model.ids[s] === here);
    if (k >= 0) setStops(stops.slice(k + 1));
  }
  // The points of the trip as EVE ids: the start (or where the pilot is), the stops, the end.
  const tripIds = useMemo((): number[] => {
    if (!travel || destination === null) return [];
    const rest = [...via, destination].map((i) => model.ids[i]!);
    if (here !== null) return [here, ...rest];
    return origin !== null && (origin !== destination || via.length > 0) ? [model.ids[origin]!, ...rest] : [];
  }, [travel, origin, destination, via, here, model]);
  // The fleet's biggest ship keeps the route out of the holes it cannot take.
  const tripPreferences = useMemo(() => {
    const extra = FLEET_SKIP[settings.fleet];
    if (extra.length === 0) return routing.preferences;
    return { ...routing.preferences, skip: [...new Set([...routing.preferences.skip, ...extra])] };
  }, [routing.preferences, settings.fleet]);
  const answers = useQueries({
    queries: tripIds.slice(1).map((to, k) => {
      const from = tripIds[k]!;
      return {
        ...routeQuery(mapId ?? '', from, to, tripPreferences),
        enabled: mapId !== null && routing.loaded && from !== to,
        retry: false,
      };
    }),
    combine: tripAnswers,
  });
  const trip = useMemo(
    () =>
      tripIds.length > 0 && mapId !== null
        ? travelPlan(answers.map((a, k) => ({ ...a, same: tripIds[k] === tripIds[k + 1] })))
        : null,
    [answers, tripIds, mapId],
  );
  const live = useLiveRoute({
    on: liveOn,
    mapId,
    here,
    routeOf: `${destination}|${via.join(',')}|${settings.fleet}`,
    legs: liveOn ? (trip?.legs ?? null) : null,
    model,
    scout: scout.data,
  });
  // The trip as the star map draws it (known space), and which drawn leg each leg of the trip is;
  // flown live, only what is left.
  const drawnLegs: readonly TravelLeg[] | null = liveOn ? live.ahead : (trip?.legs ?? null);
  const tripDrawn = useMemo(() => (drawnLegs ? mapLegs(drawnLegs, model) : null), [drawnLegs, model]);
  // What the isotopes cost at the pilot's hub: read when a route is shown, kept for a while.
  const fuelPrices = useQuery({
    queryKey: ['jumps', 'fuel-prices', settings.fuelHub],
    queryFn: ({ signal }) =>
      api<JumpFuelPricesDto>(`${routes.jumps.fuelPrices.path}?hub=${settings.fuelHub}`, { signal }),
    enabled: answer?.route != null,
    staleTime: 5 * 60_000,
    retry: false,
  });
  // The recommended route, or the alternative the pilot picked for this answer (a new answer
  // starts on the recommended one again, as a maps app does).
  const [choice, setChoice] = useState<{ of: JumpPlanDto | null; index: number }>({ of: null, index: 0 });
  const routeOptions = useMemo(
    () => (answer?.route ? [answer.route, ...(answer.alternatives ?? [])] : []),
    [answer],
  );
  const routeKeys = useMemo(() => routeOptions.map((r) => jumpRouteKey(r)), [routeOptions]);
  // The alternative picked on a kept route counts until the pilot picks another.
  const wantedIndex = wantedRoute === null ? -1 : routeKeys.indexOf(wantedRoute);
  const chosen =
    choice.of === answer && choice.index < routeOptions.length
      ? choice.index
      : wantedIndex > 0
        ? wantedIndex
        : 0;
  const result: JumpPlanDto | null = useMemo(
    () => (answer && routeOptions.length > 0 ? { ...answer, route: routeOptions[chosen]! } : answer),
    [answer, routeOptions, chosen],
  );
  const chooseRoute = (index: number) => {
    setChoice({ of: answer, index });
    setWantedRoute(null);
    setActiveLeg(null);
  };
  // The plan shown is kept with the route in this browser, to draw it again on a reload.
  useEffect(() => {
    if (request && plan.isSuccess && !plan.isPlaceholderData)
      rememberPlan(request, plan.data, plan.dataUpdatedAt);
    // Keyed by the answer: the request it answered comes with it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan.data, plan.isPlaceholderData]);

  // The route kept for me: saved a moment after each change, opened again from another tab or
  // device's copy when nothing changed here.
  // Until a plan answers, the alternative kept is kept as it was.
  const chosenKey = answer ? (chosen > 0 ? (routeKeys[chosen] ?? null) : null) : wantedRoute;
  const keptRoute = useMemo(
    () => routeOf({ origin, destination, stops: via }, settings, chosenKey, model),
    [origin, destination, via, settings, chosenKey, model],
  );
  const openRoute = useCallback(
    (route: JumpPlannerRouteDto | null) => {
      setActiveLeg(null);
      if (!route) {
        dispatch({ type: 'clear' });
        setStops([]);
        setWantedRoute(null);
        return;
      }
      const opened = restoreRoute(route, model);
      dispatch({ type: 'set', origin: opened.origin, destination: opened.destination });
      setStops([...opened.stops]);
      setSettings((s) => ({ ...s, ...opened.settings }));
      setWantedRoute(opened.route);
    },
    [model],
  );
  useRouteSync(keptRoute, openRoute, { initial: opening.local, fromAddress: opening.fromAddress });

  // "Clear route" (and Escape): every point goes, and the kept route with them; Undo brings back.
  const toast = useToast();
  const clearRoute = () => {
    if (origin === null && destination === null && stops.length === 0) return;
    const before = { origin, destination, stops, route: chosenKey };
    dispatch({ type: 'clear' });
    setStops([]);
    setWantedRoute(null);
    setActiveLeg(null);
    toast({
      title: 'Route cleared',
      action: {
        label: 'Undo',
        onClick: () => {
          dispatch({ type: 'set', origin: before.origin, destination: before.destination });
          setStops(before.stops);
          setWantedRoute(before.route);
        },
      },
    });
  };
  const clearRef = useRef(clearRoute);
  useEffect(() => {
    clearRef.current = clearRoute;
  });
  // Who holds the systems the route reaches; those neither mine nor blue are marked on their cards.
  const reached = useMemo(
    () => [...new Set((result?.route?.legs ?? []).map((l) => l.to.id))].sort((a, b) => a - b),
    [result],
  );
  const standings = useStandings();
  const routeIntel = useQuery({
    queryKey: ['intel', 'systems', reached.join(',')],
    queryFn: ({ signal }) =>
      api<MapIntelDto>(`${routes.intel.systems.path}?ids=${reached.join(',')}`, { signal }),
    enabled: reached.length > 0,
    staleTime: 10 * 60_000,
    retry: false,
  });
  const heldBy = useMemo(() => {
    const foreign = new Map<number, ForeignSpace>();
    for (const intel of routeIntel.data?.systems ?? []) {
      const sov = intel.sovereignty;
      if (sov?.kind !== 'alliance') continue;
      const standing = holderStanding(intel, standings);
      if (standing !== null && standing > 0) continue;
      foreign.set(intel.solarSystemId, {
        holder: sov.holder.ticker ?? sov.holder.name ?? 'Unknown alliance',
        tone: standingTone(standing),
      });
    }
    return foreign;
  }, [routeIntel.data, standings]);
  // Where one can dock in the systems the route reaches.
  const docks = useKnownStructures(reached);
  const toLegs = useCallback(
    (route: JumpRouteDto): RouteLeg[] =>
      route.legs.map((leg) => ({
        from: model.indexById.get(leg.from.id)!,
        to: model.indexById.get(leg.to.id)!,
        kind: leg.kind,
      })),
    [model],
  );
  const legs: RouteLeg[] | null = useMemo(
    () => (travel ? (tripDrawn?.legs ?? null) : result?.route ? toLegs(result.route) : null),
    [travel, tripDrawn, result, toLegs],
  );
  // The leg under the pointer in the panel, as the map draws it.
  const drawnLeg = (n: number | null) => (n === null ? null : travel ? (tripDrawn?.index[n] ?? null) : n);
  // The other routes, drawn faintly; a click on one picks it (by its place among the options).
  const others = useMemo(
    () => routeOptions.map((_, n) => n).filter((n) => n !== chosen),
    [routeOptions, chosen],
  );
  const otherLegs = useMemo(
    () => others.map((n) => toLegs(routeOptions[n]!)),
    [others, routeOptions, toLegs],
  );

  const rangeLy = ship.rangeLy * (1 + meta.rangeBonusPerLevel * skills.jdc);
  const focusLeg = activeLeg !== null && legs?.[activeLeg]?.kind === 'jump' ? legs[activeLeg]! : null;
  // A new route forgets the system whose range was asked for.
  const rangeAt = rangeOn && rangeOn.legs === legs ? rangeOn.at : null;
  const setRangeAt = (at: number | null) => setRangeOn(at === null ? null : { legs, at });
  // The range around a clicked system (on the map, or a route system in the panel), else around
  // the start until there is a route, then around the leg under the pointer.
  const rangeFrom = travel
    ? null
    : (pinned?.system ?? rangeAt ?? (focusLeg ? focusLeg.from : legs ? null : origin));
  const reachable = useMemo(() => {
    if (rangeFrom === null) return null;
    const out = new Uint8Array(model.size);
    for (let i = 0; i < model.size; i++)
      if (i !== rangeFrom && noCynoReason(model, i) === null && distanceLy(model, rangeFrom, i) <= rangeLy)
        out[i] = 1;
    return out;
  }, [model, rangeFrom, rangeLy]);

  // The systems that pass the filter, within the range when it is shown: the map shows them as it
  // shows the range.
  const highlight = useMemo(() => {
    if (!passes) return null;
    if (!reachable) return passes;
    const out = new Uint8Array(model.size);
    for (let i = 0; i < model.size; i++) out[i] = passes[i]! & reachable[i]!;
    return out;
  }, [passes, reachable, model]);
  const shownCount = useMemo(() => (highlight ? highlight.reduce((n, v) => n + v, 0) : null), [highlight]);
  // The systems in range nobody looked up yet are looked up, nearest first, while a structure kind
  // is picked: the filter learns of the structures my characters may use there.
  const inRange = useMemo(() => {
    if (!reachable || rangeFrom === null || !settings.filter.some((k) => k !== 'station')) return [];
    const ids: Array<[number, number]> = [];
    for (let i = 0; i < model.size; i++)
      if (reachable[i] === 1) ids.push([distanceLy(model, rangeFrom, i), model.ids[i]!]);
    return ids.sort((a, b) => a[0] - b[0]).map(([, id]) => id);
  }, [reachable, rangeFrom, settings.filter, model]);
  const lookingUp = useRangeLookups(inRange, !travel && inRange.length > 0);

  // Flown live, the start drawn is where the pilot is (when it is on the star map).
  const shownOrigin = here !== null ? (model.indexById.get(here) ?? null) : origin;
  const overlay: Overlay = useMemo(
    () => ({
      origin: shownOrigin,
      destination,
      hover: pinned?.system ?? hover?.system ?? null,
      rangeFrom,
      rangeLy: travel ? null : rangeLy,
      reachable,
      route: legs,
      alternatives: otherLegs,
      activeLeg: drawnLeg(activeLeg),
      avoided: travel ? new Set<number>() : avoidSystems,
      exits: new Set(exits),
      favourites: favouriteSet,
      highlight,
      holes,
      threats: threatMarks,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- drawnLeg reads travel and tripDrawn
    [
      shownOrigin,
      destination,
      pinned,
      hover,
      rangeFrom,
      rangeLy,
      reachable,
      legs,
      otherLegs,
      activeLeg,
      avoidSystems,
      exits,
      favouriteSet,
      highlight,
      holes,
      threatMarks,
      travel,
      tripDrawn,
    ],
  );

  // Bring what matters into view: the whole route once it arrives, else the start and its range.
  // Keyed by the route's systems in any order, so the reverse route (a reorder) leaves the view be.
  const routeKey = legs?.length
    ? routeSystems(legs)
        .sort((a, b) => a - b)
        .join(',')
    : null;
  useEffect(() => {
    if (!legs || legs.length === 0 || liveOn) return;
    mapRef.current?.fit(routeSystems(legs));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by the route's systems
  }, [routeKey]);
  // Flown live, the map stays on the pilot: their system, or in wormhole space the next system of
  // known space ahead (else the last one behind).
  const liveCentre = useMemo(() => {
    if (!liveOn) return null;
    const known = (id: number) => model.indexById.get(id) ?? null;
    const at = here === null ? null : known(here);
    if (at !== null) return at;
    for (const leg of live.ahead ?? []) {
      const i = known(leg.to.id);
      if (i !== null) return i;
    }
    for (const leg of [...live.flown].reverse()) {
      const i = known(leg.from.id);
      if (i !== null) return i;
    }
    return null;
  }, [liveOn, here, live.ahead, live.flown, model]);
  useEffect(() => {
    if (liveCentre !== null) mapRef.current?.centre(liveCentre);
  }, [liveCentre]);
  const lastEnds = useRef(ends);
  useEffect(() => {
    const before = lastEnds.current;
    lastEnds.current = ends;
    // A destination that became the start (a reorder) is where the view already is.
    if (ends.origin === null || ends.destination !== null || ends.origin === before.destination) return;
    mapRef.current?.centre(ends.origin);
  }, [ends]);

  const { edited } = fill;
  const update = useCallback(
    (change: Partial<PlannerSettings>) => {
      if (change.fatigueNow !== undefined) edited('fatigue');
      setSettings((s) => ({ ...s, ...change }));
    },
    [edited],
  );
  const toggleAvoid = (i: number) => {
    const name = model.names[i]!;
    update({
      avoidSystems: avoidSystems.has(i)
        ? settings.avoidSystems.filter((n) => n.toLowerCase() !== name.toLowerCase())
        : [...settings.avoidSystems, name],
    });
  };

  // Keyboard: `/` searches (the first empty of start and destination), Esc clears.
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = target?.closest('input, textarea, select, [contenteditable="true"]');
      if (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        setPanelOpen(true);
        requestAnimationFrame(() => {
          const which = origin === null ? 'origin' : 'destination';
          panelRef.current?.querySelector<HTMLInputElement>(`[data-picker="${which}"] input`)?.focus();
        });
      } else if (e.key === 'Escape') {
        if (typing) {
          (typing as HTMLElement).blur();
          return;
        }
        if (document.querySelector('[role="menu"], [role="listbox"]')) return;
        if (pinned) setPinned(null);
        else if (rangeAt !== null) setRangeOn(null);
        else clearRef.current();
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [origin, pinned, rangeAt]);

  // Room the controls take: the docked panel on the left, or the sheet's peek on phones.
  // A jump freighter's route gets its freight quote as a folded card at the map's top right.
  const freight = !travel && !phone && ship.hull === 'jump_freighter' && result?.route != null;
  // A clicked system opens as a panel at the right (on phones a card by the pointer, as hovering).
  const docked = !phone && pinned !== null;
  // A route flown live: a panel at the right too (a clicked system takes its place while open); on
  // phones the map's sheet, until it is dragged away for the planner's controls.
  const liveShown = liveOn && destination !== null && live.here !== null;
  const [liveSheet, setLiveSheet] = useState({ open: true, full: false });
  const liveDocked = liveShown && !phone && !docked;
  const liveSheetOpen = liveShown && phone && liveSheet.open && !panelOpen;
  const insets = phone
    ? { left: 0, bottom: liveSheetOpen ? 320 : 140 }
    : { left: 392, right: docked || liveDocked ? 392 : 0, bottom: 0 };
  const liveStatus = !trip
    ? 'pending'
    : trip.segments.some((x) => x.status === 'error')
      ? 'error'
      : trip.segments.some((x) => x.status === 'none')
        ? 'none'
        : live.ahead === null
          ? 'pending'
          : 'ok';
  const shareLive = async () => {
    const query = new URLSearchParams({ to: model.names[destination!]!, mode: 'travel' });
    if (via.length > 0) query.set('via', via.map((i) => model.names[i]!).join(','));
    const fleet = fleetParam(settings.fleet);
    if (fleet) query.set('fleet', fleet);
    return `${window.location.origin}/jump?${query.toString().replace(/%2C/g, ',')}`;
  };
  // One popup at a time: no preview by the pointer while a system's menu is open.
  const preview = menu ? null : hover;
  const card = phone ? (pinned ?? preview) : preview && preview.system !== pinned?.system ? preview : null;
  const cardProps = (system: number) => ({
    model,
    system,
    origin,
    rangeLy,
    avoided: avoidSystems.has(system),
    chainName: exits.includes(system) ? (chain?.map ?? null) : null,
    travel,
    holes: holesFor(scout.data, model.ids[system]!),
    threats: threats.get(model.ids[system]!) ?? [],
    onClose: () => setPinned(null),
    onOrigin: () => {
      setOrigin(system);
      setPinned(null);
    },
    onDestination: () => {
      pickDestination(system);
      setPinned(null);
    },
    onAvoid: () => {
      toggleAvoid(system);
      setPinned(null);
    },
  });

  // The systems I pinned a way to: under the search, or at the top of the map on phones.
  const pinnedRoutes = (
    <PinnedRoutes
      model={model}
      mapId={mapId}
      from={pinFrom?.at ?? null}
      fromName={pinFrom?.name ?? null}
      targets={marks.routes}
      preferences={routing.preferences}
      ready={routing.loaded}
      onOpen={(target) => {
        // The way planned as a trip: any ship, over gates, the chain and the holes.
        update({ mode: 'travel' });
        dispatch({ type: 'set', origin: pinFrom!.at, destination: target });
        setStops([]);
        setActiveLeg(null);
        setPinned(null);
        // On phones the answer is the map: the sheet folds.
        if (phone) setPanelOpen(false);
      }}
      onUnpin={(id) => marks.togglePinnedRoute(id)}
    />
  );

  return (
    <div className={styles.page} data-immersive>
      <StarMap
        ref={mapRef}
        model={model}
        overlay={overlay}
        insets={insets}
        onHover={(system, at) => setHover(system === null || at === null ? null : { system, at })}
        onPick={(system, at) => setPinned(system === null ? null : { system, at })}
        onMenu={(system, at) => {
          setHover(null);
          setMenu({ system, at });
        }}
        onPickAlternative={(k) => {
          const n = others[k];
          if (n !== undefined) chooseRoute(n);
        }}
      />
      {!phone && (
        <div
          className={styles.mapTop}
          style={{ left: `calc(${insets.left}px + (100% - ${insets.left + (insets.right ?? 0)}px) / 2)` }}
        >
          <MapSearch
            model={model}
            favourites={favourites}
            onPick={(system) => {
              setPinned({ system, at: { x: window.innerWidth / 2, y: window.innerHeight / 2 } });
              // Once the system's panel takes the right, so the system lands in the middle of the rest.
              requestAnimationFrame(() => mapRef.current?.centre(system));
            }}
          />
          <HolesToggle
            on={settings.holes}
            count={scout.data?.connections.length ?? null}
            onChange={(holes) => update({ holes })}
          />
          {!travel && (
            <MapFilter
              filter={settings.filter}
              onChange={(filter) => update({ filter })}
              docks={dockSystems}
              shown={shownCount}
              lookingUp={lookingUp}
            />
          )}
          {pinnedRoutes}
        </div>
      )}
      {phone && marks.routes.length > 0 && <div className={styles.mapTopPhone}>{pinnedRoutes}</div>}
      {menu && (
        <SystemMenu
          key={menu.system}
          system={{ solarSystemId: model.ids[menu.system]!, name: model.names[menu.system]! }}
          x={menu.at.x}
          y={menu.at.y}
          onClose={closeMenu}
        />
      )}
      {card && <SystemCard {...cardProps(card.system)} at={card.at} pinned={phone && pinned !== null} />}
      {docked && <SystemCard {...cardProps(pinned.system)} at={pinned.at} pinned docked />}
      {!liveSheetOpen && (
        <JumpPanel
          ref={panelRef}
          meta={meta}
          model={model}
          ship={ship}
          settings={shown}
          update={update}
          pilot={fill}
          origin={origin}
          destination={destination}
          setOrigin={setOrigin}
          setDestination={(i) => {
            pickDestination(i);
            // On phones the answer is the map: fold the sheet once a destination is picked for a
            // start, or for my character to fly it live (a reorder keeps it open: the pilot is still
            // at the controls).
            const followed =
              origin === null && travel && livePilot(tracking.data?.characters ?? [], null) !== null;
            if (phone && i !== null && ((origin !== null && origin !== i) || followed)) {
              setPanelOpen(false);
              if (followed) setLiveSheet((v) => ({ ...v, open: true }));
            }
          }}
          stops={stops}
          setStop={(n, system) => {
            setStops((s) => s.map((x, k) => (k === n ? system : x)));
            remember(system);
          }}
          addStop={addStop}
          movePoint={(from, to) => {
            const points = [origin, ...stops, destination];
            const [moved] = points.splice(from, 1);
            points.splice(to, 0, moved ?? null);
            setTrip({
              origin: points[0] ?? null,
              stops: points.slice(1, -1),
              destination: points[points.length - 1] ?? null,
            });
            setActiveLeg(null);
          }}
          removeStop={removeStop}
          onClearRoute={clearRoute}
          fuelPrices={fuelPrices.data ?? null}
          onShare={async (freight) => {
            if (!request) throw new Error('No route to share');
            const { token } = await api<JumpShareCreatedDto>(routes.jumps.share.path, {
              method: 'POST',
              json: {
                plan: request,
                fuelHub: settings.fuelHub,
                // The route on screen (an alternative if one was picked), as a pilot or a client.
                route: result?.route ? jumpRouteKey(result.route) : null,
                freight: freight ?? null,
              } satisfies JumpShareRequest,
            });
            return `${window.location.origin}/j/${token}`;
          }}
          suggestions={suggestions}
          avoidSystems={avoidSystems}
          avoidRegions={avoidRegions}
          heldBy={heldBy}
          threats={threats}
          docksIn={docks.bySystem}
          dockSystems={dockSystems}
          rangeLy={rangeLy}
          plan={result}
          routeOptions={routeOptions}
          chosenRoute={chosen}
          onChooseRoute={chooseRoute}
          planning={plan.isFetching}
          planError={plan.error}
          activeLeg={activeLeg}
          setActiveLeg={setActiveLeg}
          trip={trip}
          tripMap={chain?.map ?? null}
          live={
            pilot && liveOn
              ? {
                  name: me.data?.characters.find((c) => c.id === pilot.characterId)?.name ?? 'Your character',
                  shipTypeId: pilot.shipTypeId,
                  shipName: pilot.shipName,
                  place: live.here ? live.place(live.here.id, live.here.name) : '',
                }
              : null
          }
          onShowLive={() => {
            setPanelOpen(false);
            setLiveSheet((v) => ({ ...v, open: true }));
          }}
          onShowLeg={(n) => {
            const drawn = drawnLeg(n);
            const leg = drawn === null ? undefined : legs?.[drawn];
            if (!leg) return;
            // Clicked again: back to the range of the leg under the pointer.
            if (!travel && rangeAt === leg.to) {
              setRangeAt(null);
              return;
            }
            if (!travel) setRangeAt(leg.to);
            setPinned(null);
            mapRef.current?.fit([leg.from, leg.to]);
          }}
          rangeAt={travel || pinned || rangeAt === null ? null : (model.ids[rangeAt] ?? null)}
          open={panelOpen}
          setOpen={setPanelOpen}
          phone={phone}
        />
      )}
      {liveShown && (liveDocked || phone) && (
        <LiveRoute
          pilot={{
            name: me.data?.characters.find((c) => c.id === pilot!.characterId)?.name ?? 'Your character',
            shipTypeId: pilot!.shipTypeId,
            shipName: pilot!.shipName,
            online: pilot!.online,
          }}
          here={live.here!}
          flown={live.flown}
          ahead={live.ahead ?? []}
          destination={{ id: model.ids[destination]!, name: model.names[destination]! }}
          status={liveStatus}
          place={live.place}
          hop={live.hop}
          warning={live.warning}
          threats={threats}
          onShare={shareLive}
          phone={phone}
          open={liveSheetOpen}
          onOpenChange={(open) => setLiveSheet((v) => ({ ...v, open }))}
          full={liveSheet.full}
          onFull={(full) => setLiveSheet((v) => ({ ...v, full }))}
          onEdit={() => {
            setLiveSheet((v) => ({ ...v, open: false }));
            setPanelOpen(true);
          }}
        />
      )}
      {freight && !docked && (
        <FreightPanel plan={result} settings={shown} update={update} fuelPrices={fuelPrices.data ?? null} />
      )}
      {!phone && (
        <div className={styles.choicesDock} style={{ left: insets.left, right: insets.right || 56 }}>
          {travel && !liveShown && <TravelTotalsBubble trip={trip} />}
          <RouteChoices
            floating
            routeOptions={routeOptions}
            chosenRoute={chosen}
            onChooseRoute={chooseRoute}
            plan={result}
            fuelPrices={fuelPrices.data ?? null}
          />
        </div>
      )}
    </div>
  );
}
