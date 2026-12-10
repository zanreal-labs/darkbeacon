import type { Kysely } from 'kysely';
import { col } from '../../src/portable.js';

/**
 * Who asked to be told when a connection turns end of life: the accounts, as a JSON array. Each
 * of them gets it in their own bell (and as a Discord direct message with Discord linked);
 * nothing goes to a channel. One nullable column, so a server still on the code before it reads
 * and writes the table as it did. The `notify_eol` flag from before named nobody: it notifies
 * nobody and is written as off from now on.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('map_connections').addColumn('notify_eol_by', col.json).execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('map_connections').dropColumn('notify_eol_by').execute();
}
