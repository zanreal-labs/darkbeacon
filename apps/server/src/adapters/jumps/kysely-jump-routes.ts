import { json, type Database } from '@darkbeacon/db';
import type { JumpRouteStore } from '@darkbeacon/jumps';
import type { JumpPlannerRouteDto } from '@darkbeacon/shared';

export interface JumpRouteTables {
  jump_planner_routes: { account_id: string; route: string; updated_at: number };
}

export class KyselyJumpRouteStore implements JumpRouteStore {
  constructor(private readonly database: Database) {}

  private get db() {
    return this.database.db<JumpRouteTables>();
  }

  async find(accountId: string): Promise<{ route: JumpPlannerRouteDto; updatedAt: number } | null> {
    const row = await this.db
      .selectFrom('jump_planner_routes')
      .select(['route', 'updated_at'])
      .where('account_id', '=', accountId)
      .executeTakeFirst();
    const route = json.decode<JumpPlannerRouteDto>(row?.route);
    return row && route ? { route, updatedAt: Number(row.updated_at) } : null;
  }

  async save(accountId: string, route: JumpPlannerRouteDto, now: number): Promise<void> {
    const text = json.encode(route);
    await this.db
      .insertInto('jump_planner_routes')
      .values({ account_id: accountId, route: text, updated_at: now })
      .onConflict((oc) => oc.column('account_id').doUpdateSet({ route: text, updated_at: now }))
      .execute();
  }

  async remove(accountId: string): Promise<void> {
    await this.db.deleteFrom('jump_planner_routes').where('account_id', '=', accountId).execute();
  }
}
