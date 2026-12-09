import { isPinnedPing, STRATEGIC_PIN_MS, type NotificationDto } from '@darkbeacon/shared';

/*
 * Strategic pings on the map: which open on it, and in what order. Acknowledged ones are out of the
 * bell's list already (per account, on the server), so out of the map too.
 */

/** The strategic pings of a map that show open on it now: pinned, newest first. */
export function openPings(
  notifications: readonly NotificationDto[],
  mapId: string,
  now: number,
): NotificationDto[] {
  return notifications
    .filter((n) => n.mapId === mapId && isPinnedPing(n, now))
    .sort((a, b) => b.createdAt - a.createdAt);
}

/** When the next of these pings closes on the map (its five minutes are up); null for none. */
export function nextCollapse(pings: readonly Pick<NotificationDto, 'createdAt'>[]): number | null {
  if (pings.length === 0) return null;
  return Math.min(...pings.map((p) => p.createdAt + STRATEGIC_PIN_MS));
}
