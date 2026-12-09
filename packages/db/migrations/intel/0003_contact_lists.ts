import type { Kysely } from 'kysely';
import { col } from '../../src/portable.js';

/**
 * Contact lists read from ESI for standings, one per character, corporation or alliance, with the
 * ETag of each page: served from here between reads and across restarts. Who may see a list is
 * decided when it is read (the account's characters as they are then), never stored.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('intel_contact_lists')
    .addColumn('owner_kind', col.text, (c) => c.notNull())
    .addColumn('owner_id', col.eveId, (c) => c.notNull())
    .addColumn('pages', col.json, (c) => c.notNull())
    .addColumn('checked_at', col.timestamp, (c) => c.notNull())
    .addColumn('expires_at', col.timestamp, (c) => c.notNull())
    .addPrimaryKeyConstraint('intel_contact_lists_pk', ['owner_kind', 'owner_id'])
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('intel_contact_lists').execute();
}
