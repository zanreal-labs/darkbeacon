import { bool, json, type Database } from '@darkbeacon/db';
import type { AlertPresetRepository } from '@darkbeacon/notifications';
import { hasPingFields, type AlertLevel, type AlertPresetDto, type PingFields } from '@darkbeacon/shared';

interface PresetTables {
  notification_alert_preset: {
    id: string;
    map_id: string;
    title: string;
    message: string;
    level: string;
    requires_system: number;
    /** JSON (`PingFields`); null without details. */
    fields: string | null;
    created_at: number | string;
    updated_at: number | string;
  };
  notification_alert_preset_seed: { map_id: string; seeded_at: number };
}

type Row = PresetTables['notification_alert_preset'];

const toDto = (r: Row): AlertPresetDto => ({
  id: r.id,
  mapId: r.map_id,
  title: r.title,
  message: r.message,
  level: r.level as AlertLevel,
  requiresSystem: bool.decode(r.requires_system),
  ...fieldsOf(r.fields),
  createdAt: Number(r.created_at),
  updatedAt: Number(r.updated_at),
});

function fieldsOf(text: string | null): { fields?: PingFields } {
  const fields = json.decode<PingFields>(text);
  return hasPingFields(fields) ? { fields } : {};
}

const encodeFields = (fields: PingFields | undefined) => (hasPingFields(fields) ? json.encode(fields) : null);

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
        fields: encodeFields(p.fields),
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
        fields: encodeFields(p.fields),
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

  async isSeeded(mapId: string): Promise<boolean> {
    const row = await this.db
      .selectFrom('notification_alert_preset_seed')
      .select('map_id')
      .where('map_id', '=', mapId)
      .executeTakeFirst();
    return row !== undefined;
  }

  async markSeeded(mapId: string, at: number): Promise<boolean> {
    const row = await this.db
      .insertInto('notification_alert_preset_seed')
      .values({ map_id: mapId, seeded_at: at })
      .onConflict((oc) => oc.column('map_id').doNothing())
      .returning('map_id')
      .executeTakeFirst();
    return row !== undefined;
  }
}
