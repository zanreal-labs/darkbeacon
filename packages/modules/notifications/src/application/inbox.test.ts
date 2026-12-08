import { describe, expect, it } from 'vitest';
import { ManualClock, type Actor, type MapAccess, type MapRole } from '@darkbeacon/core';
import type { PingRoles } from '@darkbeacon/shared';
import type { MapNotification, PushSubscription } from '../domain/inbox.js';
import type { NotificationRepository, PushSender, PushSubscriptionRepository } from '../ports/inbox.js';
import { Inbox } from './inbox.js';

class MemoryNotifications implements NotificationRepository {
  rows: MapNotification[] = [];
  seen = new Map<string, number>();
  async insert(n: MapNotification) {
    this.rows.push(n);
  }
  async listForMaps(mapIds: readonly string[], limit: number, accountId: string) {
    return this.rows
      .filter((r) => mapIds.includes(r.mapId) && (r.accountId == null || r.accountId === accountId))
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, limit);
  }
  async seenAt(accountId: string) {
    return this.seen.get(accountId) ?? null;
  }
  async markSeen(accountId: string, at: number) {
    this.seen.set(accountId, at);
  }
  async prune(before: number) {
    this.rows = this.rows.filter((r) => r.createdAt >= before);
  }
}

class MemorySubscriptions implements PushSubscriptionRepository {
  rows: PushSubscription[] = [];
  async save(s: PushSubscription) {
    this.rows = [...this.rows.filter((r) => r.endpoint !== s.endpoint || r.accountId !== s.accountId), s];
  }
  async remove(accountId: string, endpoint: string) {
    this.rows = this.rows.filter((r) => r.endpoint !== endpoint || r.accountId !== accountId);
  }
  async forget(endpoint: string) {
    this.rows = this.rows.filter((r) => r.endpoint !== endpoint);
  }
  async all() {
    return this.rows;
  }
}

const account = (id: string): Actor => ({ kind: 'account', id, instanceRole: 'user' });

/** Alice is a member of map A; Bob views A and B; Carol is blocked on A. */
function setup(pings: Record<string, PingRoles> = {}) {
  const roles: Record<string, Record<string, MapRole>> = {
    alice: { A: 'member' },
    bob: { A: 'viewer', B: 'viewer' },
    carol: { A: 'blocked' },
    mia: { A: 'manager' },
    ada: { A: 'admin' },
  };
  const access: MapAccess = {
    roleOf: async (actor, mapId) => roles[actor.id]?.[mapId] ?? null,
    mapsFor: async (actor) =>
      Object.entries(roles[actor.id] ?? {})
        .filter(([, role]) => role !== 'blocked')
        .map(([mapId, role]) => ({ mapId, role: role as 'viewer' })),
  };
  const notifications = new MemoryNotifications();
  const subscriptions = new MemorySubscriptions();
  const pushed: Array<[string, unknown]> = [];
  const gone = new Set<string>();
  const push: PushSender = {
    publicKey: 'BKey',
    send: async (s, payload) => {
      if (gone.has(s.endpoint)) return 'gone';
      pushed.push([s.endpoint, JSON.parse(payload)]);
      return 'sent';
    },
  };
  const clock = new ManualClock(1_000);
  const inbox = new Inbox({
    notifications,
    subscriptions,
    push,
    access,
    clock,
    maps: {
      namesOf: async (ids) =>
        new Map(ids.map((id) => [id, { name: `Map ${id}`, slug: `map-${id.toLowerCase()}` }])),
    },
    authorName: async (actor) => (actor.kind === 'account' ? `Pilot ${actor.id}` : null),
    pingRoles: async (mapId) => pings[mapId] ?? null,
  });
  return { inbox, notifications, subscriptions, pushed, gone, clock };
}

describe('the bell', () => {
  it("sends a member's alert to everyone who may view the map, in the list and on their devices", async () => {
    const { inbox, subscriptions, pushed, gone } = setup();
    for (const [who, endpoint] of [
      ['alice', 'https://push.test/alice'],
      ['bob', 'https://push.test/bob'],
      ['carol', 'https://push.test/carol'],
      ['bob', 'https://push.test/bob-old'],
    ] as const)
      await inbox.subscribe(account(who), { endpoint, keys: { p256dh: 'p', auth: 'a' } });
    gone.add('https://push.test/bob-old');

    const sent = await inbox.alert(account('alice'), 'A', {
      title: 'Hostiles in home',
      body: 'Loki fleet on d-scan',
      severity: 'danger',
    });
    expect(sent).toMatchObject({ mapName: 'Map A', author: 'Pilot alice', url: '/m/map-a', unread: false });

    expect(pushed.map(([endpoint]) => endpoint).sort()).toEqual([
      'https://push.test/alice',
      'https://push.test/bob',
    ]);
    expect(pushed[0]![1]).toEqual({
      title: 'Hostiles in home',
      body: 'Loki fleet on d-scan\nMap A',
      url: '/m/map-a',
      tag: sent.id,
      severity: 'danger',
    });
    // A subscription its push service forgot is forgotten here too.
    expect(subscriptions.rows.map((s) => s.endpoint)).not.toContain('https://push.test/bob-old');

    const bob = await inbox.list(account('bob'));
    expect(bob.unread).toBe(1);
    expect(bob.notifications.map((n) => [n.title, n.unread])).toEqual([['Hostiles in home', true]]);
    expect((await inbox.list(account('carol'))).notifications).toEqual([]);
  });

  it('lets only members send, and counts as new what came after the list was last opened', async () => {
    const { inbox, clock } = setup();
    await expect(
      inbox.alert(account('bob'), 'A', { title: 'x', body: '', severity: 'info' }),
    ).rejects.toThrow();
    await inbox.raise({
      mapId: 'B',
      kind: 'structure',
      severity: 'warning',
      title: 'Fab: fuel for under a week',
      body: '',
      url: null,
      author: null,
    });
    clock.advance(10);
    await inbox.markSeen(account('bob'));
    clock.advance(10);
    await inbox.raise({
      mapId: 'A',
      kind: 'structure',
      severity: 'danger',
      title: 'Fab: armor timer',
      body: '',
      url: null,
      author: null,
    });
    const list = await inbox.list(account('bob'));
    expect(list.notifications.map((n) => [n.title, n.mapName, n.unread])).toEqual([
      ['Fab: armor timer', 'Map A', true],
      ['Fab: fuel for under a week', 'Map B', false],
    ]);
    expect(list.unread).toBe(1);
  });

  it('keeps a notification for one account to that account, in the list and on its devices', async () => {
    const { inbox, pushed } = setup();
    await inbox.subscribe(account('alice'), {
      endpoint: 'https://push.test/alice',
      keys: { p256dh: 'p', auth: 'a' },
    });
    await inbox.subscribe(account('bob'), {
      endpoint: 'https://push.test/bob',
      keys: { p256dh: 'p', auth: 'a' },
    });
    await inbox.raise({
      mapId: 'A',
      kind: 'route',
      severity: 'info',
      title: 'Route to Amarr: 6 jumps',
      body: 'Exit Niarja',
      url: null,
      author: null,
      accountId: 'alice',
      data: { exitSystemId: 3, jumps: 6 },
    });
    expect(pushed.map(([endpoint]) => endpoint)).toEqual(['https://push.test/alice']);
    const alice = await inbox.list(account('alice'));
    expect(alice.notifications).toMatchObject([
      { kind: 'route', title: 'Route to Amarr: 6 jumps', data: { exitSystemId: 3, jumps: 6 } },
    ]);
    expect((await inbox.list(account('bob'))).notifications).toEqual([]);
  });

  it('keeps notifications from the registry for their map, and none without one', async () => {
    const { inbox, notifications } = setup();
    await inbox.send({ mapId: null, title: 'Backup done', body: '' });
    await inbox.send({ mapId: 'A', title: 'From a plugin', body: 'hi' });
    expect(notifications.rows.map((r) => [r.mapId, r.title, r.kind])).toEqual([
      ['A', 'From a plugin', 'alert'],
    ]);
  });

  it('lets only those the map allows ping it, at each level, and says who may', async () => {
    const ping = (who: string, level: 'strategic' | 'peacetime' = 'peacetime') =>
      inbox.alert(account(who), 'A', { title: 'x', level });
    // Every member by default, at either level; viewers never.
    let { inbox } = setup();
    await expect(ping('bob')).rejects.toMatchObject({
      code: 'forbidden',
      message: 'Only members may ping this map',
    });
    await expect(ping('alice', 'strategic')).resolves.toMatchObject({ level: 'strategic' });
    // Someone without access learns nothing of the map.
    await expect(ping('zed')).rejects.toMatchObject({ code: 'not_found' });

    ({ inbox } = setup({ A: { send: 'manager' } }));
    await expect(ping('alice')).rejects.toMatchObject({
      code: 'forbidden',
      message: 'Only managers and admins may ping this map',
    });
    await expect(ping('mia', 'strategic')).resolves.toBeTruthy();
    await expect(ping('ada')).resolves.toBeTruthy();

    ({ inbox } = setup({ A: { send: 'member', strategic: 'admin' } }));
    await expect(ping('alice')).resolves.toBeTruthy();
    await expect(ping('mia', 'strategic')).rejects.toMatchObject({
      code: 'forbidden',
      message: 'Only admins may send strategic pings on this map',
    });
    await expect(ping('ada', 'strategic')).resolves.toBeTruthy();

    ({ inbox } = setup({ A: { send: 'admin' } }));
    await expect(ping('mia')).rejects.toMatchObject({ message: 'Only admins may ping this map' });
    await expect(ping('ada', 'strategic')).resolves.toBeTruthy();
  });

  it('takes five pings a minute from one account on one map, two of them strategic', async () => {
    const { inbox, clock } = setup();
    const ping = (who: string, level: 'strategic' | 'peacetime' = 'peacetime') =>
      inbox.alert(account(who), 'A', { title: 'x', level });
    await ping('alice', 'strategic');
    clock.advance(1_000);
    await ping('alice', 'strategic');
    await expect(ping('alice', 'strategic')).rejects.toMatchObject({
      code: 'rate_limited',
      message: 'Too many strategic pings: wait 59 s before the next one',
    });
    for (let i = 0; i < 3; i++) await ping('alice');
    await expect(ping('alice')).rejects.toMatchObject({
      code: 'rate_limited',
      message: 'Too many pings: wait 59 s before the next one',
    });
    // Others are counted on their own.
    await expect(ping('mia', 'strategic')).resolves.toBeTruthy();
    // A minute after the first, one more fits.
    clock.advance(59_000);
    await expect(ping('alice', 'strategic')).resolves.toBeTruthy();
    await expect(ping('alice')).rejects.toMatchObject({ code: 'rate_limited' });
  });

  it("keeps a ping's details, led by its sender unless it names an FC, and none for a plain one", async () => {
    const { inbox, clock } = setup();
    const formUp = await inbox.alert(account('alice'), 'A', {
      title: 'Form up',
      level: 'strategic',
      fields: { formup: 31000399, comms: 'Op 1 https://gnf.lt/x', doctrine: 'Harpy fleet' },
    });
    expect(formUp.fields).toEqual({
      fc: 'Pilot alice',
      formup: 31000399,
      comms: 'Op 1 https://gnf.lt/x',
      doctrine: 'Harpy fleet',
    });
    clock.advance(1_000);
    const led = await inbox.alert(account('alice'), 'A', { title: 'Form up', fields: { fc: 'Sonreir' } });
    clock.advance(1_000);
    expect(led.fields).toEqual({ fc: 'Sonreir' });
    const plain = await inbox.alert(account('alice'), 'A', { title: 'Hostiles', fields: {} });
    expect(plain.fields).toBeUndefined();
    const listed = (await inbox.list(account('bob'))).notifications;
    expect(listed.map((n) => n.fields?.fc ?? null)).toEqual([null, 'Sonreir', 'Pilot alice']);
  });
});
