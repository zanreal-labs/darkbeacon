import type { AlertPresetDto } from '@darkbeacon/shared';

/** A map's ping presets. */
export interface AlertPresetRepository {
  /** In the order they were made. */
  list(mapId: string): Promise<AlertPresetDto[]>;
  find(mapId: string, presetId: string): Promise<AlertPresetDto | null>;
  insert(preset: AlertPresetDto): Promise<void>;
  update(preset: AlertPresetDto): Promise<void>;
  remove(mapId: string, presetId: string): Promise<void>;
  /** True once the map was given its default presets (or found to have presets of its own). */
  isSeeded(mapId: string): Promise<boolean>;
  /**
   * Marks the map as given its defaults, unless it is already (insert, nothing on a conflict).
   * True only for the call that marked it, so of two at once only one adds the defaults.
   */
  markSeeded(mapId: string, at: number): Promise<boolean>;
}
