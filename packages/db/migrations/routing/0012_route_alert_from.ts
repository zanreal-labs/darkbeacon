import type { Kysely } from 'kysely';
import { col } from '../../src/portable.js';

/**
 * Route alerts counted from the chain: `count_from` is `chain` for an alert whose jumps count from
 * the nearest system of the chain, null for one counted from Home (every alert before this). One
 * nullable column and nothing else: a server still on the code before it inserts alerts without
 * it (from Home, as before) and reads the table as it did while both run on one database during a
 * blue/green switch. Its new rule `nonull` reads there as high-sec, its kept-until-removed end as a
 * far date, so neither breaks it.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('routing_route_watches').addColumn('count_from', col.text).execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('routing_route_watches').dropColumn('count_from').execute();
}
