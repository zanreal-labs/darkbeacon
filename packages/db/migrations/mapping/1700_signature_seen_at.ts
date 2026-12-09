import type { Kysely } from 'kysely';
import { col } from '../../src/portable.js';

/**
 * Signatures gain `seen_at`: when a probe scanner paste last listed one without changing it. Such a
 * paste used to move `updated_at`, which reads as a change nobody made; now `updated_at` (and
 * `updated_by`) move only when something about the signature changes, and the sweep counts from
 * the later of the two. One nullable column, so a server still on the code before it reads and
 * writes the table as it did (its updates leave columns it does not name alone) while both run on
 * one database.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('map_signatures').addColumn('seen_at', col.timestamp).execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('map_signatures').dropColumn('seen_at').execute();
}
