import type { Kysely } from 'kysely';
import { col } from '../../src/portable.js';

/** Connections gain a "rolling" flag: someone is closing the hole on purpose, set and cleared like mass saved. */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('map_connections')
    .addColumn('rolling', col.boolean, (c) => c.notNull().defaultTo(0))
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('map_connections').dropColumn('rolling').execute();
}
