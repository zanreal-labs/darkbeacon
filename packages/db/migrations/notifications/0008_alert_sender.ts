import type { Kysely } from 'kysely';
import { col } from '../../src/portable.js';

/**
 * Who sent an alert (the actor's id), so its sender alone may take it back within the undo window.
 * A nullable column only, so the code before it runs on the same database during a blue/green
 * switch (alerts it sends cannot be taken back, which only it would offer to).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('notification').addColumn('sent_by', col.id).execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('notification').dropColumn('sent_by').execute();
}
