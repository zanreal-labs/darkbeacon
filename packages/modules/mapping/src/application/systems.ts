import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
  hasMapRole,
  type Actor,
} from '@darkbeacon/core';
import {
  layOutChain,
  wormholeChain,
  type AddSystemRequest,
  type MoveSystemsRequest,
  type TidyChainDto,
  type UpdateSystemRequest,
} from '@darkbeacon/shared';
import type { Connection, MapSystem } from '../domain/map.js';
import { placeSystem } from '../domain/placement.js';
import { changes, defined } from '../domain/rules.js';
import { pairKey } from '../domain/stamps.js';
import { MappingUseCases, type EventBatch, type MappingPorts, type UpdateOptions } from './base.js';
import { renumberBookmarks } from './bookmark-numbers.js';
import { guardPinged } from './pings.js';

/**
 * Systems on a map. Removing a system only hides it: its attributes and signatures stay, its
 * connections and its custom label go, and nothing about it is published until it is added again
 * (restored).
 */
export class SystemUseCases extends MappingUseCases {
  /** Adds a system, restores a hidden one, or returns the visible one unchanged. */
  async add(actor: Actor | null, mapId: string, request: AddSystemRequest): Promise<MapSystem> {
    const who = await this.authorizeEdit(actor, mapId);
    if (!this.ports.universe.getSystem(request.solarSystemId)) throw new NotFoundError('Solar system');
    return this.write(who, mapId, async (events) => {
      const existing = await this.ports.systems.find(mapId, request.solarSystemId);
      if (existing?.visible) return existing;
      // Nobody dragged it: the map's placement rule, back to its old spot if that still fits.
      const position =
        request.position ??
        placeSystem(await this.ports.systems.list(mapId), await this.ports.connections.list(mapId), {
          near: request.near ?? null,
          around: request.around ?? null,
          previous: existing?.position ?? null,
        });
      // Put where someone asked, it stays there; placed by the rule, the map may move it on.
      if (existing) {
        await this.ports.systems.setByHand(mapId, [existing.solarSystemId], request.position !== undefined);
        return this.restore(events, { ...existing, position }, existing);
      }

      const now = this.ports.clock.now();
      const system: MapSystem = {
        mapId,
        solarSystemId: request.solarSystemId,
        position,
        customName: null,
        temporaryName: null,
        tag: null,
        status: 'unknown',
        description: '',
        labelIds: [],
        systemLabelIds: [],
        customLabel: null,
        locked: false,
        visible: true,
        createdAt: now,
        updatedAt: now,
      };
      await this.ports.systems.insert(system);
      if (request.position) await this.ports.systems.setByHand(mapId, [system.solarSystemId], true);
      events.add('system.added', system);
      return system;
    });
  }

  /**
   * Changes attributes. `visible: false` hides (like remove) and `visible: true` restores.
   * A locked system cannot be moved or hidden unless the same request unlocks it.
   */
  async update(
    actor: Actor | null,
    mapId: string,
    solarSystemId: number,
    request: UpdateSystemRequest,
    options: UpdateOptions = {},
  ): Promise<MapSystem> {
    const who = await this.authorizeEdit(actor, mapId);
    return this.write(who, mapId, async (events) => {
      const current = await this.ports.systems.find(mapId, solarSystemId);
      if (!current || (!current.visible && request.visible !== true)) throw new NotFoundError('System');
      const patch = defined(request);
      // Locking and unlocking is for managers, as in Wanderer (`lock_system`).
      if (patch.locked !== undefined && patch.locked !== current.locked)
        await this.authorize(who, mapId, 'manager');
      if (patch.labelIds) await this.checkLabels(mapId, patch.labelIds);
      if (patch.systemLabelIds) {
        patch.systemLabelIds = [...new Set(patch.systemLabelIds)];
        await this.checkSystemLabels(mapId, patch.systemLabelIds);
      }
      // An empty custom label is none.
      if (patch.customLabel !== undefined) patch.customLabel = patch.customLabel?.trim() || null;
      const written = (options.written ?? []).filter((field) => field in patch);
      if (!changes(current, patch) && written.length === 0) return current;

      const staysLocked = current.locked && (patch.locked ?? true);
      if (staysLocked) {
        if (patch.position && changes(current, { position: patch.position }))
          throw new ConflictError('The system is locked');
        if (patch.visible === false) throw new ConflictError('The system is locked');
      }

      const next: MapSystem = { ...current, ...patch, updatedAt: this.ports.clock.now() };
      if (!current.visible) {
        // Shown again where it stood if that still fits, else where the placement rule says.
        if (!patch.position) {
          const systems = await this.ports.systems.list(mapId);
          const connections = await this.ports.connections.list(mapId);
          next.position = placeSystem(systems, connections, { previous: current.position });
        }
        await this.ports.systems.setByHand(mapId, [solarSystemId], patch.position !== undefined);
        return this.restore(events, next, current);
      }
      if (!next.visible) {
        await guardPinged(this.ports.pings, mapId, solarSystemId);
        await this.guardLockedConnections(who, mapId, solarSystemId);
        await this.hide(events, next, current);
        await renumberBookmarks(this.ports, events, mapId);
        return next;
      }
      await this.ports.systems.update(next, { written });
      if (patch.position && changes(current, { position: patch.position }))
        await this.ports.systems.setByHand(mapId, [solarSystemId], true);
      events.add('system.updated', next, current);
      // A new home turns the chain around it: wormholes may lead out of other systems now.
      if (next.status !== current.status) await renumberBookmarks(this.ports, events, mapId);
      return next;
    });
  }

  /** Batch move after a drag. Every system must be visible and unlocked. */
  async move(actor: Actor | null, mapId: string, request: MoveSystemsRequest): Promise<void> {
    const who = await this.authorizeEdit(actor, mapId);
    await this.write(who, mapId, async (events) => {
      const now = this.ports.clock.now();
      for (const { solarSystemId, x, y } of request.positions) {
        const current = await this.visibleSystem(mapId, solarSystemId);
        if (current.position.x === x && current.position.y === y) continue;
        if (current.locked) throw new ConflictError('A locked system cannot be moved', { solarSystemId });
        const next = { ...current, position: { x, y }, updatedAt: now };
        await this.ports.systems.update(next);
        events.add('system.updated', next, current);
      }
      // Dragged there: the map never moves them by itself.
      await this.ports.systems.setByHand(
        mapId,
        request.positions.map((p) => p.solarSystemId),
        true,
      );
    });
  }

  /**
   * Puts the chain back in order, map managers only: hides every system off the wormhole chain
   * (`wormholeChain`: trips through known space by cyno, bridge or gate that tracking or a sync
   * brought along), locked ones included, and lays the chain out again from home with the map's
   * placement rule, each system beside the one it hangs off, as if every system had been added
   * in order. Home, other roots and locked systems keep their spots. A system an active ping
   * points at stays. Without `apply` it only says what it would do.
   */
  async tidy(actor: Actor | null, mapId: string, apply: boolean): Promise<TidyChainDto> {
    const who = await this.authorize(actor, mapId, 'manager');
    if ((await this.ports.maps.findById(mapId))?.kind === 'composite')
      throw new ConflictError('This map merges other maps; tidy each of them');
    const plan = async () => {
      const visible = (await this.ports.systems.list(mapId)).filter((s) => s.visible);
      const connections = await this.ports.connections.list(mapId);
      const chain = wormholeChain(visible, connections);
      const pinged = new Set(((await this.ports.pings?.list(mapId)) ?? []).map((p) => p.solarSystemId));
      const off = visible.filter((s) => !chain.has(s.solarSystemId));
      const hide = off.filter((s) => !pinged.has(s.solarSystemId));
      const kept = off.filter((s) => pinged.has(s.solarSystemId));
      const staying = visible.filter((s) => !hide.includes(s));
      const ids = new Set(staying.map((s) => s.solarSystemId));
      const links = connections.filter((c) => ids.has(c.source) && ids.has(c.target));
      const locked = new Set(staying.filter((x) => x.locked).map((x) => x.solarSystemId));
      return { hide, kept, staying, links, positions: layOutChain(staying, links, locked) };
    };
    const { hide, kept, staying, positions } = await plan();
    const moving = staying.filter((s) => {
      const p = positions.get(s.solarSystemId);
      return p && (p.x !== s.position.x || p.y !== s.position.y);
    });
    const result: TidyChainDto = {
      hidden: hide.map((s) => s.solarSystemId),
      kept: kept.map((s) => s.solarSystemId),
      moved: moving.length,
    };
    if (!apply || (hide.length === 0 && moving.length === 0)) return result;
    await this.write(who, mapId, async (events) => {
      const now = this.ports.clock.now();
      for (const system of hide) {
        await this.hide(events, { ...system, visible: false, locked: false, updatedAt: now }, system);
      }
      for (const system of moving) {
        const next = { ...system, position: positions.get(system.solarSystemId)!, updatedAt: now };
        await this.ports.systems.update(next);
        events.add('system.updated', next, system);
      }
      // Laid out by the rule now, dragged ones included.
      await this.ports.systems.setByHand(
        mapId,
        moving.map((s) => s.solarSystemId),
        false,
      );
      if (hide.length > 0) await renumberBookmarks(this.ports, events, mapId);
    });
    return result;
  }

  /** Hides the system, keeping its intel. Locked systems stay. */
  async remove(actor: Actor | null, mapId: string, solarSystemId: number): Promise<void> {
    const who = await this.authorizeEdit(actor, mapId);
    await this.write(who, mapId, async (events) => {
      const current = await this.visibleSystem(mapId, solarSystemId);
      if (current.locked) throw new ConflictError('The system is locked');
      await guardPinged(this.ports.pings, mapId, solarSystemId);
      await this.guardLockedConnections(who, mapId, solarSystemId);
      await this.hide(events, { ...current, visible: false, updatedAt: this.ports.clock.now() }, current);
      await renumberBookmarks(this.ports, events, mapId);
    });
  }

  /**
   * Hiding a system removes its connections; a locked one may only go when a map manager hides
   * it, and never by a process acting on its own.
   */
  private async guardLockedConnections(who: Actor, mapId: string, solarSystemId: number): Promise<void> {
    const connections = await this.ports.connections.listForSystem(mapId, solarSystemId);
    if (!connections.some((c) => c.locked)) return;
    if (who.kind === 'system') throw new ConflictError('A locked connection leads to the system');
    if (!hasMapRole(await this.ports.access.roleOf(who, mapId), 'manager'))
      throw new ForbiddenError('A locked connection leads to the system; a map manager can remove it');
  }

  /**
   * `before`: the system as it was shown, kept as the removed snapshot (an undo takes the custom
   * label back from it). The custom label goes with the system: added again later, it has none.
   */
  private async hide(events: EventBatch, system: MapSystem, before: MapSystem): Promise<void> {
    const hidden = { ...system, visible: false, customLabel: null };
    await this.ports.systems.update(hidden);
    for (const connection of await this.ports.connections.listForSystem(system.mapId, system.solarSystemId)) {
      // Gone with its system (removed here, or deleted on a synced Wanderer map): maps merging
      // this one drop their older copies of it too, as for any removed connection.
      await this.ports.stamps.putTombstone(
        system.mapId,
        'connection',
        pairKey(connection.source, connection.target),
        this.ports.clock.now(),
      );
      await removeConnection(this.ports, events, connection);
    }
    events.add('system.removed', { solarSystemId: system.solarSystemId }, before);
  }

  /** Makes a hidden system visible again and publishes it with the intel it kept. */
  private async restore(events: EventBatch, hidden: MapSystem, before: MapSystem): Promise<MapSystem> {
    const system: MapSystem = { ...hidden, visible: true, updatedAt: this.ports.clock.now() };
    await this.ports.systems.update(system);
    events.add('system.added', system, before);
    for (const signature of await this.ports.signatures.listForSystem(system.mapId, system.solarSystemId)) {
      events.add('signature.added', signature);
    }
    return system;
  }

  private async checkLabels(mapId: string, labelIds: string[]): Promise<void> {
    const map = await this.ports.maps.findById(mapId);
    const known = new Set(map?.labels.map((l) => l.id));
    const unknown = labelIds.filter((id) => !known.has(id));
    if (unknown.length > 0) throw new ValidationError('Unknown tag', { labelIds: unknown });
  }

  private async checkSystemLabels(mapId: string, systemLabelIds: string[]): Promise<void> {
    const map = await this.ports.maps.findById(mapId);
    const known = new Set(map?.systemLabels.map((l) => l.id));
    const unknown = systemLabelIds.filter((id) => !known.has(id));
    if (unknown.length > 0) throw new ValidationError('Unknown label', { systemLabelIds: unknown });
  }
}

/**
 * Deletes a connection and unlinks the signatures pointing at it. Signatures in hidden systems
 * change silently, so nothing is published about them. Its passages are set aside, and the
 * removed snapshot names the signatures that led through it, so a revert puts all of it back.
 */
export async function removeConnection(
  ports: MappingPorts,
  events: EventBatch,
  connection: Connection,
): Promise<void> {
  const now = ports.clock.now();
  await ports.passages.setAside(connection.mapId, connection.id, now);
  await ports.connections.delete(connection.mapId, connection.id);
  const linked: string[] = [];
  for (const solarSystemId of [connection.source, connection.target]) {
    const system = await ports.systems.find(connection.mapId, solarSystemId);
    for (const signature of await ports.signatures.listForSystem(connection.mapId, solarSystemId)) {
      if (signature.connectionId !== connection.id) continue;
      linked.push(signature.id);
      const next = { ...signature, connectionId: null, updatedAt: now };
      await ports.signatures.update(next);
      if (system?.visible) events.add('signature.updated', next, signature);
    }
  }
  const before: RemovedConnection = {
    ...connection,
    // The history leaves record times out of snapshots; when it was drawn counts for its lifetime.
    addedAt: connection.createdAt,
    ...(linked.length > 0 ? { signatureIds: linked } : {}),
  };
  events.add('connection.removed', { id: connection.id }, before);
}

/**
 * A removed connection as its history keeps it: when it was drawn (`addedAt`) and the signatures
 * that led through it.
 */
export type RemovedConnection = Connection & { addedAt: number; signatureIds?: string[] };
