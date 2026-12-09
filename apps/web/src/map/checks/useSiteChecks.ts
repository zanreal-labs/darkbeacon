'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { normalizeSiteCheck, type ConnectionIntelDto, type SiteCheckDto } from '@darkbeacon/shared';
import { homeSystem, type MapState } from '../mapState';
import { useMapPreferences } from '../useMapPreferences';
import { connectionExpiry, reachFrom, runCheck, type CheckResult } from './compute';

/** Opens the Site checks dialog from elsewhere (a signature's "Tracked"). */
export const OPEN_SITE_CHECKS_EVENT = 'dbk:open-site-checks';

export function openSiteChecks(): void {
  window.dispatchEvent(new CustomEvent(OPEN_SITE_CHECKS_EVENT));
}

/** The time, once a minute: the ways' hours count down, and a hole that closes drops out of reach. */
function useMinute(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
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
  /** The Site checks dialog (the map's right-click menu, a signature's "Tracked") is open. */
  open: boolean;
  setOpen(open: boolean): void;
  /** The editor for a new check is open. */
  adding: boolean;
  add(): void;
  stopAdding(): void;
  save(checks: SiteCheckDto[]): Promise<void>;
  setHome(solarSystemId: number | null): Promise<void>;
}

/**
 * The viewer's site checks on a map: kept with their map preferences on the server, counted here
 * from the map as it is (systems, connections, signatures) and the connections' intel (a closed
 * way reaches nothing). None until the viewer adds one; the results show on the map's systems, the
 * checks are managed in a dialog. `enabled: false` (public views) asks nothing and shows nothing.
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

  // The dialog belongs to the map it was opened on.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = enabled && openOn === mapId;
  useEffect(() => {
    const onOpen = () => setOpenOn(mapId);
    window.addEventListener(OPEN_SITE_CHECKS_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_SITE_CHECKS_EVENT, onOpen);
  }, [mapId]);

  // The editor belongs to the map it was opened on.
  const [addingOn, setAddingOn] = useState<string | null>(null);
  const adding = enabled && addingOn === mapId;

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

  return {
    mapId,
    settled,
    checks,
    results,
    home,
    ownHome,
    mapHome,
    open,
    setOpen: (on) => {
      setOpenOn(on ? mapId : null);
      if (!on) setAddingOn(null);
    },
    adding,
    add: () => {
      setOpenOn(mapId);
      setAddingOn(mapId);
    },
    stopAdding: () => setAddingOn(null),
    save,
    setHome,
  };
}
