import type { Kysely } from 'kysely';
import { col } from '../../src/portable.js';

/**
 * Connections gain "notify when EOL": the map's notifications say when this one turns end of life.
 * One column defaulting to off, so every connection starts unflagged and a server still on the
 * code before it reads and writes the table as it did (its updates leave columns it does not name
 * alone) while both run on one database.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('map_connections')
    .addColumn('notify_eol', col.boolean, (c) => c.notNull().defaultTo(0))
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('map_connections').dropColumn('notify_eol').execute();
}
