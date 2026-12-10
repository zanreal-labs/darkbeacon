import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
  hasMapRole,
  newId,
  type Actor,
} from '@darkbeacon/core';
import type { AddConnectionRequest, UpdateConnectionRequest } from '@darkbeacon/shared';
import type { Connection, Signature } from '../domain/map.js';
import { changes, compactConnection, defaultShipSize, defined } from '../domain/rules.js';
import { pairKey, signatureKey } from '../domain/stamps.js';
import { MappingUseCases, type EventBatch, type MappingPorts, type UpdateOptions } from './base.js';
import { renumberBookmarks } from './bookmark-numbers.js';
import { removeConnection } from './systems.js';

/** A removed connection as its history keeps it (the audit's removed snapshot), with its id. */
export type RestoredConnection = Pick<Connection, 'id' | 'source' | 'target'> &
  Partial<Omit<Connection, 'id' | 'mapId' | 'source' | 'target'>> & {
    /** The signatures that led through it when it was removed. */
    signatureIds?: readonly string[];
  };

export class ConnectionUseCases extends MappingUseCases {
  /**
   * Connects two visible systems. Returns the existing connection when they are already linked
   * (in either direction), so auto-mapping can call it blindly.
   */
  async add(actor: Actor | null, mapId: string, request: AddConnectionRequest): Promise<Connection> {
    const who = await this.authorizeEdit(actor, mapId);
    if (request.source === request.target) throw new ValidationError('A system cannot connect to itself');
    return this.write(who, mapId, async (events) => {
      await this.visibleSystem(mapId, request.source);
      await this.visibleSystem(mapId, request.target);
      const existing = await this.ports.connections.findBetween(mapId, request.source, request.target);
      if (existing) return existing;

      const { universe } = this.ports;
      const type =
        request.type ?? (universe.gateLinked(request.source, request.target) ? 'gate' : 'wormhole');
      const now = this.ports.clock.now();
      const connection: Connection = {
        id: newId(),
        mapId,
        source: request.source,
        target: request.target,
        type,
        timeStatus: 'normal',
        massStatus: 'fresh',
        shipSize: defaultShipSize(
          type,
          universe.getSystem(request.source),
          universe.getSystem(request.target),
        ),
        massSaved: false,
        dangerous: false,
        bubbled: 'none',
        eolAt: null,
        massStatusAt: null,
        bookmarkNumber: null,
        bookmarkParent: null,
        createdAt: now,
        updatedAt: now,
      };
      if (!(await this.ports.connections.insert(connection))) {
        // Another request connected the pair since `findBetween`.
        const raced = await this.ports.connections.findBetween(mapId, request.source, request.target);
        if (raced) return raced;
        throw new ConflictError('The connection changed meanwhile, try again');
      }
      events.add('connection.added', connection);
      // A new wormhole takes the lowest free number among the wormholes out of its parent.
      const numbered = await renumberBookmarks(this.ports, events, mapId);
      return numbered.get(connection.id) ?? connection;
    });
  }

  /**
   * Time, mass, size, type, mass-saved, dangerous, bubbled, note, lifetime mark, lock, and the
   * caller's own Notify when EOL (`notifyEol` adds them to `notifyEolBy` or takes them off). Marking
   * EOL stamps `eolAt`; setting the mass status stamps `massStatusAt`, from when mass estimates
   * count passages; a lifetime mark is stamped with the time it was set. Only managers lock,
   * unlock and change locked connections; processes (auto-mapping) never change a locked one.
   */
  async update(
    actor: Actor | null,
    mapId: string,
    connectionId: string,
    request: UpdateConnectionRequest,
    options: UpdateOptions = {},
  ): Promise<Connection> {
    const who = await this.authorizeEdit(actor, mapId);
    return this.write(who, mapId, async (events) => {
      const current = await this.load(mapId, connectionId);
      const now = this.ports.clock.now();
      const given = defined(request);
      const written = (options.written ?? []).filter((field) => field in given);
      const { lifetime, notifyEol, ...rest } = given;
      const patch: Partial<Connection> = { ...rest };
      if (notifyEol !== undefined) {
        // Personal: whoever sets it is told (bell, Discord direct message), nobody else.
        if (who.kind !== 'account') throw new ValidationError('Only a pilot signed in can be notified');
        const by = current.notifyEolBy ?? [];
        if (notifyEol && !by.includes(who.id)) patch.notifyEolBy = [...by, who.id];
        if (!notifyEol && by.includes(who.id)) patch.notifyEolBy = by.filter((id) => id !== who.id);
      }
      if (lifetime !== undefined && lifetime !== (current.lifetime?.mark ?? null))
        patch.lifetime = lifetime === null ? null : { mark: lifetime, at: now };
      if (patch.locked === false && !current.locked) delete patch.locked;
      if (patch.note === '' && !current.note) delete patch.note;
      if (patch.rolling === false && !current.rolling) delete patch.rolling;
      if (!changes(current, patch) && written.length === 0) return current;
      await this.guardLock(who, mapId, current, patch.locked);
      const next: Connection = compactConnection({ ...current, ...patch, updatedAt: now });
      if (patch.timeStatus) next.eolAt = patch.timeStatus === 'eol' ? (current.eolAt ?? now) : null;
      if (patch.massStatus && patch.massStatus !== current.massStatus) next.massStatusAt = now;
      await this.ports.connections.update(next, { written });
      events.add('connection.updated', next, current);
      // Only wormholes are numbered.
      if (next.type !== current.type) {
        const numbered = await renumberBookmarks(this.ports, events, mapId);
        return numbered.get(next.id) ?? next;
      }
      return next;
    });
  }

  /**
   * `withSignatures`: the signatures leading through it are removed too (the hole is gone, so are
   * its signatures), and a temporary name they gave a system is cleared; otherwise they are only
   * unlinked.
   */
  async remove(
    actor: Actor | null,
    mapId: string,
    connectionId: string,
    options: { withSignatures?: boolean } = {},
  ): Promise<void> {
    const who = await this.authorizeEdit(actor, mapId);
    await this.write(who, mapId, async (events) => {
      const connection = await this.load(mapId, connectionId);
      await this.guardLock(who, mapId, connection, undefined);
      const now = this.ports.clock.now();
      // A deliberate removal (the hole closed): maps merging this one drop older copies too.
      await this.ports.stamps.putTombstone(
        mapId,
        'connection',
        pairKey(connection.source, connection.target),
        now,
      );
      if (options.withSignatures) await removeLinkedSignatures(this.ports, events, connection, now);
      await removeConnection(this.ports, events, connection);
      // Siblings keep their numbers (a gap), unless the map renumbers on close.
      await renumberBookmarks(this.ports, events, mapId);
    });
  }

  /**
   * Puts a removed connection back as its history kept it (`removed`): the same id, states,
   * lifetime mark and bookmark number, the passages set aside when it went, and the signatures
   * that led through it linked again where nothing else links them since. Refused when an end is
   * not on the map or the two systems are connected again (it never doubles a connection).
   */
  async restore(actor: Actor | null, mapId: string, removed: RestoredConnection): Promise<Connection> {
    const who = await this.authorizeEdit(actor, mapId);
    if (removed.source === removed.target) throw new ValidationError('A system cannot connect to itself');
    return this.write(who, mapId, async (events) => {
      await this.visibleSystem(mapId, removed.source);
      await this.visibleSystem(mapId, removed.target);
      if (await this.ports.connections.findById(mapId, removed.id))
        throw new ConflictError('The connection is already back');
      if (await this.ports.connections.findBetween(mapId, removed.source, removed.target))
        throw new ConflictError('Those systems are connected again');
      const { universe } = this.ports;
      const now = this.ports.clock.now();
      const type =
        removed.type ?? (universe.gateLinked(removed.source, removed.target) ? 'gate' : 'wormhole');
      const connection: Connection = compactConnection({
        id: removed.id,
        mapId,
        source: removed.source,
        target: removed.target,
        type,
        timeStatus: removed.timeStatus ?? 'normal',
        massStatus: removed.massStatus ?? 'fresh',
        shipSize:
          removed.shipSize ??
          defaultShipSize(type, universe.getSystem(removed.source), universe.getSystem(removed.target)),
        massSaved: removed.massSaved ?? false,
        dangerous: removed.dangerous ?? false,
        bubbled: removed.bubbled ?? 'none',
        eolAt: removed.eolAt ?? null,
        massStatusAt: removed.massStatusAt ?? null,
        bookmarkNumber: removed.bookmarkNumber ?? null,
        bookmarkParent: removed.bookmarkParent ?? null,
        ...(removed.locked ? { locked: true } : {}),
        ...(removed.note ? { note: removed.note } : {}),
        ...(removed.rolling ? { rolling: true } : {}),
        ...(removed.notifyEolBy?.length ? { notifyEolBy: removed.notifyEolBy } : {}),
        ...(removed.lifetime ? { lifetime: removed.lifetime } : {}),
        createdAt: Math.min(removed.createdAt ?? now, now),
        updatedAt: now,
      });
      if (!(await this.ports.connections.insert(connection)))
        throw new ConflictError('Those systems are connected again');
      events.add('connection.added', connection);
      await this.ports.passages.bringBack(mapId, connection.id);
      for (const signatureId of removed.signatureIds ?? []) {
        const signature = await this.ports.signatures.findById(mapId, signatureId);
        if (!signature || signature.connectionId) continue;
        if (signature.solarSystemId !== connection.source && signature.solarSystemId !== connection.target)
          continue;
        const next: Signature = { ...signature, connectionId: connection.id, updatedAt: now };
        await this.ports.signatures.update(next);
        events.add('signature.updated', next, signature);
      }
      // Its own number back, where the chain still numbers it from the same system.
      const number = connection.bookmarkNumber;
      const numbered = await renumberBookmarks(
        this.ports,
        events,
        mapId,
        number ? { override: new Map([[connection.id, number]]) } : {},
      );
      return numbered.get(connection.id) ?? connection;
    });
  }

  /**
   * Locking and unlocking, and changing or removing a locked connection, need a map manager;
   * processes acting on their own (auto-mapping, cleanups) leave locked connections alone.
   */
  private async guardLock(
    who: Actor,
    mapId: string,
    current: Connection,
    locked: boolean | undefined,
  ): Promise<void> {
    const toggles = locked !== undefined && locked !== (current.locked ?? false);
    if (!toggles && !current.locked) return;
    if (who.kind === 'system' && current.locked) throw new ConflictError('The connection is locked');
    if (!hasMapRole(await this.ports.access.roleOf(who, mapId), 'manager'))
      throw new ForbiddenError(
        toggles
          ? 'Only a map manager can lock or unlock a connection'
          : 'The connection is locked; a map manager can change it',
      );
  }

  private async load(mapId: string, connectionId: string): Promise<Connection> {
    const connection = await this.ports.connections.findById(mapId, connectionId);
    if (!connection) throw new NotFoundError('Connection');
    return connection;
  }
}

/**
 * `current` with `patch` applied at `now`: marking EOL stamps `eolAt` (kept when it already was),
 * leaving it clears it; a new mass status stamps `massStatusAt`.
 */
export function patchConnection(current: Connection, patch: Partial<Connection>, now: number): Connection {
  const next: Connection = { ...current, ...patch, updatedAt: now };
  if (patch.timeStatus) next.eolAt = patch.timeStatus === 'eol' ? (current.eolAt ?? now) : null;
  if (patch.massStatus && patch.massStatus !== current.massStatus) next.massStatusAt = now;
  return next;
}

/**
 * Removes the signatures that lead through `connection` (in visible systems), and clears a
 * system's temporary name when one of them gave it.
 */
export async function removeLinkedSignatures(
  ports: MappingPorts,
  events: EventBatch,
  connection: Connection,
  now: number,
): Promise<Signature[]> {
  const removed: Signature[] = [];
  for (const [here, there] of [
    [connection.source, connection.target],
    [connection.target, connection.source],
  ] as const) {
    const system = await ports.systems.find(connection.mapId, here);
    if (!system?.visible) continue;
    for (const signature of await ports.signatures.listForSystem(connection.mapId, here)) {
      if (signature.connectionId !== connection.id) continue;
      await ports.stamps.putTombstone(
        connection.mapId,
        'signature',
        signatureKey(signature.solarSystemId, signature.eveId),
        now,
      );
      await ports.signatures.delete(connection.mapId, signature.id);
      events.add('signature.removed', { id: signature.id, solarSystemId: here }, signature);
      removed.push(signature);
      if (signature.tempName) {
        const target = await ports.systems.find(connection.mapId, there);
        if (target?.visible && target.temporaryName === signature.tempName) {
          const next = { ...target, temporaryName: null, updatedAt: now };
          await ports.systems.update(next);
          events.add('system.updated', next, target);
        }
      }
    }
  }
  return removed;
}
