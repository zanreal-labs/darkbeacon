import type { Kysely } from 'kysely';
import { col } from '../../src/portable.js';

/**
 * ESI answers to structure searches and structure reads, kept per character (the one whose login
 * asked) and URL with their ETag and Expires: served again only to that character, until ESI's
 * Expires, then asked with If-None-Match. Character 0 holds public answers (no login).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('routing_esi_responses')
    .addColumn('character_id', col.eveId, (c) => c.notNull())
    .addColumn('url', col.text, (c) => c.notNull())
    .addColumn('body', col.text, (c) => c.notNull())
    .addColumn('etag', col.text)
    .addColumn('expires_at', col.timestamp, (c) => c.notNull())
    .addColumn('checked_at', col.timestamp, (c) => c.notNull())
    .addPrimaryKeyConstraint('routing_esi_responses_pk', ['character_id', 'url'])
    .execute();
  await db.schema
    .createIndex('routing_esi_responses_expires')
    .on('routing_esi_responses')
    .column('expires_at')
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('routing_esi_responses').execute();
}
