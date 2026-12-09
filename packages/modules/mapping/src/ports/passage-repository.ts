import type { Passage } from '../domain/map.js';

/**
 * Ships recorded going through connections. Passages go with their connection; a removal sets
 * them aside first (`setAside`), so putting the connection back with its id brings them back.
 */
export interface PassageRepository {
  /**
   * False when a passage from the same jump event exists already; nothing is inserted then.
   * Passages logged by hand have no event (`eventId` null).
   */
  insert(mapId: string, passage: Passage, eventId: string | null): Promise<boolean>;
  findById(mapId: string, id: string): Promise<Passage | null>;
  update(mapId: string, passage: Passage): Promise<void>;
  delete(mapId: string, id: string): Promise<void>;
  /** Passages of every connection on the map, oldest first. */
  listForMap(mapId: string): Promise<Passage[]>;
  /** Passages of one connection, newest first. */
  listForConnection(mapId: string, connectionId: string): Promise<Passage[]>;
  /** Keeps the connection's passages aside before it is deleted; returns how many. */
  setAside(mapId: string, connectionId: string, at: number): Promise<number>;
  /** Puts the passages set aside for the connection back (it is there again); returns how many. */
  bringBack(mapId: string, connectionId: string): Promise<number>;
  /** Forgets passages set aside before `before`; returns how many. */
  pruneSetAside(before: number): Promise<number>;
}

/** Names of EVE characters (pilots of tracked jumps), as far as this instance knows them. */
export interface PilotDirectory {
  names(characterIds: readonly number[]): Promise<Map<number, string>>;
}
