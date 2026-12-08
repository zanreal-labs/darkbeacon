import type { MapFcDto, MapFcSubjectKind } from '@darkbeacon/shared';

/** A map's FCs. */
export interface MapFcRepository {
  /** By name. */
  list(mapId: string): Promise<MapFcDto[]>;
  /** Adds one, or renames it when it is there. */
  add(fc: MapFcDto): Promise<void>;
  remove(mapId: string, subjectKind: MapFcSubjectKind, subjectId: string): Promise<void>;
}
