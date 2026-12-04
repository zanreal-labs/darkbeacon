import type { Actor } from '@darkbeacon/core';
import type { LinkedMapDto, MapSummaryDto, SharedSystemDto } from '@darkbeacon/shared';
import { MappingUseCases, type MappingPorts } from './base.js';
import { MapUseCases } from './maps.js';

/** The maps a merged map shows (its shares that are not hidden), by the merged map's id. */
export type MergedSources = (mapId: string) => Promise<readonly string[]>;

/**
 * The other maps a system is on, among those the viewer may open (Wanderer's "Also on <map>"):
 * each with its home, so a read-only preview can show the way in from there.
 */
export class LinkedMapQueries extends MappingUseCases {
  constructor(
    ports: MappingPorts,
    /** Absent: no map merges others, so none is left out for it. */
    private readonly sourcesOf?: MergedSources,
  ) {
    super(ports);
  }

  async elsewhere(actor: Actor | null, mapId: string, solarSystemId: number): Promise<LinkedMapDto[]> {
    await this.authorize(actor, mapId, 'viewer');
    const out: LinkedMapDto[] = [];
    for (const map of await this.others(actor, mapId)) {
      const systems = await this.ports.systems.list(map.id);
      if (!systems.some((s) => s.visible && s.solarSystemId === solarSystemId)) continue;
      out.push(linked(map, systems));
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  /**
   * Every system on the other maps the viewer may open, with those maps by name. Not the map's
   * own, nor merged maps (they show other maps' systems, which are listed themselves), nor the
   * maps a merged one shows (they are on it already).
   */
  async shared(actor: Actor | null, mapId: string): Promise<SharedSystemDto[]> {
    await this.authorize(actor, mapId, 'viewer');
    const map = await this.ports.maps.findById(mapId);
    const merged = new Set(map?.kind === 'composite' && this.sourcesOf ? await this.sourcesOf(mapId) : []);
    const bySystem = new Map<number, LinkedMapDto[]>();
    for (const other of await this.others(actor, mapId)) {
      if (merged.has(other.id)) continue;
      const systems = await this.ports.systems.list(other.id);
      const entry = linked(other, systems);
      for (const s of systems) {
        if (!s.visible) continue;
        bySystem.set(s.solarSystemId, [...(bySystem.get(s.solarSystemId) ?? []), entry]);
      }
    }
    return [...bySystem]
      .map(([solarSystemId, maps]) => ({
        solarSystemId,
        maps: maps.sort((a, b) => a.name.localeCompare(b.name)),
      }))
      .sort((a, b) => a.solarSystemId - b.solarSystemId);
  }

  /** The maps the viewer may open besides this one, merged maps left out. */
  private async others(actor: Actor | null, mapId: string): Promise<MapSummaryDto[]> {
    return (await new MapUseCases(this.ports).list(actor)).filter(
      (m) => m.id !== mapId && m.kind !== 'composite',
    );
  }
}

function linked(
  map: Pick<MapSummaryDto, 'id' | 'slug' | 'name'>,
  systems: ReadonlyArray<{ visible: boolean; status?: string | null; solarSystemId: number }>,
): LinkedMapDto {
  const home = systems.find((s) => s.visible && s.status === 'home');
  return { mapId: map.id, slug: map.slug, name: map.name, home: home?.solarSystemId ?? null };
}
