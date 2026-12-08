import { requireAccount, type Actor, type Clock } from '@darkbeacon/core';
import type { JumpPlannerRouteDto, JumpPlannerSavedDto } from '@darkbeacon/shared';
import type { JumpRouteStore } from '../ports/index.js';

/**
 * The route each pilot is planning or flying in the jump planner, kept on the server so a reload,
 * another tab or another device opens it again. Only the account's own: nobody reads another's.
 * The planner plans the route again from it; nothing is checked against the map data here, so a
 * system that is gone since only drops out when the planner reads it back.
 */
export class JumpRoutes {
  constructor(private readonly deps: { store: JumpRouteStore; clock: Clock }) {}

  async get(actor: Actor | null): Promise<JumpPlannerSavedDto> {
    const account = requireAccount(actor);
    const saved = await this.deps.store.find(account.id);
    return saved ? { route: saved.route, updatedAt: saved.updatedAt } : { route: null, updatedAt: null };
  }

  async save(actor: Actor | null, route: JumpPlannerRouteDto): Promise<JumpPlannerSavedDto> {
    const account = requireAccount(actor);
    const now = this.deps.clock.now();
    await this.deps.store.save(account.id, route, now);
    return { route, updatedAt: now };
  }

  async clear(actor: Actor | null): Promise<void> {
    await this.deps.store.remove(requireAccount(actor).id);
  }
}
