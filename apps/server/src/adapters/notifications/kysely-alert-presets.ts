import { bool, type Database } from '@darkbeacon/db';
import type { AlertPresetRepository } from '@darkbeacon/notifications';
import type { AlertLevel, AlertPresetDto } from '@darkbeacon/shared';

interface PresetTables {
  notification_alert_preset: {
    id: string;
    map_id: string;
    title: string;
    message: string;
    level: string;
    requires_system: number;
    created_at: number | string;
    updated_at: number | string;
  };
}

type Row = PresetTables['notification_alert_preset'];

const toDto = (r: Row): AlertPresetDto => ({
  id: r.id,
  mapId: r.map_id,
  title: r.title,
  message: r.message,
  level: r.level as AlertLevel,
  requiresSystem: bool.decode(r.requires_system),
  createdAt: Number(r.created_at),
  updatedAt: Number(r.updated_at),
});

/** Rows of `notification_alert_preset`: a map's ping presets. */
export class KyselyAlertPresetRepository implements AlertPresetRepository {
  constructor(private readonly database: Database) {}

  private get db() {
    return this.database.db<PresetTables>();
  }

  async list(mapId: string): Promise<AlertPresetDto[]> {
    const rows = await this.db
      .selectFrom('notification_alert_preset')
      .selectAll()
      .where('map_id', '=', mapId)
      .orderBy('created_at')
      .orderBy('id')
      .execute();
    return rows.map(toDto);
  }

  async find(mapId: string, presetId: string): Promise<AlertPresetDto | null> {
    const row = await this.db
      .selectFrom('notification_alert_preset')
      .selectAll()
      .where('map_id', '=', mapId)
      .where('id', '=', presetId)
      .executeTakeFirst();
    return row ? toDto(row) : null;
  }

  async insert(p: AlertPresetDto): Promise<void> {
    await this.db
      .insertInto('notification_alert_preset')
      .values({
        id: p.id,
        map_id: p.mapId,
        title: p.title,
        message: p.message,
        level: p.level,
        requires_system: bool.encode(p.requiresSystem),
        created_at: p.createdAt,
        updated_at: p.updatedAt,
      })
      .execute();
  }

  async update(p: AlertPresetDto): Promise<void> {
    await this.db
      .updateTable('notification_alert_preset')
      .set({
        title: p.title,
        message: p.message,
        level: p.level,
        requires_system: bool.encode(p.requiresSystem),
        updated_at: p.updatedAt,
      })
      .where('map_id', '=', p.mapId)
      .where('id', '=', p.id)
      .execute();
  }

  async remove(mapId: string, presetId: string): Promise<void> {
    await this.db
      .deleteFrom('notification_alert_preset')
      .where('map_id', '=', mapId)
      .where('id', '=', presetId)
      .execute();
  }
}
