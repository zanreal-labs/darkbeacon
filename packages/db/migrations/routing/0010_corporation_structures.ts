import type { Kysely } from 'kysely';
import { col } from '../../src/portable.js';

/**
 * My corporations' structures with their fuel, state and timers, as a character with the
 * Station_Manager role last read them (ESI `GET /corporations/{id}/structures`). A corporation's
 * rows are replaced whole at each read (about hourly); only accounts with a character in the
 * corporation read them. `status` is the structure's status as JSON (`StructureStatusDto`).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('routing_corporation_structures')
    .addColumn('corporation_id', col.eveId, (c) => c.notNull())
    .addColumn('structure_id', col.eveId, (c) => c.notNull())
    .addColumn('name', col.text, (c) => c.notNull())
    .addColumn('solar_system_id', col.eveId, (c) => c.notNull())
    .addColumn('type_id', col.eveId)
    .addColumn('owner_id', col.eveId, (c) => c.notNull())
    .addColumn('status', col.json, (c) => c.notNull())
    .addColumn('read_at', col.timestamp, (c) => c.notNull())
    .addPrimaryKeyConstraint('routing_corporation_structures_pk', ['corporation_id', 'structure_id'])
    .execute();
  await db.schema
    .createIndex('routing_corporation_structures_system')
    .on('routing_corporation_structures')
    .columns(['corporation_id', 'solar_system_id'])
    .execute();
  // When each corporation was last read, also when it has no structures left.
  await db.schema
    .createTable('routing_corporation_structure_reads')
    .addColumn('corporation_id', col.eveId, (c) => c.primaryKey())
    .addColumn('read_at', col.timestamp, (c) => c.notNull())
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('routing_corporation_structure_reads').execute();
  await db.schema.dropTable('routing_corporation_structures').execute();
}
