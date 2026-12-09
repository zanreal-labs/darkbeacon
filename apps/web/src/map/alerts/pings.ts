import { isPinnedPing, STRATEGIC_PIN_MS, type NotificationDto } from '@darkbeacon/shared';

/*
 * Strategic pings on the map: which open on it, and in what order. Acknowledged ones are out of the
 * bell's list already (per account, on the server), so out of the map too.
 */

/** How many strategic pings show open at once; the rest are "+N". */
export const PINGS_OPEN = 3;

/** The strategic pings of a map that show open on it now: pinned, newest first. */
export function openPings(
  notifications: readonly NotificationDto[],
  mapId: string,
  now: number,
): { shown: NotificationDto[]; more: number } {
  const live = notifications
    .filter((n) => n.mapId === mapId && isPinnedPing(n, now))
    .sort((a, b) => b.createdAt - a.createdAt);
  return { shown: live.slice(0, PINGS_OPEN), more: Math.max(0, live.length - PINGS_OPEN) };
}

/** When the next of these pings closes on the map (its five minutes are up); null for none. */
export function nextCollapse(pings: readonly Pick<NotificationDto, 'createdAt'>[]): number | null {
  if (pings.length === 0) return null;
  return Math.min(...pings.map((p) => p.createdAt + STRATEGIC_PIN_MS));
}
