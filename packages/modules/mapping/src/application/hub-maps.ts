import { OPEN_MAP_OWNER, newId, type Actor } from '@darkbeacon/core';
import {
  DEFAULT_SYSTEM_LABELS,
  DEFAULT_TAGS,
  POCHVEN_MAP,
  type TheraConnectionDto,
} from '@darkbeacon/shared';
import { HUB_MAPS, POCHVEN_SYSTEMS, POCHVEN_UNIT, planHubMap, type HubMapKey } from '../domain/hub-maps.js';
import type { ChainMap } from '../domain/map.js';
import { pairKey, signatureKey } from '../domain/stamps.js';
import { MappingUseCases } from './base.js';
import { ConnectionUseCases } from './connections.js';
import { ChainImportUseCases } from './imports.js';
import { SystemUseCases } from './systems.js';

/** Who writes the hub maps: Darkbeacon itself, from EVE-Scout's feed. */
export const EVE_SCOUT_ACTOR: Actor = { kind: 'system', id: 'eve-scout' };

/** Who writes the Pochven map: Darkbeacon itself. */
export const POCHVEN_ACTOR: Actor = { kind: 'system', id: 'pochven' };

/** What one pass changed on a hub map. */
export interface HubMapSyncResult {
  hub: HubMapKey;
  mapId: string;
  changed: number;
}

/**
 * The Thera and Turnur maps every account sees (read-only, `OPEN_MAP_OWNER`): created when
 * missing, and kept as EVE-Scout lists the holes from each hub. The holes, their systems and
 * both signatures of each come and go with the feed; the map lays itself out from the hub.
 */
export class HubMapUseCases extends MappingUseCases {
  /** The hub maps, created when missing; by hub. */
  async ensure(): Promise<Map<HubMapKey, string>> {
    const ids = new Map<HubMapKey, string>();
    for (const { hub, name } of HUB_MAPS)
      ids.set(
        hub,
        await this.kept(
          EVE_SCOUT_ACTOR,
          name,
          `The holes EVE-Scout lists from ${name}, kept by Darkbeacon for everyone (read-only).`,
        ),
      );
    return ids;
  }

  /**
   * The Pochven map every account sees (read-only): its 27 systems where the in-game map has them,
   * joined by their stargates. Nothing on it changes by itself, so once a start is enough.
   */
  async ensurePochven(): Promise<string> {
    const { universe } = this.ports;
    const imports = new ChainImportUseCases(this.ports);
    const mapId = await this.kept(
      POCHVEN_ACTOR,
      POCHVEN_MAP,
      'Pochven as the in-game map shows it, kept by Darkbeacon for everyone (read-only).',
    );
    for (const [id, x, y] of POCHVEN_SYSTEMS)
      await imports.putSystem(POCHVEN_ACTOR, mapId, id, {
        visible: true,
        position: { x: x * POCHVEN_UNIT, y: y * POCHVEN_UNIT },
      });
    for (const [i, [source]] of POCHVEN_SYSTEMS.entries())
      for (const [target] of POCHVEN_SYSTEMS.slice(i + 1))
        if (universe.gateLinked(source, target))
          await imports.putConnection(POCHVEN_ACTOR, mapId, { source, target }, { type: 'gate' });
    return mapId;
  }

  /**
   * Brings both hub maps to the holes listed (EVE-Scout's, as the router has them). Only call it
   * with a list EVE-Scout just gave: an empty list empties the maps.
   */
  async sync(holes: readonly TheraConnectionDto[]): Promise<HubMapSyncResult[]> {
    const ids = await this.ensure();
    const results: HubMapSyncResult[] = [];
    for (const { hub, solarSystemId } of HUB_MAPS) {
      const mapId = ids.get(hub)!;
      results.push({ hub, mapId, changed: await this.syncOne(mapId, solarSystemId, holes) });
    }
    return results;
  }

  private async syncOne(mapId: string, hubSystemId: number, holes: readonly TheraConnectionDto[]) {
    const actor = EVE_SCOUT_ACTOR;
    const imports = new ChainImportUseCases(this.ports);
    const plan = planHubMap(hubSystemId, holes);
    let changed = 0;
    const count = (outcome: string) => {
      if (outcome !== 'unchanged') changed++;
    };

    const systems = new Map((await this.ports.systems.list(mapId)).map((s) => [s.solarSystemId, s]));
    for (const id of plan.systems) {
      if (systems.get(id)?.visible) continue;
      count((await imports.putSystem(actor, mapId, id, { visible: true })).outcome);
    }

    const planned = new Set(plan.connections.map((c) => pairKey(hubSystemId, c.solarSystemId)));
    for (const connection of await this.ports.connections.list(mapId)) {
      if (planned.has(pairKey(connection.source, connection.target))) continue;
      await new ConnectionUseCases(this.ports).remove(actor, mapId, connection.id, { withSignatures: true });
      changed++;
    }
    const connectionIds = new Map<number, string>();
    for (const c of plan.connections) {
      const { connection, outcome } = await imports.putConnection(
        actor,
        mapId,
        { source: hubSystemId, target: c.solarSystemId },
        {
          type: 'wormhole',
          timeStatus: c.timeStatus,
          ...(c.eolAt !== null ? { eolAt: c.eolAt } : {}),
          shipSize: c.shipSize,
          lifetime: c.lifetime,
        },
      );
      connectionIds.set(c.solarSystemId, connection.id);
      count(outcome);
    }

    const keep = new Set(plan.systems);
    for (const system of (await this.ports.systems.list(mapId)).filter((s) => s.visible)) {
      if (keep.has(system.solarSystemId)) continue;
      await new SystemUseCases(this.ports).remove(actor, mapId, system.solarSystemId);
      changed++;
    }

    const wanted = new Set(plan.signatures.map((s) => signatureKey(s.solarSystemId, s.eveId)));
    for (const signature of await this.ports.signatures.listForMap(mapId)) {
      if (wanted.has(signatureKey(signature.solarSystemId, signature.eveId))) continue;
      await imports.removeSignature(actor, mapId, signature.id);
      changed++;
    }
    for (const s of plan.signatures) {
      const far = s.solarSystemId === hubSystemId ? s.leadsTo : s.solarSystemId;
      const { outcome } = await imports.putSignature(actor, mapId, s.solarSystemId, s.eveId, {
        group: 'wormhole',
        type: s.type,
        connectionId: connectionIds.get(far) ?? null,
      });
      count(outcome);
    }
    return changed;
  }

  /** The open map of that name, created when missing. */
  private async kept(actor: Actor, name: string, description: string): Promise<string> {
    const maps = await this.ports.maps.listOwnedBy(OPEN_MAP_OWNER);
    const found = maps.find((m) => m.kind === 'hub' && m.name === name);
    return found?.id ?? (await this.create(actor, name, description));
  }

  private async create(actor: Actor, name: string, description: string): Promise<string> {
    const now = this.ports.clock.now();
    const map: ChainMap = {
      id: newId(),
      slug: await this.freeSlug(name.toLowerCase()),
      name,
      description,
      kind: 'hub',
      ownerAccountId: OPEN_MAP_OWNER,
      settings: { scopes: ['wormhole'] },
      labels: DEFAULT_TAGS.map((l) => ({ ...l })),
      systemLabels: DEFAULT_SYSTEM_LABELS.map((l) => ({ ...l })),
      createdAt: now,
      updatedAt: now,
    };
    return this.write(actor, map.id, async (events) => {
      await this.ports.maps.insert(map);
      events.add('map.created', map);
      return map.id;
    });
  }

  private async freeSlug(base: string): Promise<string> {
    for (let n = 1; ; n++) {
      const slug = n === 1 ? base : `${base}-${n}`;
      if (!(await this.ports.maps.findBySlug(slug))) return slug;
    }
  }
}
