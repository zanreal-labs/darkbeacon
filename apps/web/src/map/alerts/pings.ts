import { isPinnedPing, STRATEGIC_PIN_MS, type NotificationDto } from '@darkbeacon/shared';

/*
 * Strategic pings on the map: which open on it, in what order, and the ones each player closed.
 * Pure, apart from the dismissals kept in this browser.
 */

/** How many strategic pings show open at once; the rest are "+N". */
export const PINGS_OPEN = 3;

/** The strategic pings of a map that show open on it now: pinned, not dismissed, newest first. */
export function openPings(
  notifications: readonly NotificationDto[],
  mapId: string,
  dismissed: ReadonlySet<string>,
  now: number,
): { shown: NotificationDto[]; more: number } {
  const live = notifications
    .filter((n) => n.mapId === mapId && isPinnedPing(n, now) && !dismissed.has(n.id))
    .sort((a, b) => b.createdAt - a.createdAt);
  return { shown: live.slice(0, PINGS_OPEN), more: Math.max(0, live.length - PINGS_OPEN) };
}

/** When the next of these pings closes on the map (its five minutes are up); null for none. */
export function nextCollapse(pings: readonly Pick<NotificationDto, 'createdAt'>[]): number | null {
  if (pings.length === 0) return null;
  return Math.min(...pings.map((p) => p.createdAt + STRATEGIC_PIN_MS));
}

/** Pings each player closed on the map, kept in this browser so they stay closed on reload. */
export const DISMISSED_PINGS_KEY = 'dbk-pings-dismissed';

type Dismissals = Record<string, number>;

function read(storage: Pick<Storage, 'getItem'> | null): Dismissals {
  try {
    const raw = storage?.getItem(DISMISSED_PINGS_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Dismissals) : {};
  } catch {
    return {};
  }
}

/** The ids of pings this browser closed. */
export function readDismissed(storage: Pick<Storage, 'getItem'> | null = safeStorage()): Set<string> {
  return new Set(Object.keys(read(storage)));
}

/**
 * Remembers a closed ping. Closings older than the pin are forgotten as new ones come, since by
 * then the ping is closed on the map anyway.
 */
export function dismissPing(
  id: string,
  now: number,
  storage: Pick<Storage, 'getItem' | 'setItem'> | null = safeStorage(),
): Set<string> {
  const kept = Object.fromEntries(
    Object.entries(read(storage)).filter(
      ([, at]) => typeof at === 'number' && now - at < 2 * STRATEGIC_PIN_MS,
    ),
  );
  kept[id] = now;
  try {
    storage?.setItem(DISMISSED_PINGS_KEY, JSON.stringify(kept));
  } catch {
    // Storage blocked: closed for this page only.
  }
  return new Set(Object.keys(kept));
}

function safeStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}
