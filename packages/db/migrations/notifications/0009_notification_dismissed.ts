import type { Kysely } from 'kysely';
import { col } from '../../src/portable.js';

/**
 * Notifications an account took out of its bell (the X, Clear all): one row each, so they stay out
 * on every device. A new table only, so the code before it runs on the same database during a
 * blue/green switch (it shows them, as it always did).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('notification_dismissed')
    .addColumn('account_id', col.id, (c) => c.notNull())
    .addColumn('notification_id', col.id, (c) => c.notNull())
    .addColumn('dismissed_at', col.timestamp, (c) => c.notNull())
    .addPrimaryKeyConstraint('notification_dismissed_pk', ['account_id', 'notification_id'])
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('notification_dismissed').execute();
}
