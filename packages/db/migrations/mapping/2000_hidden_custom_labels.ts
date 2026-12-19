import type { Kysely } from 'kysely';
import { bool } from '../../src/portable.js';

/**
 * A system's custom label goes with the system: removing it (by hand, by the sweeper, by a tidy
 * or at a synced source) clears the label, so added again it has none. Systems hidden before
 * that still keep theirs; this clears them, so a system added back never shows an old label.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await clearHiddenCustomLabels(db);
}

export async function down(): Promise<void> {
  // The cleared labels are gone; there is nothing to put back.
}

interface Tables {
  map_systems: { visible: number; custom_label: string | null };
}

/** Clears the custom labels of hidden systems; returns how many. */
export async function clearHiddenCustomLabels(db: Kysely<unknown>): Promise<number> {
  const result = await (db as unknown as Kysely<Tables>)
    .updateTable('map_systems')
    .set({ custom_label: null })
    .where('visible', '=', bool.encode(false))
    .where('custom_label', 'is not', null)
    .executeTakeFirst();
  return Number(result.numUpdatedRows);
}
