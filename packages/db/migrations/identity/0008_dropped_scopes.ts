import type { Kysely } from 'kysely';
import { col } from '../../src/portable.js';

/**
 * Scopes a character had granted that a later EVE sign-in did not bring back (EVE refused the
 * earlier, wider grant), kept so they are asked for again rather than lost without a word.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('eve_character_token').addColumn('dropped_scopes', col.json).execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('eve_character_token').dropColumn('dropped_scopes').execute();
}
