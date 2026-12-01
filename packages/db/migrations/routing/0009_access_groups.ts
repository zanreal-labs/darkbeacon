import type { Kysely } from 'kysely';
import { col } from '../../src/portable.js';

/**
 * Who a character searched for: its corporation and alliance when it searched. What it found is
 * shared with its alliance (else its corporation), and a system its group searched less than a
 * day ago is not searched again. Rows from before carry none: they stay the character's own until
 * the next search of their system.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  for (const table of ['routing_access_structures', 'routing_access_lookups']) {
    await db.schema.alterTable(table).addColumn('corporation_id', col.eveId).execute();
    await db.schema.alterTable(table).addColumn('alliance_id', col.eveId).execute();
  }
  await db.schema
    .createIndex('routing_access_structures_alliance')
    .on('routing_access_structures')
    .columns(['alliance_id', 'solar_system_id'])
    .execute();
  await db.schema
    .createIndex('routing_access_structures_corporation')
    .on('routing_access_structures')
    .columns(['corporation_id', 'solar_system_id'])
    .execute();
  await db.schema
    .createIndex('routing_access_lookups_group')
    .on('routing_access_lookups')
    .columns(['alliance_id', 'corporation_id', 'looked_at'])
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropIndex('routing_access_lookups_group').execute();
  await db.schema.dropIndex('routing_access_structures_corporation').execute();
  await db.schema.dropIndex('routing_access_structures_alliance').execute();
  for (const table of ['routing_access_structures', 'routing_access_lookups']) {
    await db.schema.alterTable(table).dropColumn('alliance_id').execute();
    await db.schema.alterTable(table).dropColumn('corporation_id').execute();
  }
}
