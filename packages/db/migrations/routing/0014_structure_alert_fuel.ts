import type { Kysely } from 'kysely';
import { col } from '../../src/portable.js';

/**
 * When each structure's fuel ran out at the last check, so fuel added (or taken, or burning
 * faster after a service went online) is told once. Null until the next check after this lands.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('routing_structure_alerts').addColumn('fuel_expires', col.timestamp).execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('routing_structure_alerts').dropColumn('fuel_expires').execute();
}
