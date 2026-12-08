import type { Kysely } from 'kysely';
import { col } from '../../src/portable.js';

/**
 * Site checks, kept with the rest of an account's own view of a map: the system it counts from
 * (null follows the map's home) and the checks themselves as JSON. Two nullable columns and
 * nothing else, so a server still on the code before them reads and writes the table as it did
 * (its upsert leaves columns it does not name alone) while both run on one database.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  // SQLite adds one column per ALTER TABLE.
  await db.schema.alterTable('map_preferences').addColumn('home_system_id', col.eveId).execute();
  await db.schema.alterTable('map_preferences').addColumn('site_checks', col.json).execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('map_preferences').dropColumn('site_checks').execute();
  await db.schema.alterTable('map_preferences').dropColumn('home_system_id').execute();
}
