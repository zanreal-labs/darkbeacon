import type { Kysely } from 'kysely';
import { col } from '../../src/portable.js';

/**
 * Pings: an alert's level (`strategic` or `peacetime`; null for what the server raises and for
 * alerts from before) and the system it is about, and the map's ping presets, kept per map in the
 * order they were made. Nullable columns and a new table only, so the code before them runs on
 * the same database during a blue/green switch.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  // SQLite adds one column per ALTER TABLE.
  await db.schema.alterTable('notification').addColumn('level', col.text).execute();
  await db.schema.alterTable('notification').addColumn('solar_system_id', col.eveId).execute();
  await db.schema
    .createTable('notification_alert_preset')
    .addColumn('id', col.id, (c) => c.primaryKey())
    .addColumn('map_id', col.id, (c) => c.notNull())
    .addColumn('title', col.text, (c) => c.notNull())
    .addColumn('message', col.text, (c) => c.notNull())
    .addColumn('level', col.text, (c) => c.notNull())
    .addColumn('requires_system', col.boolean, (c) => c.notNull())
    .addColumn('created_at', col.timestamp, (c) => c.notNull())
    .addColumn('updated_at', col.timestamp, (c) => c.notNull())
    .execute();
  await db.schema
    .createIndex('notification_alert_preset_map')
    .on('notification_alert_preset')
    .column('map_id')
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('notification_alert_preset').execute();
  await db.schema.alterTable('notification').dropColumn('solar_system_id').execute();
  await db.schema.alterTable('notification').dropColumn('level').execute();
}
