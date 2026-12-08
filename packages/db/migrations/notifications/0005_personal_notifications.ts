import type { Kysely } from 'kysely';
import { col } from '../../src/portable.js';

/**
 * Notifications for one account (a route alert someone set for themselves) and what a
 * notification is about, for whatever passes it on. Two nullable columns and nothing else: a
 * server still on the code before them inserts rows without them (for everyone on the map, as
 * before) and reads the table as it did while both run on one database during a blue/green
 * switch. Numbered 0005 so it never shares a number with another branch's 0004.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  // SQLite adds one column per ALTER TABLE.
  await db.schema.alterTable('notification').addColumn('account_id', col.id).execute();
  await db.schema.alterTable('notification').addColumn('data', col.json).execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('notification').dropColumn('data').execute();
  await db.schema.alterTable('notification').dropColumn('account_id').execute();
}
