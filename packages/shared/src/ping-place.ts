import { chainTree } from './dto/bookmarks.js';
import type { ConnectionDto, MapSystemDto, SystemLabelDto } from './dto/mapping.js';

/** What a map knows to write a place: its systems, connections and Labels. */
export interface PlaceMap {
  systems: readonly MapSystemDto[];
  connections: readonly ConnectionDto[];
  systemLabels: readonly Pick<SystemLabelDto, 'id' | 'name'>[];
  /** A system's EVE name ("J164751"); undefined while it is not known. */
  nameOf(solarSystemId: number): string | undefined;
  /** The bookmark label the map draws above a system ("ABC-123"), when there is one. */
  bookmarkOf?(solarSystemId: number): string | null | undefined;
}

/**
 * The label the map shows for a system on it, if it has one: its Labels ("WH1"), else its own
 * label, else its bookmark label; null for none.
 */
export function systemLabel(system: MapSystemDto, map: PlaceMap): string | null {
  const labelName = new Map(map.systemLabels.map((l) => [l.id, l.name]));
  const labels = system.systemLabelIds.flatMap((id) => labelName.get(id) ?? []);
  if (labels.length > 0) return labels.join(' ');
  return system.customLabel || map.bookmarkOf?.(system.solarSystemId) || null;
}

/** The short label the map shows for a system on it: its label, else its custom, temporary or EVE name. */
export function systemShortLabel(system: MapSystemDto, map: PlaceMap): string {
  return (
    systemLabel(system, map) ||
    system.customName ||
    system.temporaryName ||
    map.nameOf(system.solarSystemId) ||
    String(system.solarSystemId)
  );
}

/**
 * The one way a ping writes the place it is about (the bell, the map's strategic card, Discord):
 * - home: its name on the map and "(Home)": "Whatever Bay (Home)", or "J164751 (Home)";
 * - a system in the chain out of home: its EVE name and the way from home, each hop by its label
 *   (else its name), the system itself only when it has a label: "J120412 (WH1 > WH2)",
 *   "Uedama (WH1)", and no parentheses when nothing is left: "Amamake";
 * - anything else (known space off the chain, a system on no map known here): its name alone.
 * No wormhole class, no other marks. `name` is the EVE name when the caller has it already.
 */
export function pingPlace(solarSystemId: number, map: PlaceMap | null, name?: string): string {
  const real = name ?? map?.nameOf(solarSystemId) ?? String(solarSystemId);
  const system = map?.systems.find((s) => s.solarSystemId === solarSystemId && s.visible);
  if (!map || !system) return real;
  if (system.status === 'home') return `${system.customName || real} (Home)`;
  const { steps } = chainTree(map.systems, map.connections);
  const parentOf = new Map(steps.map((s) => [s.child, s.parent]));
  const byId = new Map(map.systems.map((s) => [s.solarSystemId, s]));
  const hops: MapSystemDto[] = [];
  let at: number | undefined = solarSystemId;
  while (at !== undefined && parentOf.has(at)) {
    hops.unshift(byId.get(at)!);
    at = parentOf.get(at);
  }
  const root = at === undefined ? undefined : byId.get(at);
  if (root?.status !== 'home') return real;
  // Its own name is already said: the system itself is in the way only by a label.
  if (systemLabel(system, map) === null) hops.pop();
  if (hops.length === 0) return real;
  return `${real} (${hops.map((hop) => systemShortLabel(hop, map)).join(' > ')})`;
}
