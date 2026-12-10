import { hasMapRole, type Actor, type GrantingMapRole, type MapRole } from './authorization.js';

interface Audience {
  /** The least role that gets the event. */
  min: GrantingMapRole;
  /** The account the event is about gets it too (its `accountId`, or its `watch.accountId`). */
  own?: true;
}

/**
 * Map events not every follower of the map gets: the same people as the REST reads behind them.
 * Access rules go to managers (`GET …/access-rules`), shares between maps and the public link to
 * admins (`GET …/shares`, `GET …/public-link`), a route alert to the one who set it and to admins
 * (`GET …/route-watches`). Every other map event goes to everyone who follows the map.
 */
const AUDIENCES: Readonly<Record<string, Audience>> = {
  'access.rule_added': { min: 'manager' },
  'access.rule_changed': { min: 'manager' },
  'access.rule_removed': { min: 'manager' },
  'access.public_link_changed': { min: 'admin' },
  'map.share.offered': { min: 'admin' },
  'map.share.accepted': { min: 'admin' },
  'map.share.changed': { min: 'admin' },
  'map.share.revoked': { min: 'admin' },
  'routes.watch_added': { min: 'admin', own: true },
  'routes.watch_removed': { min: 'admin', own: true },
  'routes.watch_opened': { min: 'admin', own: true },
  'routes.watch_closed': { min: 'admin', own: true },
};

/** Whether only some followers of a map get events of this type (see `mayReadMapEvent`). */
export function isRestrictedMapEvent(type: string): boolean {
  return Object.hasOwn(AUDIENCES, type);
}

/**
 * May someone with `role` on the map (the actor's, as `MapAccess.roleOf` says) read this event
 * of the map's stream: live, from the event log, or in the map's history?
 */
export function mayReadMapEvent(
  event: { type: string; data: unknown },
  role: MapRole | null,
  actor: Actor | null,
): boolean {
  const audience = Object.hasOwn(AUDIENCES, event.type) ? AUDIENCES[event.type] : undefined;
  if (!audience || hasMapRole(role, audience.min)) return true;
  if (!audience.own || actor?.kind !== 'account' || !hasMapRole(role, 'viewer')) return false;
  return accountOf(event.data) === actor.id;
}

function accountOf(data: unknown): string | null {
  if (typeof data !== 'object' || data === null) return null;
  const { accountId, watch } = data as { accountId?: unknown; watch?: { accountId?: unknown } };
  const id = accountId ?? watch?.accountId;
  return typeof id === 'string' ? id : null;
}
