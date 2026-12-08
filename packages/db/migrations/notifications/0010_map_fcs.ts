import type { Kysely } from 'kysely';
import { col } from '../../src/portable.js';

/**
 * A map's FCs: characters or accounts its admins named, who may ping the map whatever their map
 * role (unless pings are kept for admins only) and lead the pings they send. A new table only, so
 * the code before it runs on the same database during a blue/green switch.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('notification_map_fc')
    .addColumn('map_id', col.id, (c) => c.notNull())
    .addColumn('subject_kind', col.text, (c) => c.notNull())
    .addColumn('subject_id', col.text, (c) => c.notNull())
    .addColumn('name', col.text, (c) => c.notNull())
    .addColumn('added_at', col.timestamp, (c) => c.notNull())
    .addPrimaryKeyConstraint('notification_map_fc_pk', ['map_id', 'subject_kind', 'subject_id'])
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('notification_map_fc').execute();
}
