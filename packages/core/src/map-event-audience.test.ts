import { describe, expect, it } from 'vitest';
import type { Actor } from './authorization.js';
import { isRestrictedMapEvent, mayReadMapEvent } from './map-event-audience.js';

const carol: Actor = { kind: 'account', id: 'carol', instanceRole: 'user' };
const key: Actor = {
  kind: 'apiToken',
  id: 'key',
  instanceRole: 'user',
  roles: { allMaps: 'viewer', maps: {} },
  grant: { scopes: [], readOnly: true, allMaps: 'viewer', maps: {} },
} as unknown as Actor;

describe('mayReadMapEvent', () => {
  it('gives map state to every follower', () => {
    expect(isRestrictedMapEvent('system.added')).toBe(false);
    expect(mayReadMapEvent({ type: 'system.added', data: {} }, 'viewer', carol)).toBe(true);
  });

  it('gives access rules to managers, shares and the public link to admins', () => {
    const rule = { type: 'access.rule_added', data: { subjectId: '98000001', role: 'manager' } };
    expect(mayReadMapEvent(rule, 'member', carol)).toBe(false);
    expect(mayReadMapEvent(rule, 'manager', carol)).toBe(true);
    for (const type of ['map.share.offered', 'access.public_link_changed']) {
      expect(mayReadMapEvent({ type, data: {} }, 'manager', carol)).toBe(false);
      expect(mayReadMapEvent({ type, data: {} }, 'admin', carol)).toBe(true);
    }
    expect(mayReadMapEvent(rule, null, null)).toBe(false);
  });

  it('gives a route alert to the one who set it and to admins', () => {
    const added = { type: 'routes.watch_added', data: { accountId: 'carol', maxJumps: 5 } };
    const opened = { type: 'routes.watch_opened', data: { watch: { accountId: 'carol' } } };
    for (const event of [added, opened]) {
      expect(mayReadMapEvent(event, 'member', carol)).toBe(true);
      expect(mayReadMapEvent(event, 'member', { ...carol, id: 'dave' } as Actor)).toBe(false);
      expect(mayReadMapEvent(event, 'viewer', key)).toBe(false);
      expect(mayReadMapEvent(event, 'admin', key)).toBe(true);
    }
    // Not once they lost the map.
    expect(mayReadMapEvent(added, 'blocked', carol)).toBe(false);
  });
});
