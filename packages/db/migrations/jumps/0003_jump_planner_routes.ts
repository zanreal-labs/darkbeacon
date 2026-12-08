import type { Kysely } from 'kysely';
import { col } from '../../src/portable.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  // The route each account is planning or flying in the jump planner (a new table only: the
  // running release never reads it).
  await db.schema
    .createTable('jump_planner_routes')
    .addColumn('account_id', col.id, (c) => c.primaryKey())
    // `JumpPlannerRouteDto`: the points, the ship and the planner's options.
    .addColumn('route', col.json, (c) => c.notNull())
    .addColumn('updated_at', col.timestamp, (c) => c.notNull())
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('jump_planner_routes').execute();
}
