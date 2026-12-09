'use client';

import { useEffect, useSyncExternalStore } from 'react';
import type { PlaceMap } from '@darkbeacon/shared';

/*
 * The open map's systems, connections and labels, so a ping on it is written the same way in the
 * bell (outside the map's screen) as on the map's own card (`pingPlace`). A ping on a map that is
 * not open is written by its system's name alone.
 */
const open = new Map<string, PlaceMap>();
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** The map's screen hands its systems over while it is open. */
export function useShowPlaceMap(mapId: string, map: PlaceMap): void {
  useEffect(() => {
    open.set(mapId, map);
    changed();
    return () => {
      if (open.get(mapId) !== map) return;
      open.delete(mapId);
      changed();
    };
  }, [mapId, map]);
}

/** The map's systems while that map is open, else null. */
export function usePlaceMap(mapId: string | null | undefined): PlaceMap | null {
  return useSyncExternalStore(
    subscribe,
    () => (mapId ? (open.get(mapId) ?? null) : null),
    () => null,
  );
}
