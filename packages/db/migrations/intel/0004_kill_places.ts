import type { Kysely } from 'kysely';
import { col } from '../../src/portable.js';

/**
 * Where a ship died (the nearest celestial, stargate or station) and what died (its SDE
 * category), to read gate camps and evictions from killmails. Null on killmails kept before.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('intel_kills').addColumn('location_id', col.eveId).execute();
  await db.schema.alterTable('intel_kills').addColumn('category', col.integer).execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('intel_kills').dropColumn('category').execute();
  await db.schema.alterTable('intel_kills').dropColumn('location_id').execute();
}
