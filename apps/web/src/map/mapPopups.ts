'use client';

import { useSyncExternalStore } from 'react';

/*
 * The one popup the map shows at a time: a node's tooltip, the hint of a part of it (kills, pilots,
 * the holder, a route chip, a mark), the stations peek. Each popup has a key; opening one closes
 * any other, and a popup that waits for its hover delay opens only if the pointer is still on its
 * trigger. Anything that moves the map (a pan, a zoom, a drag) closes it. A context menu counts as
 * one too: while it is open nothing else opens, and opening it closes what was open (`setMenu`).
 */

export interface MapPopup {
  key: string;
  /** What the popup needs to draw itself (the stations peek: the system and where its node is). */
  payload?: unknown;
}

/** The usual hover delay before a part's popup opens (the app's tooltip delay). */
export const HOVER_DELAY_MS = 400;

let active: MapPopup | null = null;
/** A context menu of the map is open: no other popup opens until it closes. */
let menuOpen = false;
const listeners = new Set<() => void>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();

function set(next: MapPopup | null) {
  if (active === next || (active && next && active.key === next.key && active.payload === next.payload))
    return;
  active = next;
  listeners.forEach((l) => l());
}

function cancel(key: string) {
  const timer = timers.get(key);
  if (timer) clearTimeout(timer);
  timers.delete(key);
}

export const mapPopups = {
  /** Opens this popup now; whatever else was open closes. */
  open(key: string, payload?: unknown) {
    cancel(key);
    if (menuOpen) return;
    set({ key, payload });
  },
  /** Opens it after `delay`, unless it is closed before (the pointer left its trigger). */
  openLater(key: string, delay: number, payload?: unknown) {
    cancel(key);
    if (menuOpen) return;
    if (delay <= 0) {
      mapPopups.open(key, payload);
      return;
    }
    timers.set(
      key,
      setTimeout(() => {
        timers.delete(key);
        mapPopups.open(key, payload);
      }, delay),
    );
  },
  /** Closes it if it is the one open, now or after `delay` (time to move onto it); stops a pending open. */
  close(key: string, delay = 0) {
    cancel(key);
    if (delay <= 0) {
      if (active?.key === key) set(null);
      return;
    }
    timers.set(
      key,
      setTimeout(() => {
        timers.delete(key);
        if (active?.key === key) set(null);
      }, delay),
    );
  },
  /** Closes what is open and forgets what was about to open: the map moved, something is dragged. */
  clear() {
    timers.forEach(clearTimeout);
    timers.clear();
    set(null);
  },
  /**
   * A context menu of the map opened or closed. Opening one closes whatever popup was open, and
   * until it closes no hover card or hint opens.
   */
  setMenu(open: boolean) {
    menuOpen = open;
    if (open) mapPopups.clear();
  },
  current(): MapPopup | null {
    return active;
  },
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

/** Whether the popup with this key is the one open (re-renders only when that changes). */
export function usePopupOpen(key: string): boolean {
  return useSyncExternalStore(
    mapPopups.subscribe,
    () => active?.key === key,
    () => false,
  );
}

/** The popup open on the map, for the one that draws itself outside the nodes (the stations peek). */
export function useActivePopup(): MapPopup | null {
  return useSyncExternalStore(mapPopups.subscribe, mapPopups.current, () => null);
}

/** The hover card of a connection: one per edge. */
export const edgeKey = (edgeId: string) => `edge:${edgeId}`;

/** The stations and structures peek of a known-space system: one per system. */
export const peekKey = (solarSystemId: number) => `peek:${solarSystemId}`;

/** How long the peek stays after the pointer leaves its trigger (time to move onto it). */
export const PEEK_LINGER_MS = 300;

/** What the peek draws: the system and where its node is on screen. */
export interface PeekPopup {
  solarSystemId: number;
  name: string;
  rect: { left: number; right: number; top: number };
}
