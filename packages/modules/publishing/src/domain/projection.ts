import type { DomainEvent } from '@darkbeacon/core';
import {
  isMergeEvent,
  type CharacterPresenceDto,
  type ConnectionDto,
  type MapExitDto,
  type MapSystemDto,
  type PublicSnapshotDto,
  type ShareScope,
  type SignatureDto,
} from '@darkbeacon/shared';

/**
 * What leaves the server for a public view. Everything is a whitelist: a field or event that is
 * not named here is never sent, and a field a scope does not share is blanked to its neutral
 * value (empty notes, `unknown` status, no bookmark label) so the DTO keeps its shape and the map
 * canvas renders it as it renders any map, but the value never leaves. Fields belong to the same
 * scopes as in shares between maps (sharing's `FIELD_SCOPES`); what sharing keeps on its map
 * (label assignments, the owning account) never leaves, nor do locks (shared between maps only, so
 * a merged map honours them). A map that merges others publishes its own objects only: the
 * snapshot is read from its own rows, and the merged view's events never pass (`fromShares`).
 */
export type Scopes = ReadonlySet<ShareScope>;

export const has = (scopes: Scopes, scope: ShareScope) => scopes.has(scope);

export function projectSystem(system: MapSystemDto, scopes: Scopes): MapSystemDto {
  const intel = has(scopes, 'intel');
  return {
    mapId: system.mapId,
    solarSystemId: system.solarSystemId,
    position: system.position,
    customName: intel ? system.customName : null,
    temporaryName: has(scopes, 'labels') ? system.temporaryName : null,
    tag: intel ? system.tag : null,
    status: intel ? system.status : 'unknown',
    description: intel ? system.description : '',
    labelIds: [],
    systemLabelIds: has(scopes, 'labels') ? system.systemLabelIds : [],
    customLabel: has(scopes, 'labels') ? system.customLabel : null,
    locked: false,
    visible: system.visible,
    createdAt: system.createdAt,
    updatedAt: system.updatedAt,
  };
}

export function projectConnection(connection: ConnectionDto, scopes: Scopes): ConnectionDto {
  const status = has(scopes, 'connectionStatus');
  return {
    id: connection.id,
    mapId: connection.mapId,
    source: connection.source,
    target: connection.target,
    type: connection.type,
    timeStatus: status ? connection.timeStatus : 'normal',
    massStatus: status ? connection.massStatus : 'fresh',
    shipSize: status ? connection.shipSize : 'large',
    massSaved: status ? connection.massSaved : false,
    dangerous: status ? connection.dangerous : false,
    bubbled: status ? connection.bubbled : 'none',
    eolAt: status ? connection.eolAt : null,
    ...(status && connection.massStatusAt !== undefined ? { massStatusAt: connection.massStatusAt } : {}),
    // The lifetime mark is connection status; the note is intel; the lock stays on its map.
    ...(status && connection.lifetime ? { lifetime: connection.lifetime } : {}),
    ...(has(scopes, 'intel') && connection.note ? { note: connection.note } : {}),
    createdAt: connection.createdAt,
    updatedAt: connection.updatedAt,
  };
}

/**
 * Shared only with `signatures`, notes, temporary name, destination, bubble, lifetime and mass
 * included (as in shares between maps). Who added or changed a signature is the map's own.
 */
export function projectSignature(signature: SignatureDto): SignatureDto {
  return {
    id: signature.id,
    mapId: signature.mapId,
    solarSystemId: signature.solarSystemId,
    eveId: signature.eveId,
    group: signature.group,
    type: signature.type,
    name: signature.name,
    description: signature.description,
    connectionId: signature.connectionId,
    ...(signature.kind ? { kind: signature.kind } : {}),
    ...(signature.custom ? { custom: signature.custom } : {}),
    createdAt: signature.createdAt,
    updatedAt: signature.updatedAt,
    tempName: signature.tempName ?? null,
    destination: signature.destination ?? null,
    timeStatus: signature.timeStatus ?? null,
    massStatus: signature.massStatus ?? null,
    bubbled: signature.bubbled ?? false,
  };
}

export function projectCharacter(character: CharacterPresenceDto): CharacterPresenceDto {
  return {
    characterId: character.characterId,
    // The account behind a character stays private; the field keeps its shape.
    accountId: 'public',
    name: character.name,
    solarSystemId: character.solarSystemId,
    shipTypeId: character.shipTypeId,
    shipName: character.shipName,
    online: character.online,
    updatedAt: character.updatedAt,
  };
}

/** Exits are topology; the distances to the map's own hubs (where the group stages) are intel. */
export function projectExit(exit: MapExitDto, scopes: Scopes): MapExitDto {
  if (has(scopes, 'intel')) return exit;
  const hubs = exit.hubs.filter((h) => h.kind === 'trade' || h.kind === 'staging');
  // `hubs` is nearest first, so the nearest shared hub is the first one left.
  return { ...exit, hubs, nearest: hubs[0] ?? null };
}

const asArray = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);

/** A map snapshot (as the realtime providers build it) cut down to what the scopes share. */
export function projectSnapshot(data: Record<string, unknown>, scopes: Scopes): PublicSnapshotDto {
  const systems = asArray<MapSystemDto>(data.systems).map((s) => projectSystem(s, scopes));
  const snapshot: PublicSnapshotDto = {
    systems,
    connections: asArray<ConnectionDto>(data.connections).map((c) => projectConnection(c, scopes)),
  };
  if (Array.isArray(data.exits))
    snapshot.exits = asArray<MapExitDto>(data.exits).map((e) => projectExit(e, scopes));
  if (has(scopes, 'signatures') && Array.isArray(data.signatures))
    snapshot.signatures = asArray<SignatureDto>(data.signatures).map(projectSignature);
  if (has(scopes, 'characters') && Array.isArray(data.characters))
    snapshot.characters = asArray<CharacterPresenceDto>(data.characters).map(projectCharacter);
  return snapshot;
}

/** The actor public viewers see on every event: nobody in particular. */
export const PUBLIC_EVENT_ACTOR = { kind: 'system' as const, id: 'darkbeacon' };

/** Events about a map's objects. */
const OBJECT_EVENTS = /^(system|connection|signature|character)\./;

/**
 * An event of a merged map's view rather than of its own rows: written by the merge (`sharing`,
 * `sharing-copy`), or a merged object (it carries a provenance, as a move on the merged layout
 * does). Merged objects mix in what came in through shares, so a public link never passes them;
 * the map's own rows have events of their own.
 */
export function fromShares(event: Pick<DomainEvent, 'type' | 'actor' | 'data'>): boolean {
  if (!OBJECT_EVENTS.test(event.type)) return false;
  if (isMergeEvent(event)) return true;
  const data = event.data as { provenance?: unknown } | null;
  return typeof data === 'object' && data !== null && data.provenance !== undefined;
}

/**
 * A map event as a public viewer receives it on `stream`, or null when the scopes do not share
 * it. Unknown event types are never forwarded, nor are a merged map's merged objects (`fromShares`).
 */
export function projectEvent(event: DomainEvent, scopes: Scopes, stream: string): DomainEvent | null {
  if (fromShares(event)) return null;
  const forward = (data: unknown): DomainEvent => ({
    id: event.id,
    seq: event.seq,
    stream,
    type: event.type,
    occurredAt: event.occurredAt,
    actor: PUBLIC_EVENT_ACTOR,
    data,
    v: 1,
  });
  const d = event.data as Record<string, unknown>;
  switch (event.type) {
    case 'system.added':
    case 'system.updated':
      return forward(projectSystem(event.data as MapSystemDto, scopes));
    case 'system.removed':
      return forward({ solarSystemId: d.solarSystemId });
    case 'connection.added':
    case 'connection.updated':
      return forward(projectConnection(event.data as ConnectionDto, scopes));
    case 'connection.removed':
      return forward({ id: d.id });
    case 'signature.added':
    case 'signature.updated':
      return has(scopes, 'signatures') ? forward(projectSignature(event.data as SignatureDto)) : null;
    case 'signature.removed':
      return has(scopes, 'signatures') ? forward({ id: d.id, solarSystemId: d.solarSystemId }) : null;
    case 'character.tracked':
      return has(scopes, 'characters') ? forward(projectCharacter(event.data as CharacterPresenceDto)) : null;
    case 'character.untracked':
    case 'character.online_changed':
    case 'character.docked_changed':
    case 'character.moved':
    case 'character.ship_changed':
      return has(scopes, 'characters') ? forward(d) : null;
    case 'kill.reported':
      // zKillboard's public killmails of a system the view shows; nothing of the map in them.
      return forward(event.data);
    case 'routes.exits_changed':
      return forward({ exits: asArray<MapExitDto>(d.exits).map((e) => projectExit(e, scopes)) });
    case 'map.removed':
      return forward({ id: d.id });
    case 'access.public_link_changed':
    case 'map.sources_changed':
      // What the link shows changed (the link itself, or the maps a merged map is built from):
      // viewers read the view again. Nothing of the settings or the sources is sent.
      return forward({});
    default:
      // character.jumped and connection.passage name ships and pilots; label definitions are
      // the map's own (assignments never leave it); settings, access, shares, pings, hubs and
      // plugin events are never public.
      return null;
  }
}
