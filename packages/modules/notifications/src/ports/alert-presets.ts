import type { AlertPresetDto } from '@darkbeacon/shared';

/** A map's ping presets. */
export interface AlertPresetRepository {
  /** In the order they were made. */
  list(mapId: string): Promise<AlertPresetDto[]>;
  find(mapId: string, presetId: string): Promise<AlertPresetDto | null>;
  insert(preset: AlertPresetDto): Promise<void>;
  update(preset: AlertPresetDto): Promise<void>;
  remove(mapId: string, presetId: string): Promise<void>;
}
