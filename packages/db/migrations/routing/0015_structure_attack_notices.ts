import type { Kysely } from 'kysely';
import { col } from '../../src/portable.js';

/**
 * Structure attack notifications already told (`<type>:<structure id>:<sent at>`): several
 * characters of a corporation get the same one, and each is told once. Pruned after a few hours.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('routing_structure_attack_notices')
    .addColumn('key', col.text, (c) => c.primaryKey())
    .addColumn('at', col.timestamp, (c) => c.notNull())
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('routing_structure_attack_notices').execute();
}
