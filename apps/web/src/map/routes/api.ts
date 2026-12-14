'use client';

import { useCallback, useRef } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  buildPath,
  DEFAULT_ROUTE_PREFERENCES,
  ROUTE_WATCH_MAX_HOURS,
  routeOptionsParams,
  routes,
  type CharacterDto,
  type CreateRouteWatchInput,
  type DiscordRouteWatchesDto,
  type HubDto,
  type HubRoutesDto,
  type HubsDto,
  type MapExitsDto,
  type MapRoutingSettingsDto,
  type RouteDto,
  type RoutePreferencesDto,
  type RoutesByDto,
  type RoutesByKind,
  type RouteWatchDto,
  type RouteWatchListDto,
  type StationDto,
  type TypedEvent,
  type UpdateRoutePreferencesRequest,
  type WaypointRequest,
  type WaypointsResultDto,
} from '@darkbeacon/shared';
import { api, ApiError } from '../../lib/api';
import { useStream } from '../../lib/RealtimeProvider';
import type { ToastInput } from '../../ui';

/** Query keys of the routes panel; everything of one map starts with `['routes', mapId]`. */
export const routeKeys = {
  all: (mapId: string) => ['routes', mapId] as const,
  hubs: (mapId: string) => ['routes', mapId, 'hubs'] as const,
  hubRoutes: (mapId: string, from: number, list: 'map' | 'personal', params: string) =>
    ['routes', mapId, 'to-hubs', from, list, params] as const,
  by: (mapId: string, from: number, kind: RoutesByKind, highsec: boolean, params: string) =>
    ['routes', mapId, 'by', from, kind, highsec, params] as const,
  exits: (mapId: string) => ['routes', mapId, 'exits'] as const,
  settings: (mapId: string) => ['routes', mapId, 'settings'] as const,
  watches: (mapId: string) => ['routes', mapId, 'watches'] as const,
  /** Whether the map's Discord posts way-home watches (the discord-notify plugin). */
  watchPosting: (mapId: string) => ['discord-notify', mapId, 'route-watches'] as const,
  preferences: ['route-preferences'] as const,
  stations: (solarSystemId: number) => ['stations', solarSystemId] as const,
};

/** Map events after which routes may differ: the chain, hubs, bridges, routing settings. */
const ROUTE_EVENTS = new Set([
  'system.added',
  'system.removed',
  'system.updated',
  'connection.added',
  'connection.updated',
  'connection.removed',
  'routes.hubs_changed',
  'routes.bridges_changed',
  'routes.settings_changed',
  'routes.exits_changed',
  // Pinged systems head the map's hubs.
  'ping.created',
  'ping.removed',
]);

/** Reloads the map's routes (debounced) when its chain, hubs or bridges change. */
export function useRouteRefresh(mapId: string) {
  const client = useQueryClient();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useStream(`map:${mapId}`, (message) => {
    if (message.op !== 'event') return;
    const event = message.event as TypedEvent;
    if (!ROUTE_EVENTS.has(event.type)) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      void client.invalidateQueries({ queryKey: routeKeys.all(mapId) });
    }, 400);
  });
}

/**
 * The chain's exits with each one's hubs (the viewer's own ones too) routed from that system as
 * the game's autopilot flies: the shortest way over stargates only, never through the chain, an
 * EVE-Scout hole or a bridge, whatever the viewer's route options (as `gatesOnly` routes). Reloaded
 * (debounced) after the same map events as the routes.
 */
export function useViewerExits(mapId: string, enabled = true) {
  const client = useQueryClient();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useStream(enabled ? `map:${mapId}` : null, (message) => {
    if (message.op !== 'event') return;
    if (!ROUTE_EVENTS.has((message.event as TypedEvent).type)) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      void client.invalidateQueries({ queryKey: routeKeys.exits(mapId) });
    }, 400);
  });
  return useQuery({
    queryKey: routeKeys.exits(mapId),
    queryFn: () => api<MapExitsDto>(buildPath(routes.routing.exits.path, { mapId })),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
    enabled,
    retry: false,
  });
}

/** The viewer's route options, saved on the server; changes apply at once. */
export function useRoutePreferences(enabled = true) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: routeKeys.preferences,
    queryFn: () => api<RoutePreferencesDto>(routes.routing.preferences.path),
    staleTime: Infinity,
    enabled,
  });
  const preferences = query.data ?? DEFAULT_ROUTE_PREFERENCES;
  const save = useMutation({
    mutationFn: (patch: UpdateRoutePreferencesRequest) =>
      api<RoutePreferencesDto>(routes.routing.updatePreferences.path, { method: 'PUT', json: patch }),
    onMutate: (patch) => {
      const previous = client.getQueryData<RoutePreferencesDto>(routeKeys.preferences);
      client.setQueryData(routeKeys.preferences, { ...(previous ?? DEFAULT_ROUTE_PREFERENCES), ...patch });
      return previous;
    },
    onError: (_e, _patch, previous) => client.setQueryData(routeKeys.preferences, previous),
    onSuccess: (saved) => client.setQueryData(routeKeys.preferences, saved),
  });
  return { preferences, loaded: !query.isPending, update: save.mutate };
}

/** The map's and the viewer's own hubs (trade hubs too). */
export function useHubs(mapId: string) {
  return useQuery({
    queryKey: routeKeys.hubs(mapId),
    queryFn: () => api<HubsDto>(buildPath(routes.routing.hubs.path, { mapId })),
    staleTime: 60_000,
  });
}

export function useHubRoutes(
  mapId: string,
  from: number,
  list: 'map' | 'personal',
  preferences: RoutePreferencesDto,
  enabled = true,
) {
  const params = new URLSearchParams({
    from: String(from),
    hubs: list,
    ...routeParams(preferences),
  }).toString();
  return useQuery({
    queryKey: routeKeys.hubRoutes(mapId, from, list, params),
    queryFn: () => api<HubRoutesDto>(`${buildPath(routes.routing.hubRoutes.path, { mapId })}?${params}`),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
    enabled,
  });
}

export function useRoutesBy(
  mapId: string,
  from: number,
  kind: RoutesByKind,
  highsec: boolean,
  preferences: RoutePreferencesDto,
  enabled = true,
) {
  const params = new URLSearchParams({
    from: String(from),
    kind,
    ...(highsec ? { highsec: 'true' } : {}),
    ...routeParams(preferences),
  }).toString();
  return useQuery({
    queryKey: routeKeys.by(mapId, from, kind, highsec, params),
    queryFn: () => api<RoutesByDto>(`${buildPath(routes.routing.routesBy.path, { mapId })}?${params}`),
    placeholderData: keepPreviousData,
    staleTime: 60_000,
    enabled,
  });
}

/** One route between two systems with the viewer's options (the rally card's way there). */
export function useRoute(
  mapId: string,
  from: number | null,
  to: number | null,
  preferences: RoutePreferencesDto,
  enabled = true,
) {
  return useQuery({
    ...routeQuery(mapId, from ?? 0, to ?? 0, preferences),
    placeholderData: keepPreviousData,
    enabled: enabled && from !== null && to !== null && from !== to,
  });
}

/** An exit's way: as the game's autopilot flies, the shortest way over stargates only. */
const GATES_ONLY_PARAMS = { mode: 'shortest', thera: 'false', bridges: 'false', chain: 'false' };

/**
 * The query of one route between two systems with the viewer's options: key, fetch and freshness,
 * shared by the rally card and the planner's trips over gates and wormholes (one cache).
 * `gatesOnly`: an exit's way out instead, whatever the options: the shortest over stargates only,
 * never back through the chain, an EVE-Scout hole or a bridge.
 */
export function routeQuery(
  mapId: string,
  from: number,
  to: number,
  preferences: RoutePreferencesDto,
  gatesOnly = false,
) {
  const params = new URLSearchParams({
    from: String(from),
    to: String(to),
    ...(gatesOnly ? GATES_ONLY_PARAMS : routeParams(preferences)),
  }).toString();
  return {
    queryKey: [...routeKeys.all(mapId), 'route', params] as const,
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api<RouteDto>(`${buildPath(routes.routing.route.path, { mapId })}?${params}`, { signal }),
    staleTime: 30_000,
  };
}

/**
 * The query parameters of the viewer's route options, the same for every route request (the
 * Routes widget, Routes By, the rally card, the exits' chips). The pilot mode needs a character;
 * without one the shortest way is asked for.
 */
export function routeParams(p: RoutePreferencesDto): Record<string, string> {
  return routeOptionsParams(p.mode === 'pilot' && p.characterId === null ? { ...p, mode: 'shortest' } : p);
}

export function useMapRoutingSettings(mapId: string) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: routeKeys.settings(mapId),
    queryFn: () => api<MapRoutingSettingsDto>(buildPath(routes.routing.mapSettings.path, { mapId })),
  });
  const save = useMutation({
    mutationFn: (patch: Partial<MapRoutingSettingsDto>) =>
      api<MapRoutingSettingsDto>(buildPath(routes.routing.updateMapSettings.path, { mapId }), {
        method: 'PATCH',
        json: patch,
      }),
    onSuccess: (saved) => client.setQueryData(routeKeys.settings(mapId), saved),
  });
  return { settings: query.data, save };
}

export function useStations(solarSystemId: number | null) {
  return useQuery({
    queryKey: routeKeys.stations(solarSystemId ?? 0),
    queryFn: () =>
      api<StationDto[]>(buildPath(routes.routing.stations.path, { solarSystemId: solarSystemId! })),
    enabled: solarSystemId !== null,
    staleTime: Infinity,
  });
}

/** Adds a system to or removes it from the map's or the viewer's own hubs. */
export function useHubToggle(mapId: string, notify?: (toast: ToastInput) => void) {
  const client = useQueryClient();
  return useCallback(
    async (list: 'map' | 'personal', hub: { solarSystemId: number; name: string }, on: boolean) => {
      const current =
        client.getQueryData<HubsDto>(routeKeys.hubs(mapId)) ??
        (await api<HubsDto>(buildPath(routes.routing.hubs.path, { mapId })));
      const ids = current[list].map((h: HubDto) => h.solarSystemId).filter((id) => id !== hub.solarSystemId);
      const next = on ? [...ids, hub.solarSystemId] : ids;
      try {
        await api(
          list === 'map'
            ? buildPath(routes.routing.setMapHubs.path, { mapId })
            : routes.routing.setPersonalHubs.path,
          { method: 'PUT', json: { solarSystemIds: next } },
        );
        await client.invalidateQueries({ queryKey: routeKeys.all(mapId) });
        notify?.({
          title: on
            ? `${hub.name} added to ${list === 'map' ? "the map's" : 'your'} hubs`
            : `${hub.name} removed from ${list === 'map' ? "the map's" : 'your'} hubs`,
          tone: 'success',
          duration: 2500,
        });
      } catch (error) {
        notify?.({
          title: list === 'map' ? 'The map hubs did not change' : 'Your hubs did not change',
          description: error instanceof ApiError ? error.message : 'Network error',
          tone: 'danger',
        });
      }
    },
    [client, mapId, notify],
  );
}

export type WaypointMode = WaypointRequest['mode'];

const WAYPOINT_DONE: Record<WaypointMode, (name: string) => string> = {
  destination: (name) => `Destination set to ${name}`,
  waypoint: (name) => `${name} added as a waypoint`,
  front: (name) => `${name} put first on the route`,
};

/**
 * Sends a destination or waypoint (a system or a station in it) to one character, or to each
 * of several (the online ones the menu offers, never the server's "everyone who may").
 */
export async function sendWaypoint(
  /** One character, or several at once (the menu's "All characters"). */
  character: CharacterDto | readonly CharacterDto[],
  target: { solarSystemId: number; stationId?: number; name: string },
  mode: WaypointMode,
  notify?: (toast: ToastInput) => void,
) {
  const body = {
    solarSystemId: target.solarSystemId,
    mode,
    ...(target.stationId ? { stationId: target.stationId } : {}),
  };
  try {
    if (!('id' in character)) {
      const { results } = await api<WaypointsResultDto>(routes.routing.waypoints.path, {
        method: 'POST',
        json: { ...body, characterIds: character.map((c) => c.id) },
      });
      const failed = results.filter((r) => !r.ok);
      notify?.({
        title: WAYPOINT_DONE[mode](target.name),
        description:
          failed.length === 0
            ? `For ${results.length} character${results.length === 1 ? '' : 's'}.`
            : `Not for ${failed.map((r) => r.name).join(', ')}: ${failed[0]!.message ?? 'refused'}`,
        tone: failed.length === results.length ? 'danger' : 'success',
      });
      return;
    }
    await api<void>(buildPath(routes.routing.waypoint.path, { characterId: String(character.id) }), {
      method: 'POST',
      json: body,
    });
    notify?.({ title: WAYPOINT_DONE[mode](target.name), description: character.name, tone: 'success' });
  } catch (error) {
    notify?.({
      title: mode === 'destination' ? 'Could not set the destination' : 'Could not add the waypoint',
      description: error instanceof ApiError ? error.message : undefined,
      tone: 'danger',
    });
  }
}

/** What the map's context menu needs for its hub toggles. */
export function useHubMenu(mapId: string, canEdit: boolean, notify?: (toast: ToastInput) => void) {
  const hubs = useHubs(mapId);
  const toggle = useHubToggle(mapId, notify);
  return { hubs: hubs.data, canEdit, toggle };
}

const WATCH_EVENTS = new Set([
  'routes.watch_added',
  'routes.watch_removed',
  'routes.watch_opened',
  'routes.watch_closed',
]);

/** The bell's list (shell/NotificationsMenu), asked again when a route alert of the viewer opens. */
const NOTIFICATIONS_KEY = ['notifications'] as const;

/** The viewer's route alerts on the map (a map admin's: everyone's), with the map's Home. */
export function useRouteWatches(mapId: string, enabled = true) {
  const client = useQueryClient();
  useStream(enabled ? `map:${mapId}` : null, (message) => {
    if (message.op !== 'event') return;
    const type = (message.event as TypedEvent).type;
    if (!WATCH_EVENTS.has(type)) return;
    void client.invalidateQueries({ queryKey: routeKeys.watches(mapId) });
    if (type === 'routes.watch_opened') void client.invalidateQueries({ queryKey: NOTIFICATIONS_KEY });
  });
  return useQuery({
    queryKey: routeKeys.watches(mapId),
    queryFn: () => api<RouteWatchListDto>(buildPath(routes.routeWatches.list.path, { mapId })),
    staleTime: 60_000,
    enabled,
  });
}

/**
 * How the signed-in person's route alerts reach them on Discord: as a direct message from the
 * bot (`dm`), or not at all (no Discord account linked, direct messages refused, no bot). Null
 * when the Discord plugin is not installed.
 */
export function useWatchDm(mapId: string, enabled = true) {
  return useDiscordPosting(mapId, enabled, (d) => d);
}

/** Whether the map's pings reach Discord (members only; false for viewers and without the plugin). */
export function usePingsToDiscord(mapId: string | null | undefined, enabled = true) {
  return useDiscordPosting(mapId ?? '', enabled && !!mapId, (d) => d?.pings === true);
}

function useDiscordPosting<T>(
  mapId: string,
  enabled: boolean,
  select: (posting: DiscordRouteWatchesDto | null) => T,
) {
  return useQuery({
    queryKey: routeKeys.watchPosting(mapId),
    queryFn: async () => {
      try {
        return await api<DiscordRouteWatchesDto>(
          buildPath(routes.discordNotify.routeWatches.path, { mapId }),
        );
      } catch (error) {
        // No plugin (404) or not a member (403): nothing reaches this person.
        if (error instanceof ApiError && (error.status === 404 || error.status === 403)) return null;
        throw error;
      }
    },
    select,
    staleTime: 5 * 60_000,
    retry: false,
    enabled,
  });
}

/** What `create` takes: the request, the destination's name (for the toast), and the alert it replaces. */
export type NewRouteAlert = CreateRouteWatchInput & {
  name: string;
  /** The caller's alert for the same system, which the new one replaces (Undo brings it back). */
  replaces?: RouteWatchDto | null | undefined;
};

/** An alert as a request again: its limits, and what is left of its time (Undo of a removal). */
export function alertRequest(watch: RouteWatchDto, now = Date.now()): CreateRouteWatchInput {
  const hours = watch.kept
    ? null
    : Math.min(ROUTE_WATCH_MAX_HOURS, Math.max(1, Math.ceil((watch.expiresAt - now) / 3_600_000)));
  return {
    solarSystemId: watch.target.solarSystemId,
    maxJumps: watch.maxJumps,
    mode: watch.mode,
    from: watch.from ?? 'home',
    hours,
  };
}

/** "Amarr within 5 jumps": what an alert asks for, in the toasts. */
export const alertText = (name: string, maxJumps: number) =>
  `${name} within ${maxJumps} jump${maxJumps === 1 ? '' : 's'}`;

/**
 * Sets and removes route alerts. Setting one says "Alert set: Amarr within 5 jumps", removing one
 * "Alert removed: Amarr"; both with Undo (no confirmation first). Errors in a toast.
 */
export function useRouteWatchActions(mapId: string, notify?: (toast: ToastInput) => void) {
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: routeKeys.watches(mapId) });
  const createPath = buildPath(routes.routeWatches.create.path, { mapId });
  const removePath = (watch: RouteWatchDto) =>
    buildPath(routes.routeWatches.remove.path, { mapId, watchId: watch.id });
  const failed = (title: string) => (error: unknown) =>
    notify?.({
      title,
      description: error instanceof ApiError ? error.message : 'Network error',
      tone: 'danger',
    });
  /** Undo: puts back what was there before, then reads the list again. */
  const undo = (step: () => Promise<unknown>) => () =>
    void step()
      .catch(failed('Could not undo'))
      .finally(() => void refresh());
  const create = useMutation({
    mutationFn: (request: NewRouteAlert) => {
      const { name: _, replaces: __, ...body } = request;
      return api<RouteWatchDto>(createPath, { method: 'POST', json: body });
    },
    onSuccess: (watch, request) => {
      void refresh();
      const before = request.replaces;
      notify?.({
        title: `Alert set: ${alertText(watch.target.name, watch.maxJumps)}`,
        tone: 'success',
        action: {
          label: 'Undo',
          onClick: undo(() =>
            before
              ? api(createPath, { method: 'POST', json: alertRequest(before) })
              : api(removePath(watch), { method: 'DELETE' }),
          ),
        },
      });
    },
    onError: failed('The route alert was not saved'),
  });
  const remove = useMutation({
    mutationFn: (watch: RouteWatchDto) => api(removePath(watch), { method: 'DELETE' }),
    onSuccess: (_, watch) => {
      void refresh();
      notify?.({
        title: `Alert removed: ${watch.target.name}`,
        tone: 'success',
        action: {
          label: 'Undo',
          onClick: undo(() => api(createPath, { method: 'POST', json: alertRequest(watch) })),
        },
      });
    },
    onError: failed('The route alert is still there'),
  });
  return { create, remove };
}
