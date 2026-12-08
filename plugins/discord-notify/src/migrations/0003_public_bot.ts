// The bot is public: it sits in servers of unrelated people. A map remembers the server it posts
// to and the account that connected it (whose Discord user had to be allowed to configure the
// channel, and is checked again from time to time), why posting is held up (the bot was removed,
// that person lost the right), and outbox rows carry a key so the same news is queued once.
// Added columns only: the release before keeps working on the same tables (blue/green deploys).
import type { PluginMigration } from '@darkbeacon/plugin-sdk';

type Db = Parameters<PluginMigration['up']>[0];

export async function up(db: Db): Promise<void> {
  await db.schema.alterTable('discord_notify_config').addColumn('guild_id', 'text').execute();
  await db.schema.alterTable('discord_notify_config').addColumn('bound_by', 'text').execute();
  await db.schema.alterTable('discord_notify_status').addColumn('blocked', 'text').execute();
  await db.schema.alterTable('discord_notify_status').addColumn('verified_at', 'bigint').execute();
  await db.schema.alterTable('discord_notify_outbox').addColumn('dedup_key', 'text').execute();
  // Rows without a key (NULL) never collide, on SQLite and Postgres alike.
  await db.schema
    .createIndex('discord_notify_outbox_dedup')
    .on('discord_notify_outbox')
    .columns(['map_id', 'dedup_key'])
    .unique()
    .execute();
}
