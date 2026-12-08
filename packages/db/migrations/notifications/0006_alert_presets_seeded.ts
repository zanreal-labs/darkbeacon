import type { Kysely } from 'kysely';
import { col } from '../../src/portable.js';

/**
 * The maps that were given the default ping presets: one row each, written the first time a
 * map's presets are read, so presets someone removed never come back. A new table only, so the
 * code before it runs on the same database during a blue/green switch.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('notification_alert_preset_seed')
    .addColumn('map_id', col.id, (c) => c.primaryKey())
    .addColumn('seeded_at', col.timestamp, (c) => c.notNull())
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('notification_alert_preset_seed').execute();
}
