import type { Kysely } from 'kysely';
import { col } from '../../src/portable.js';

/**
 * A ping's details (FC, Formup, Comms, Doctrine) as JSON, on the alert and on the presets that
 * fill them in. Nullable columns only, so the code before them runs on the same database during a
 * blue/green switch.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  // SQLite adds one column per ALTER TABLE.
  await db.schema.alterTable('notification').addColumn('fields', col.json).execute();
  await db.schema.alterTable('notification_alert_preset').addColumn('fields', col.json).execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('notification_alert_preset').dropColumn('fields').execute();
  await db.schema.alterTable('notification').dropColumn('fields').execute();
}
