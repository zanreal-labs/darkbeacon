// A map posts to several notifications (a channel each, and what goes there): an outbox row
// names the one it goes to. The settings move into the new shape in code, where the sealed
// channel can be opened (`Store.migrateLegacy`, at start). An added column only: the release
// before keeps working on the same tables (blue/green deploys).
import type { PluginMigration } from '@darkbeacon/plugin-sdk';

type Db = Parameters<PluginMigration['up']>[0];

export async function up(db: Db): Promise<void> {
  await db.schema.alterTable('discord_notify_outbox').addColumn('destination', 'text').execute();
}
