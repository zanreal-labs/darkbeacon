import type { Kysely } from 'kysely';
import { col } from '../../src/portable.js';

/**
 * Whether an import created what it links to (`created`) or found it on the map (`native`): an
 * import only ever removes what it created. One nullable column, so links written before it read
 * as unknown (null), which an import never removes, and a server still on the code before it
 * keeps working on the same database (its upsert leaves the column alone).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('import_link').addColumn('origin', col.text).execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('import_link').dropColumn('origin').execute();
}
