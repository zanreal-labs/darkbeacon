import type { Kysely } from 'kysely';
import { col } from '../../src/portable.js';

/**
 * The native apps' devices (docs/native.md): APNs tokens per account, and which of Apple's push
 * environments each belongs to. A new table only, so the code before it runs on the same database
 * during a blue/green switch.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('notification_native_device')
    .addColumn('account_id', col.id, (c) => c.notNull())
    .addColumn('token', col.text, (c) => c.notNull())
    .addColumn('platform', col.text, (c) => c.notNull())
    .addColumn('environment', col.text, (c) => c.notNull())
    .addColumn('created_at', col.timestamp, (c) => c.notNull())
    .addPrimaryKeyConstraint('notification_native_device_pk', ['account_id', 'token'])
    .execute();
  await db.schema
    .createIndex('notification_native_device_token')
    .on('notification_native_device')
    .column('token')
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('notification_native_device').execute();
}
