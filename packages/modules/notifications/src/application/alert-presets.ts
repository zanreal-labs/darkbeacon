import {
  ConflictError,
  ForbiddenError,
  newId,
  NotFoundError,
  requireMapRole,
  type Actor,
  type Clock,
  type MapAccess,
  type UnitOfWork,
} from '@darkbeacon/core';
import {
  ALERT_PRESETS_MAX,
  DEFAULT_ALERT_PRESETS,
  mayPing,
  pingRefusal,
  type AlertPresetDto,
  type PingRoles,
  type SaveAlertPresetRequest,
} from '@darkbeacon/shared';
import type { AlertPresetRepository } from '../ports/alert-presets.js';

export interface AlertPresetDeps {
  presets: AlertPresetRepository;
  access: MapAccess;
  clock: Clock;
  /** Who may ping the map (its `settings.pings`); absent or null: every member. */
  pingRoles?: (mapId: string) => Promise<PingRoles | null | undefined>;
  /** Marks a map seeded and adds its defaults in one transaction. */
  uow?: UnitOfWork;
  /** True for an FC of the map, who keeps its presets as they may ping it. */
  isFc?: (actor: Actor, mapId: string) => Promise<boolean>;
}

/**
 * Ping presets: a map's ready-made alerts. Whoever may ping the map (every member unless its
 * admins chose otherwise) reads, adds, changes and removes them; the others do not see them.
 * Every map starts with `DEFAULT_ALERT_PRESETS`, added the first time its presets are read and
 * never again, so removed ones stay removed. Sending one goes through the inbox's `alert`.
 */
export class AlertPresets {
  constructor(private readonly deps: AlertPresetDeps) {}

  async list(actor: Actor | null, mapId: string): Promise<AlertPresetDto[]> {
    await this.authorize(actor, mapId);
    // Marked first, read after: a read the other way round could miss defaults another read
    // added in between.
    if (await this.deps.presets.isSeeded(mapId)) return this.deps.presets.list(mapId);
    // The marker goes in first, with the defaults in the same transaction: of two first reads at
    // once only the one that set it adds them, and the other waits for its commit to read them.
    // A map that has presets already (made before defaults existed) keeps just its own.
    const now = this.deps.clock.now();
    const seed = async (): Promise<AlertPresetDto[] | null> => {
      if (!(await this.deps.presets.markSeeded(mapId, now))) return null;
      const own = await this.deps.presets.list(mapId);
      if (own.length > 0) return own;
      const seeded = DEFAULT_ALERT_PRESETS.map((preset, i): AlertPresetDto => ({
        id: newId(),
        mapId,
        ...preset,
        createdAt: now + i,
        updatedAt: now + i,
      }));
      for (const preset of seeded) await this.deps.presets.insert(preset);
      return seeded;
    };
    const seeded = await (this.deps.uow ? this.deps.uow.transaction(seed) : seed());
    return seeded ?? this.deps.presets.list(mapId);
  }

  async create(actor: Actor | null, mapId: string, request: SaveAlertPresetRequest): Promise<AlertPresetDto> {
    await this.authorize(actor, mapId);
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
    await this.authorize(actor, mapId);
    const current = await this.deps.presets.find(mapId, presetId);
    if (!current) throw new NotFoundError('Preset');
    const preset: AlertPresetDto = { ...current, ...request, updatedAt: this.deps.clock.now() };
    await this.deps.presets.update(preset);
    return preset;
  }

  async remove(actor: Actor | null, mapId: string, presetId: string): Promise<void> {
    await this.authorize(actor, mapId);
    if (!(await this.deps.presets.find(mapId, presetId))) throw new NotFoundError('Preset');
    await this.deps.presets.remove(mapId, presetId);
  }

  /** Presets are for whoever may ping the map; someone without access learns nothing of it. */
  private async authorize(actor: Actor | null, mapId: string): Promise<void> {
    const role = await requireMapRole(this.deps.access, actor, mapId, 'viewer');
    const roles = await this.deps.pingRoles?.(mapId);
    const fc = (await this.deps.isFc?.(actor!, mapId)) ?? false;
    if (!mayPing(role, roles, 'peacetime', fc)) throw new ForbiddenError(pingRefusal(roles));
  }
}
