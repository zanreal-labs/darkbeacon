/**
 * Which chain of a map the router works on. Its members route over the chain they see (the merged
 * one on a map that merges others); a public link shows the map's own objects only, so its
 * visitors route over those (`ownChain`). The router keeps each by its key; map ids are UUIDs, so
 * the prefix never makes one map's key another's.
 */
const OWN = 'own:';

/** The router key of a map's own chain (its own systems and connections, nothing shared into it). */
export function ownChain(mapId: string): string {
  return `${OWN}${mapId}`;
}

/** The map a router key belongs to, and whether it is the map's own chain. */
export function chainOf(key: string): { mapId: string; own: boolean } {
  return key.startsWith(OWN) ? { mapId: key.slice(OWN.length), own: true } : { mapId: key, own: false };
}
