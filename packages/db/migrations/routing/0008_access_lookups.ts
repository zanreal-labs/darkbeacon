import type { Kysely } from 'kysely';
import { col } from '../../src/portable.js';

/**
 * When each linked character last searched each system for the structures it may use, found or
 * not (`routing_access_structures` holds what it found). A search a day old is made again, so
 * structures gone, renamed or newly anchored show without anyone looking the system up.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('routing_access_lookups')
    .addColumn('character_id', col.eveId, (c) => c.notNull())
    .addColumn('solar_system_id', col.eveId, (c) => c.notNull())
    .addColumn('looked_at', col.timestamp, (c) => c.notNull())
    .addPrimaryKeyConstraint('routing_access_lookups_pk', ['character_id', 'solar_system_id'])
    .execute();
  await db.schema
    .createIndex('routing_access_lookups_due')
    .on('routing_access_lookups')
    .column('looked_at')
    .execute();
  // Searches made before this table: what they found tells which systems were searched.
  await db
    .insertInto('routing_access_lookups' as never)
    .columns(['character_id', 'solar_system_id', 'looked_at'] as never)
    .expression(
      db
        .selectFrom('routing_access_structures' as never)
        .select(['character_id', 'solar_system_id'] as never)
        .select((eb) => eb.fn.min('seen_at' as never).as('looked_at'))
        .groupBy(['character_id', 'solar_system_id'] as never) as never,
    )
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('routing_access_lookups').execute();
}
