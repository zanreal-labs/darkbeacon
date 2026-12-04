import type { Kysely } from 'kysely';
import { col } from '../../src/portable.js';

/**
 * The bell: notifications kept per map (every account that may view the map sees them), when
 * each account last opened its list, the browsers subscribed to Web Push, and the server's VAPID
 * key pair (the private key sealed with SECRET_KEY).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('notification')
    .addColumn('id', col.id, (c) => c.primaryKey())
    .addColumn('map_id', col.id, (c) => c.notNull())
    .addColumn('kind', col.text, (c) => c.notNull())
    .addColumn('severity', col.text, (c) => c.notNull())
    .addColumn('title', col.text, (c) => c.notNull())
    .addColumn('body', col.text, (c) => c.notNull())
    .addColumn('url', col.text)
    .addColumn('author', col.text)
    .addColumn('created_at', col.timestamp, (c) => c.notNull())
    .execute();
  await db.schema
    .createIndex('notification_map_created')
    .on('notification')
    .columns(['map_id', 'created_at'])
    .execute();

  await db.schema
    .createTable('notification_seen')
    .addColumn('account_id', col.id, (c) => c.primaryKey())
    .addColumn('seen_at', col.timestamp, (c) => c.notNull())
    .execute();

  await db.schema
    .createTable('notification_push_subscription')
    .addColumn('account_id', col.id, (c) => c.notNull())
    .addColumn('endpoint', col.text, (c) => c.notNull())
    .addColumn('p256dh', col.text, (c) => c.notNull())
    .addColumn('auth', col.text, (c) => c.notNull())
    .addColumn('created_at', col.timestamp, (c) => c.notNull())
    .addPrimaryKeyConstraint('notification_push_subscription_pk', ['account_id', 'endpoint'])
    .execute();

  await db.schema
    .createTable('notification_push_key')
    .addColumn('id', col.integer, (c) => c.primaryKey())
    .addColumn('public_key', col.text, (c) => c.notNull())
    .addColumn('private_key', col.text, (c) => c.notNull())
    .addColumn('created_at', col.timestamp, (c) => c.notNull())
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('notification_push_key').execute();
  await db.schema.dropTable('notification_push_subscription').execute();
  await db.schema.dropTable('notification_seen').execute();
  await db.schema.dropTable('notification').execute();
}
