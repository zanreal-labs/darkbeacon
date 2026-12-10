import type { Kysely } from 'kysely';
import { col } from '../../src/portable.js';

/**
 * A signature's tombstone keeps which signature went (`signature_id`) and who had written it
 * (`created_by`, JSON `AuthorDto`), so putting removed signatures back (an undo) takes the id and
 * the author from what this map removed instead of from the request. Nullable columns: tombstones
 * from before, of connections and of removals that record neither, have none, and a server still
 * on the code before reads and writes the table as it did.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  // SQLite adds one column per ALTER TABLE.
  await db.schema.alterTable('map_tombstones').addColumn('signature_id', col.id).execute();
  await db.schema.alterTable('map_tombstones').addColumn('created_by', col.json).execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('map_tombstones').dropColumn('created_by').execute();
  await db.schema.alterTable('map_tombstones').dropColumn('signature_id').execute();
}
