import type { Kysely } from 'kysely';
import { col } from '../../src/portable.js';

/**
 * Passages of removed connections, kept aside instead of going with their connection: a revert
 * that puts the connection back (same id) brings its jumps and mass log back too. The passage
 * table keeps its cascade, so this only adds a table; rows here are forgotten with the deletions
 * (30 days) or when the map goes.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('map_removed_passages')
    .addColumn('id', col.id, (c) => c.primaryKey())
    .addColumn('map_id', col.id, (c) => c.notNull().references('maps.id').onDelete('cascade'))
    // The removed connection; no reference, the connection row is gone.
    .addColumn('connection_id', col.id, (c) => c.notNull())
    .addColumn('character_id', col.eveId)
    .addColumn('ship_type_id', col.eveId)
    .addColumn('mass', col.real)
    .addColumn('from_system', col.eveId, (c) => c.notNull())
    .addColumn('to_system', col.eveId, (c) => c.notNull())
    .addColumn('occurred_at', col.timestamp, (c) => c.notNull())
    .addColumn('event_id', col.id)
    .addColumn('source', col.text, (c) => c.notNull())
    .addColumn('mass_mode', col.text, (c) => c.notNull())
    .addColumn('higgs', col.boolean, (c) => c.notNull())
    .addColumn('entangler', col.boolean, (c) => c.notNull())
    .addColumn('note', col.text)
    .addColumn('created_by', col.id)
    .addColumn('removed_at', col.timestamp, (c) => c.notNull())
    .execute();
  await db.schema
    .createIndex('map_removed_passages_connection')
    .on('map_removed_passages')
    .columns(['map_id', 'connection_id'])
    .execute();
  await db.schema
    .createIndex('map_removed_passages_removed_at')
    .on('map_removed_passages')
    .column('removed_at')
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('map_removed_passages').execute();
}
