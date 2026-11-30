import type { Kysely } from 'kysely';
import { col } from '../../src/portable.js';

/**
 * Structures a linked character may use, as its last structure search in a system found them
 * (`GET /characters/{id}/search` for the system's name, then each hit's details): the access-list
 * Keepstars and Fortizars the public catalogue never lists. Filled whenever someone looks a
 * system up (System info, hovering it on the map, adding it), so the jump planner can land at
 * them. Rows belong to the character: only accounts it is linked to read them.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('routing_access_structures')
    .addColumn('character_id', col.eveId, (c) => c.notNull())
    .addColumn('structure_id', col.eveId, (c) => c.notNull())
    .addColumn('name', col.text, (c) => c.notNull())
    .addColumn('solar_system_id', col.eveId, (c) => c.notNull())
    .addColumn('type_id', col.eveId)
    .addColumn('owner_id', col.eveId)
    .addColumn('seen_at', col.timestamp, (c) => c.notNull())
    .addPrimaryKeyConstraint('routing_access_structures_pk', ['character_id', 'structure_id'])
    .execute();
  await db.schema
    .createIndex('routing_access_structures_system')
    .on('routing_access_structures')
    .columns(['character_id', 'solar_system_id'])
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('routing_access_structures').execute();
}
