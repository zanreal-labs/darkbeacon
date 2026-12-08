import { ForbiddenError, requireMapRole, type Actor, type Clock, type MapAccess } from '@darkbeacon/core';
import { isMapFc, type AddMapFcRequest, type MapFcDto, type MapFcSubjectKind } from '@darkbeacon/shared';
import type { MapFcRepository } from '../ports/map-fcs.js';

export interface MapFcDeps {
  fcs: MapFcRepository;
  access: MapAccess;
  clock: Clock;
  /** The EVE characters of an account (an FC may be named by one of them). */
  charactersOf(accountId: string): Promise<number[]>;
}

/**
 * A map's FCs: its admins name characters or accounts, who then may ping the map whatever their
 * map role (unless pings are kept for admins only) and lead the pings they send (FC). Everyone on
 * the map sees who they are.
 */
export class MapFcs {
  constructor(private readonly deps: MapFcDeps) {}

  async list(actor: Actor | null, mapId: string): Promise<MapFcDto[]> {
    await requireMapRole(this.deps.access, actor, mapId, 'viewer');
    return this.deps.fcs.list(mapId);
  }

  async add(actor: Actor | null, mapId: string, request: AddMapFcRequest): Promise<MapFcDto> {
    await this.admin(actor, mapId);
    const fc: MapFcDto = { mapId, ...request, addedAt: this.deps.clock.now() };
    await this.deps.fcs.add(fc);
    return fc;
  }

  async remove(
    actor: Actor | null,
    mapId: string,
    subjectKind: MapFcSubjectKind,
    subjectId: string,
  ): Promise<void> {
    await this.admin(actor, mapId);
    await this.deps.fcs.remove(mapId, subjectKind, subjectId);
  }

  /** True when the actor is an FC of the map: their account, or one of their characters. */
  async isFc(actor: Actor, mapId: string): Promise<boolean> {
    if (actor.kind !== 'account') return false;
    const fcs = await this.deps.fcs.list(mapId);
    if (fcs.length === 0) return false;
    return isMapFc(fcs, { accountId: actor.id, characterIds: await this.deps.charactersOf(actor.id) });
  }

  private async admin(actor: Actor | null, mapId: string): Promise<void> {
    const role = await requireMapRole(this.deps.access, actor, mapId, 'viewer');
    if (role !== 'admin') throw new ForbiddenError("Only the map's admins name its FCs");
  }
}
