// How a message writes the place it is about. A copy of `packages/shared/src/ping-place.ts` from
// fix/ping-entry (same rules, same tests), kept here until that branch lands: the plugin runs
// where no packages are installed, and the SDK only exports `pingPlace` from that branch on.
// TODO(ping-entry): once `@darkbeacon/plugin-sdk` exports `pingPlace`, replace the import in
// describe.ts with `import { pingPlace, type PlaceMap } from '@darkbeacon/plugin-sdk';` and
// delete this file and place.test.ts.
import type { ConnectionDto, MapDto, MapSystemDto } from '@darkbeacon/plugin-sdk';

/** What a map knows to write a place: its systems, connections and Labels. */
export interface PlaceMap {
  systems: readonly MapSystemDto[];
  connections: readonly ConnectionDto[];
  systemLabels: readonly Pick<MapDto['systemLabels'][number], 'id' | 'name'>[];
  /** A system's EVE name ("J164751"); undefined while it is not known. */
  nameOf(solarSystemId: number): string | undefined;
  /** The bookmark label the map draws above a system ("ABC-123"), when there is one. */
  bookmarkOf?(solarSystemId: number): string | null | undefined;
}

/**
 * The short label the map shows for a system on it: its Labels ("WH1"), else its own label, else
 * its bookmark label, else its custom, temporary or EVE name.
 */
export function systemShortLabel(system: MapSystemDto, map: PlaceMap): string {
  const labelName = new Map(map.systemLabels.map((l) => [l.id, l.name]));
  const labels = (system.systemLabelIds ?? []).flatMap((id) => labelName.get(id) ?? []);
  if (labels.length > 0) return labels.join(' ');
  return (
    system.customLabel ||
    map.bookmarkOf?.(system.solarSystemId) ||
    system.customName ||
    system.temporaryName ||
    map.nameOf(system.solarSystemId) ||
    String(system.solarSystemId)
  );
}

/** Whether the map shows a label on a system: a Label, its own label or a bookmark label. */
function hasLabel(system: MapSystemDto, map: PlaceMap): boolean {
  const known = new Set(map.systemLabels.map((l) => l.id));
  return (
    (system.systemLabelIds ?? []).some((id) => known.has(id)) ||
    !!system.customLabel ||
    !!map.bookmarkOf?.(system.solarSystemId)
  );
}

/**
 * Who each visible system hangs off in the chain, as the shared `chainTree` walks it: breadth
 * first from the systems with status `home` (oldest first), then from the oldest system of every
 * part without one; connections oldest first.
 */
function parents(map: PlaceMap): Map<number, number> {
  const systems = map.systems.filter((s) => s.visible);
  const known = new Set(systems.map((s) => s.solarSystemId));
  const links = new Map<number, ConnectionDto[]>();
  const connections = [...map.connections]
    .filter((c) => known.has(c.source) && known.has(c.target))
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  for (const c of connections) {
    for (const end of [c.source, c.target]) links.set(end, [...(links.get(end) ?? []), c]);
  }
  const candidates = [
    ...systems.filter((s) => s.status === 'home').sort((a, b) => a.createdAt - b.createdAt),
    ...[...systems].sort((a, b) => a.createdAt - b.createdAt || a.solarSystemId - b.solarSystemId),
  ];
  const seen = new Set<number>();
  const parentOf = new Map<number, number>();
  for (const root of candidates) {
    if (seen.has(root.solarSystemId)) continue;
    seen.add(root.solarSystemId);
    const queue = [root.solarSystemId];
    while (queue.length > 0) {
      const parent = queue.shift()!;
      for (const c of links.get(parent) ?? []) {
        const child = c.source === parent ? c.target : c.source;
        if (seen.has(child)) continue;
        seen.add(child);
        parentOf.set(child, parent);
        queue.push(child);
      }
    }
  }
  return parentOf;
}

/**
 * The one way a message writes the place it is about:
 * - home: its name on the map and "(Home)": "Whatever Bay (Home)", or "J164751 (Home)";
 * - a system in the chain out of home: its EVE name and the way from home in the short labels the
 *   map shows on every hop (a hop without one by its name), that system's included when it has a
 *   label: "J164751 (WH1 > WH2)", "Uedama (WH1)"; with nothing left, its name alone ("Amamake"
 *   next to home);
 * - anything else (known space off the chain, a system on no map known here): its name alone.
 * No wormhole class, no other marks. `name` is the EVE name when the caller has it already.
 */
export function pingPlace(solarSystemId: number, map: PlaceMap | null, name?: string): string {
  const real = name ?? map?.nameOf(solarSystemId) ?? String(solarSystemId);
  const system = map?.systems.find((s) => s.solarSystemId === solarSystemId && s.visible);
  if (!map || !system) return real;
  if (system.status === 'home') return `${system.customName || real} (Home)`;
  const parentOf = parents(map);
  const byId = new Map(map.systems.map((s) => [s.solarSystemId, s]));
  const hops: MapSystemDto[] = [];
  let at: number | undefined = solarSystemId;
  while (at !== undefined && parentOf.has(at)) {
    hops.unshift(byId.get(at)!);
    at = parentOf.get(at);
  }
  const root = at === undefined ? undefined : byId.get(at);
  if (root?.status !== 'home' || hops.length === 0) return real;
  const route = hops.map((hop) => systemShortLabel(hop, map));
  if (!hasLabel(system, map)) route.pop();
  return route.length > 0 ? `${real} (${route.join(' > ')})` : real;
}
