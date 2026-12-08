'use client';

import { useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { JumpPlannerRouteDto, routes, type JumpPlanDto, type JumpPlannerSavedDto } from '@darkbeacon/shared';
import { api } from '../lib/api';
import type { StarModel } from './model';
import { DEFAULT_SETTINGS, type PlannerSettings } from './settings';

/*
 * The route I am planning or flying, kept for my account on the server (a reload, another tab or
 * another device opens it again) and in this browser, so a reload draws it before any request
 * answers. The server's copy wins on load unless this browser has changes it never saved.
 */

/** This browser's copy (not mirrored into my preferences: the server keeps its own). */
export const ROUTE_KEY = 'dbk.jump-route.v1';

/** Saved on the server this long after the last change. */
export const SAVE_AFTER_MS = 800;

export const savedRouteKey = ['jumps', 'saved-route'] as const;

/** The planner settings that belong to a route (the rest stay this browser's). */
const ROUTE_SETTINGS = [
  'mode',
  'ship',
  'pilot',
  'skills',
  'skillsByHand',
  'avoidSystems',
  'avoidRegions',
  'filter',
  'ansiblex',
  'outlaw',
  'maxFatigue',
  'bridgeTonnes',
] as const satisfies ReadonlyArray<keyof PlannerSettings & keyof JumpPlannerRouteDto>;

export interface LocalRoute {
  route: JumpPlannerRouteDto | null;
  /** Changed here and not saved on the server yet. */
  dirty: boolean;
  /** The plan last shown for the route and the request it answered, to draw it again at once. */
  plan: { request: string; answer: JumpPlanDto; at: number } | null;
}

export function readLocalRoute(): LocalRoute | null {
  try {
    const raw = window.localStorage.getItem(ROUTE_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<LocalRoute>;
    const route = value.route == null ? null : JumpPlannerRouteDto.safeParse(value.route);
    if (route && !route.success) return null;
    const plan = value.plan;
    return {
      route: route ? route.data : null,
      dirty: value.dirty === true,
      plan:
        plan && typeof plan.request === 'string' && typeof plan.at === 'number' && plan.answer ? plan : null,
    };
  } catch {
    return null;
  }
}

export function writeLocalRoute(value: LocalRoute): void {
  try {
    window.localStorage.setItem(ROUTE_KEY, JSON.stringify(value));
  } catch {
    // Private windows and blocked storage: the server's copy still follows me.
  }
}

/** Keeps the plan shown for the route this browser holds, so a reload draws it without asking. */
export function rememberPlan(request: unknown, answer: JumpPlanDto, at: number): void {
  const local = readLocalRoute();
  if (!local?.route) return;
  writeLocalRoute({ ...local, plan: { request: JSON.stringify(request), answer, at } });
}

/** The points of a trip as the planner holds them: indexes into the star model. */
export interface RoutePoints {
  origin: number | null;
  destination: number | null;
  stops: readonly number[];
}

/** What is kept of the planner now; null when it has no point at all (nothing to keep). */
export function routeOf(
  points: RoutePoints,
  settings: PlannerSettings,
  route: string | null,
  model: StarModel,
): JumpPlannerRouteDto | null {
  if (points.origin === null && points.destination === null && points.stops.length === 0) return null;
  const id = (i: number | null) => (i === null ? null : model.ids[i]!);
  return {
    mode: settings.mode,
    origin: id(points.origin),
    destination: id(points.destination),
    stops: points.stops.map((i) => model.ids[i]!),
    ship: settings.ship,
    pilot: settings.pilot,
    skills: settings.skills,
    skillsByHand: settings.skillsByHand,
    avoidSystems: settings.avoidSystems,
    avoidRegions: settings.avoidRegions,
    filter: settings.filter,
    ansiblex: settings.ansiblex,
    outlaw: settings.outlaw,
    maxFatigue: settings.maxFatigue,
    bridgeTonnes: settings.bridgeTonnes,
    route: route,
  };
}

/**
 * A kept route as the planner opens it. A system the map data no longer has (renamed, gone) is
 * left out: the planner plans again from what is left.
 */
export function restoreRoute(
  route: JumpPlannerRouteDto,
  model: StarModel,
): RoutePoints & { settings: Partial<PlannerSettings>; route: string | null } {
  const index = (id: number | null) => (id === null ? null : (model.indexById.get(id) ?? null));
  const settings: Partial<PlannerSettings> = {};
  for (const key of ROUTE_SETTINGS) (settings as Record<string, unknown>)[key] = route[key];
  settings.skills = { ...DEFAULT_SETTINGS.skills, ...route.skills };
  return {
    origin: index(route.origin),
    destination: index(route.destination),
    stops: route.stops.flatMap((id) => index(id) ?? []),
    settings,
    route: route.route,
  };
}

const text = (route: JumpPlannerRouteDto | null) => JSON.stringify(route);

function send(route: JumpPlannerRouteDto | null, keepalive = false): Promise<JumpPlannerSavedDto | null> {
  return route
    ? api<JumpPlannerSavedDto>(routes.jumps.saveRoute.path, { method: 'PUT', json: route, keepalive })
    : api<undefined>(routes.jumps.clearRoute.path, { method: 'DELETE', keepalive }).then(() => null);
}

/**
 * Keeps `current` (what `routeOf` makes of the planner) on the server and in this browser. Once
 * the server's copy is known: when nothing was changed here since the page opened and this
 * browser has nothing unsaved, a different copy is the newer one (another tab or device) and
 * `apply` opens it; otherwise this one is saved over it. Then every change is saved a moment after
 * the last one (an empty planner removes the copy), and whatever waits is sent when the page goes.
 */
export function useRouteSync(
  current: JumpPlannerRouteDto | null,
  apply: (route: JumpPlannerRouteDto | null) => void,
  {
    initial,
    fromAddress,
  }: {
    /** This browser's copy as the page opened. */
    initial: LocalRoute | null;
    /** The page opened on a route in its address (a link): it wins over the kept one. */
    fromAddress: boolean;
  },
) {
  const now = text(current);
  const server = useQuery({
    queryKey: savedRouteKey,
    queryFn: () => api<JumpPlannerSavedDto>(routes.jumps.savedRoute.path),
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const opened = useRef(now);
  // What the server holds, as far as this page knows; undefined until it answered.
  const saved = useRef<string | undefined>(undefined);
  const decided = useRef(false);
  const settled = !server.isPending;
  const pending = useRef<{ timer: ReturnType<typeof setTimeout>; route: JumpPlannerRouteDto | null } | null>(
    null,
  );
  const applyRef = useRef(apply);
  useEffect(() => {
    applyRef.current = apply;
  });

  // The server answered: take its copy or keep ours.
  useEffect(() => {
    if (!settled || decided.current) return;
    decided.current = true;
    if (server.isSuccess) {
      const remote = server.data.route;
      saved.current = text(remote);
      const untouched = now === opened.current && !(initial?.dirty ?? false) && !fromAddress;
      if (untouched && saved.current !== now) {
        writeLocalRoute({ route: remote, dirty: false, plan: initial?.plan ?? null });
        applyRef.current(remote);
      }
    }
    // Once, when the first answer comes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settled]);

  // Every change: this browser at once, the server a moment later.
  useEffect(() => {
    const local = readLocalRoute();
    const dirty =
      saved.current === undefined
        ? now !== opened.current || (initial?.dirty ?? false)
        : now !== saved.current;
    writeLocalRoute({
      route: current,
      dirty,
      // Plans are found again by their request, so an older one does no harm.
      plan: current ? (local?.plan ?? null) : null,
    });
    if (!settled || saved.current === undefined || now === saved.current) return;
    if (pending.current) clearTimeout(pending.current.timer);
    const route = current;
    const timer = setTimeout(() => {
      pending.current = null;
      void send(route)
        .then(() => {
          saved.current = text(route);
          const after = readLocalRoute();
          if (after && text(after.route) === text(route)) writeLocalRoute({ ...after, dirty: false });
        })
        .catch(() => undefined);
    }, SAVE_AFTER_MS);
    pending.current = { timer, route };
    // `current` changes with `now`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [now, settled]);

  // Leaving (a reload, a closed tab): what waits goes now.
  useEffect(() => {
    const flush = () => {
      const waiting = pending.current;
      if (!waiting) return;
      clearTimeout(waiting.timer);
      pending.current = null;
      void send(waiting.route, true).catch(() => undefined);
    };
    const onHidden = () => document.visibilityState === 'hidden' && flush();
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onHidden);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onHidden);
      flush();
    };
  }, []);
}
