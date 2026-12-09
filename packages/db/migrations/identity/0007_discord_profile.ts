import type { Kysely } from 'kysely';
import { col } from '../../src/portable.js';

/**
 * The connected Discord user is kept apart from the account's own picture: its name, handle and
 * avatar get columns of their own, and `discord_welcomed_at` marks the welcome DM the bot sends
 * after the first link (never twice, also after unlinking and linking again).
 *
 * Connecting Discord used to overwrite `avatar_url` with the Discord avatar, which then replaced
 * the main character's portrait everywhere. Those avatars move to `discord_avatar_url`, and the
 * account goes back to its main character's portrait.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  // SQLite adds one column per ALTER TABLE.
  await db.schema.alterTable('account').addColumn('discord_name', col.text).execute();
  await db.schema.alterTable('account').addColumn('discord_username', col.text).execute();
  await db.schema.alterTable('account').addColumn('discord_avatar_url', col.text).execute();
  await db.schema.alterTable('account').addColumn('discord_welcomed_at', col.timestamp).execute();
  await repairDiscordAvatars(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('account').dropColumn('discord_welcomed_at').execute();
  await db.schema.alterTable('account').dropColumn('discord_avatar_url').execute();
  await db.schema.alterTable('account').dropColumn('discord_username').execute();
  await db.schema.alterTable('account').dropColumn('discord_name').execute();
}

/** Where Discord serves user avatars from. */
export const DISCORD_AVATAR_PREFIX = 'https://cdn.discordapp.com/';

interface Tables {
  account: {
    id: string;
    discord_id: string | null;
    avatar_url: string | null;
    main_character_id: number | string | null;
    discord_avatar_url: string | null;
  };
}

/**
 * Accounts with a main character whose picture is a Discord avatar get the portrait back (no
 * picture of their own: the portrait is shown). The avatar stays as the Discord user's when one
 * is still connected. Accounts without a character keep theirs: they have no portrait to show.
 * Returns how many accounts changed; running it again changes nothing.
 */
export async function repairDiscordAvatars(db: Kysely<unknown>): Promise<number> {
  const k = db as unknown as Kysely<Tables>;
  const rows = await k
    .selectFrom('account')
    .select(['id', 'discord_id', 'avatar_url', 'discord_avatar_url'])
    .where('avatar_url', 'like', `${DISCORD_AVATAR_PREFIX}%`)
    .where('main_character_id', 'is not', null)
    .execute();
  for (const row of rows) {
    await k
      .updateTable('account')
      .set({
        avatar_url: null,
        discord_avatar_url: row.discord_id
          ? (row.discord_avatar_url ?? row.avatar_url)
          : row.discord_avatar_url,
      })
      .where('id', '=', row.id)
      .execute();
  }
  return rows.length;
}
