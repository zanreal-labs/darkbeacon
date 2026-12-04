import type { Kysely } from 'kysely';
import { col } from '../../src/portable.js';

/**
 * What the bell last said about each structure read from EVE (`StructureTrouble`, null once it
 * was fine again), so a trouble is announced once when it starts or gets worse, not at every check.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('routing_structure_alerts')
    .addColumn('structure_id', col.eveId, (c) => c.primaryKey())
    .addColumn('trouble', col.text)
    .addColumn('at', col.timestamp, (c) => c.notNull())
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('routing_structure_alerts').execute();
}
