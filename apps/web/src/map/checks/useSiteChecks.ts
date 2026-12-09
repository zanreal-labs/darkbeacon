'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { normalizeSiteCheck, type ConnectionIntelDto, type SiteCheckDto } from '@darkbeacon/shared';
import { homeSystem, type MapState } from '../mapState';
import type { MapPath } from '../MapCanvas';
import { useMapPreferences } from '../useMapPreferences';
import { readStored, writeStored } from '../widgets/storage';
import { connectionExpiry, reachFrom, runCheck, type CheckResult, type Reach } from './compute';

/** Opens the Site checks window from elsewhere (a signature's "Tracked"), shown again if hidden. */
export const OPEN_SITE_CHECKS_EVENT = 'dbk:open-site-checks';

export function openSiteChecks(): void {
  window.dispatchEvent(new CustomEvent(OPEN_SITE_CHECKS_EVENT));
}

/** Maps whose site checks window the viewer hid from the widgets menu (the checks stay saved). */
export const CHECKS_HIDDEN_KEY = 'dbk-checks-hidden';

const isIdList = (v: unknown): v is string[] => Array.isArray(v) && v.every((id) => typeof id === 'string');
const readHidden = (): string[] =>
  (typeof window === 'undefined' ? null : readStored(CHECKS_HIDDEN_KEY, isIdList)) ?? [];

/** The time, once a minute: the ways' hours count down, and a hole that closes drops out of reach. */
function useMinute(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** One result the viewer picked: its way is shown on the map. */
export interface CheckPick {
  checkId: string;
  solarSystemId: number;
}

export interface SiteChecksState {
  mapId: string;
  /** The preferences answered (or there is no account to ask for). */
  settled: boolean;
  checks: readonly SiteCheckDto[];
  results: readonly CheckResult[];
  /** The system the checks count from: the viewer's own home while it is on the map, else the map's. */
  home: number | null;
  /** The viewer's own choice, null when following the map's home. */
  ownHome: number | null;
  mapHome: number | null;
  reach: ReadonlyMap<number, Reach>;
  /** When the checks were counted (once a minute): connections closed by then are left out. */
  now: number;
  /** Connection intel arrived (without it no way has a time). */
  timed: boolean;
  /**
   * Whether the window shows: on for everyone (with no checks yet it invites the first one) until
   * the viewer hides it from the widgets menu; always while writing one.
   */
  shown: boolean;
  hidden: boolean;
  /** The editor for a new check is open. */
  adding: boolean;
  add(): void;
  stopAdding(): void;
  hide(): void;
  show(): void;
  save(checks: SiteCheckDto[]): Promise<void>;
  setHome(solarSystemId: number | null): Promise<void>;
  picked: CheckPick | null;
  pick(pick: CheckPick | null): void;
  /** The picked result's way, for the canvas; null when nothing is picked or it is out of reach. */
  path: MapPath | null;
}

/**
 * The viewer's site checks on a map: kept with their map preferences on the server, counted here
 * from the map as it is (systems, connections, signatures) and the connections' intel (for how long
 * each way stays open). `enabled: false` (public views) asks nothing and shows nothing.
 */
export function useSiteChecks({
  mapId,
  state,
  intel,
  enabled = true,
}: {
  mapId: string;
  state: Pick<MapState, 'systems' | 'connections' | 'signatures'>;
  intel: readonly ConnectionIntelDto[] | undefined;
  enabled?: boolean;
}): SiteChecksState {
  const { preferences, settled, update } = useMapPreferences(mapId, { enabled });
  // Read as meant: a name that is only a category ("Gas site", saved before the editor kept them
  // apart, or by a server still on the old code) filters nothing.
  const checks = useMemo(
    () => (preferences.siteChecks ?? []).map(normalizeSiteCheck),
    [preferences.siteChecks],
  );
  const ownHome = preferences.homeSystemId ?? null;
  const mapHome = useMemo(
    () => homeSystem(state.systems, state.connections)?.solarSystemId ?? null,
    [state.systems, state.connections],
  );
  const home = ownHome !== null && state.systems.get(ownHome)?.visible ? ownHome : mapHome;

  const intelById = useMemo(() => new Map((intel ?? []).map((i) => [i.connectionId, i])), [intel]);
  // A connection closed by now (EOL run out, marked expired, past its lifetime) reaches nothing.
  const now = useMinute();
  const reach = useMemo(
    () =>
      reachFrom(
        home,
        state.systems,
        state.connections.values(),
        (c) => connectionExpiry(c, intelById.get(c.id)),
        now,
      ),
    [home, state.systems, state.connections, intelById, now],
  );
  const results = useMemo(
    () => checks.map((check) => runCheck(check, reach, state.signatures.values())),
    [checks, reach, state.signatures],
  );

  const [hiddenMaps, setHiddenMaps] = useState(readHidden);
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === CHECKS_HIDDEN_KEY || e.key === null) setHiddenMaps(readHidden());
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  const hidden = hiddenMaps.includes(mapId);
  useEffect(() => {
    const onOpen = () => {
      const next = readHidden().filter((id) => id !== mapId);
      writeStored(CHECKS_HIDDEN_KEY, next);
      setHiddenMaps(next);
    };
    window.addEventListener(OPEN_SITE_CHECKS_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_SITE_CHECKS_EVENT, onOpen);
  }, [mapId]);
  const setHidden = useCallback(
    (on: boolean) => {
      const next = readHidden().filter((id) => id !== mapId);
      if (on) next.push(mapId);
      writeStored(CHECKS_HIDDEN_KEY, next);
      setHiddenMaps(next);
    },
    [mapId],
  );

  // The editor belongs to the map it was opened on.
  const [addingOn, setAddingOn] = useState<string | null>(null);
  const adding = enabled && addingOn === mapId;
  const [picked, setPicked] = useState<CheckPick | null>(null);

  const save = useCallback(
    async (next: SiteCheckDto[]) => {
      await update({ siteChecks: next });
    },
    [update],
  );
  const setHome = useCallback(
    async (solarSystemId: number | null) => {
      await update({ homeSystemId: solarSystemId });
    },
    [update],
  );

  // The picked way while its system still answers its check.
  const pickedResult = picked
    ? results
        .find((r) => r.check.id === picked.checkId)
        ?.systems.find((s) => s.solarSystemId === picked.solarSystemId)
    : undefined;
  const pickedReach = pickedResult?.reach;
  const path = useMemo<MapPath | null>(
    () =>
      pickedReach
        ? {
            key: `${pickedReach.systems.join('>')}`,
            systems: new Set(pickedReach.systems),
            connections: new Set(pickedReach.connections),
          }
        : null,
    [pickedReach],
  );

  return {
    mapId,
    settled,
    checks,
    results,
    home,
    ownHome,
    mapHome,
    reach,
    now,
    timed: intel !== undefined,
    shown: enabled && (adding || !hidden),
    hidden,
    adding,
    add: () => {
      setHidden(false);
      setAddingOn(mapId);
    },
    stopAdding: () => setAddingOn(null),
    hide: () => {
      setAddingOn(null);
      setPicked(null);
      setHidden(true);
    },
    show: () => setHidden(false),
    save,
    setHome,
    picked: pickedResult ? picked : null,
    pick: setPicked,
    path,
  };
}
