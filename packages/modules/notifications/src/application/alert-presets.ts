import {
  ConflictError,
  newId,
  NotFoundError,
  requireMapRole,
  type Actor,
  type Clock,
  type MapAccess,
} from '@darkbeacon/core';
import { ALERT_PRESETS_MAX, type AlertPresetDto, type SaveAlertPresetRequest } from '@darkbeacon/shared';
import type { AlertPresetRepository } from '../ports/alert-presets.js';

export interface AlertPresetDeps {
  presets: AlertPresetRepository;
  access: MapAccess;
  clock: Clock;
}

/**
 * Ping presets: a map's ready-made alerts. Whoever may send an alert to the map (a member) reads,
 * adds, changes and removes them, as members keep the map's systems and signatures; viewers,
 * who cannot alert, do not see them. Sending one goes through the inbox's `alert` like any other.
 */
export class AlertPresets {
  constructor(private readonly deps: AlertPresetDeps) {}

  async list(actor: Actor | null, mapId: string): Promise<AlertPresetDto[]> {
    await requireMapRole(this.deps.access, actor, mapId, 'member');
    return this.deps.presets.list(mapId);
  }

  async create(actor: Actor | null, mapId: string, request: SaveAlertPresetRequest): Promise<AlertPresetDto> {
    await requireMapRole(this.deps.access, actor, mapId, 'member');
    if ((await this.deps.presets.list(mapId)).length >= ALERT_PRESETS_MAX)
      throw new ConflictError(`A map keeps at most ${ALERT_PRESETS_MAX} presets`);
    const now = this.deps.clock.now();
    const preset: AlertPresetDto = { id: newId(), mapId, ...request, createdAt: now, updatedAt: now };
    await this.deps.presets.insert(preset);
    return preset;
  }

  async update(
    actor: Actor | null,
    mapId: string,
    presetId: string,
    request: SaveAlertPresetRequest,
  ): Promise<AlertPresetDto> {
    await requireMapRole(this.deps.access, actor, mapId, 'member');
    const current = await this.deps.presets.find(mapId, presetId);
    if (!current) throw new NotFoundError('Preset');
    const preset: AlertPresetDto = { ...current, ...request, updatedAt: this.deps.clock.now() };
    await this.deps.presets.update(preset);
    return preset;
  }

  async remove(actor: Actor | null, mapId: string, presetId: string): Promise<void> {
    await requireMapRole(this.deps.access, actor, mapId, 'member');
    if (!(await this.deps.presets.find(mapId, presetId))) throw new NotFoundError('Preset');
    await this.deps.presets.remove(mapId, presetId);
  }
}
