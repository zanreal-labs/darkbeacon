import { describe, expect, it } from 'vitest';
import { ManualClock, type Actor, type MapAccess, type MapRole } from '@darkbeacon/core';
import { PING_UNDO_MS, type PingRoles } from '@darkbeacon/shared';
import type { MapNotification, NativeDevice, PushContent, PushSubscription } from '../domain/inbox.js';
import type {
  NativeDeviceRepository,
  NativePushSender,
  NotificationRepository,
  PushSender,
  PushSubscriptionRepository,
} from '../ports/inbox.js';
import { Inbox } from './inbox.js';

class MemoryNotifications implements NotificationRepository {
  rows: MapNotification[] = [];
  seen = new Map<string, number>();
  async insert(n: MapNotification) {
    this.rows.push(n);
  }
  dismissed = new Set<string>();
  async listForMaps(mapIds: readonly string[], limit: number, accountId: string) {
    return this.rows
      .filter(
        (r) =>
          mapIds.includes(r.mapId) &&
          (r.accountId == null || r.accountId === accountId) &&
          !this.dismissed.has(`${accountId}:${r.id}`),
      )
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
  async find(id: string) {
    return this.rows.find((r) => r.id === id) ?? null;
  }
  async remove(id: string) {
    this.rows = this.rows.filter((r) => r.id !== id);
  }
  async dismiss(accountId: string, ids: readonly string[]) {
    for (const id of ids) this.dismissed.add(`${accountId}:${id}`);
  }
  async restore(accountId: string, ids: readonly string[]) {
    for (const id of ids) this.dismissed.delete(`${accountId}:${id}`);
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

class MemoryDevices implements NativeDeviceRepository {
  rows: NativeDevice[] = [];
  async save(d: NativeDevice) {
    this.rows = [...this.rows.filter((r) => r.token !== d.token), d];
  }
  async remove(accountId: string, token: string) {
    this.rows = this.rows.filter((r) => r.token !== token || r.accountId !== accountId);
  }
  async forget(token: string) {
    this.rows = this.rows.filter((r) => r.token !== token);
  }
  async all() {
    return this.rows;
  }
}

const account = (id: string): Actor => ({ kind: 'account', id, instanceRole: 'user' });

/** Alice is a member of map A; Bob views A and B; Carol is blocked on A. */
function setup(pings: Record<string, PingRoles> = {}, fcs: string[] = [], withNative = true) {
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
  const devices = new MemoryDevices();
  const native: Array<[NativeDevice, PushContent]> = [];
  const goneTokens = new Set<string>();
  const nativePush: NativePushSender = {
    send: async (device, content) => {
      if (goneTokens.has(device.token)) return 'gone';
      native.push([device, content]);
      return 'sent';
    },
  };
  const clock = new ManualClock(1_000);
  const inbox = new Inbox({
    notifications,
    subscriptions,
    push,
    devices,
    ...(withNative ? { nativePush } : {}),
    access,
    clock,
    maps: {
      namesOf: async (ids) =>
        new Map(ids.map((id) => [id, { name: `Map ${id}`, slug: `map-${id.toLowerCase()}` }])),
    },
    authorName: async (actor) => (actor.kind === 'account' ? `Pilot ${actor.id}` : null),
    pingRoles: async (mapId) => pings[mapId] ?? null,
    isFc: async (actor) => fcs.includes(actor.id),
  });
  return { inbox, notifications, subscriptions, pushed, gone, clock, devices, native, goneTokens };
}

const token = (n: number) => n.toString(16).padStart(2, '0').repeat(32);

describe('the bell', () => {
  it('raises a notice once: the same one again (raiseOnce) says nothing new', async () => {
    const { inbox, notifications } = setup();
    const notice = {
      mapId: 'A',
      kind: 'site' as const,
      severity: 'info' as const,
      title: 'Rampant Drone Fabricator',
      body: 'ABC-123 in J100001',
      url: null,
      author: null,
      data: { signatureId: 's1' },
    };
    const same = (n: { data?: Record<string, unknown> | null }) => n.data?.signatureId === 's1';
    expect(await inbox.raiseOnce(notice, same)).not.toBeNull();
    expect(await inbox.raiseOnce(notice, same)).toBeNull();
    expect(
      await inbox.raiseOnce({ ...notice, data: { signatureId: 's2' } }, (n) => n.data?.signatureId === 's2'),
    ).not.toBeNull();
    expect((await notifications.listForMaps(['A'], 10, '')).filter((n) => n.kind === 'site')).toHaveLength(2);
  });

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

  it("keeps a ping's details, an FC only when the sender names one or is an FC of the map", async () => {
    const { inbox, clock } = setup({}, ['mia']);
    const plain = await inbox.alert(account('alice'), 'A', {
      title: 'Form up',
      fields: { formup: 31000399, comms: 'Op 1 https://gnf.lt/x', doctrine: 'Harpy fleet' },
    });
    // Not every ping has an FC: Alice is no FC, so hers has none.
    expect(plain.fields).toEqual({
      formup: 31000399,
      comms: 'Op 1 https://gnf.lt/x',
      doctrine: 'Harpy fleet',
    });
    clock.advance(1_000);
    const led = await inbox.alert(account('mia'), 'A', { title: 'Form up', fields: { formup: 31000399 } });
    expect(led.fields).toEqual({ fc: 'Pilot mia', formup: 31000399 });
    clock.advance(1_000);
    const named = await inbox.alert(account('alice'), 'A', { title: 'Form up', fields: { fc: 'Sonreir' } });
    expect(named.fields).toEqual({ fc: 'Sonreir' });
    // Who sent it is the sender, whoever leads.
    expect(named.author).toBe('Pilot alice');
    const none = await inbox.alert(account('mia'), 'A', { title: 'Hostiles' });
    expect(none.fields).toEqual({ fc: 'Pilot mia' });
    const nobody = await inbox.alert(account('alice'), 'A', { title: 'Hostiles' });
    expect(nobody.fields).toBeUndefined();
  });

  it('lets FCs ping whatever their role, and alone with admins under "FCs and admins"', async () => {
    const { inbox } = setup({ A: { send: 'fc' } }, ['alice']);
    const ping = (who: string) => inbox.alert(account(who), 'A', { title: 'x' });
    // Alice is only a member, but she is one of its FCs.
    await expect(ping('alice')).resolves.toMatchObject({ fields: { fc: 'Pilot alice' } });
    await expect(ping('mia')).rejects.toMatchObject({ message: 'Only FCs and admins may ping this map' });
    await expect(ping('ada')).resolves.toBeTruthy();
  });

  it('never lets an FC who only views the map ping it, at either level (REST-ACL-8)', async () => {
    const ping = (inbox: Inbox, level: 'strategic' | 'peacetime') =>
      inbox.alert(account('bob'), 'A', { title: 'x', level });
    // Bob only views the map; being one of its FCs does not make him a member.
    const choices: Array<Record<string, PingRoles>> = [{}, { A: { send: 'fc' } }, { A: { send: 'manager' } }];
    for (const pings of choices) {
      const { inbox, notifications } = setup(pings, ['bob']);
      await expect(ping(inbox, 'peacetime')).rejects.toMatchObject({ code: 'forbidden' });
      await expect(ping(inbox, 'strategic')).rejects.toMatchObject({ code: 'forbidden' });
      expect(notifications.rows).toEqual([]);
    }
  });

  it('lets its sender alone take a ping back, only within the undo window', async () => {
    const { inbox, clock, notifications } = setup();
    const sent = await inbox.alert(account('alice'), 'A', { title: 'Form up' });
    // Someone else may not, though they may ping the map too.
    await expect(inbox.retract(account('mia'), 'A', sent.id)).rejects.toMatchObject({
      code: 'forbidden',
      message: 'Only who sent a ping may take it back',
    });
    clock.advance(PING_UNDO_MS);
    await inbox.retract(account('alice'), 'A', sent.id);
    expect(notifications.rows).toEqual([]);
    expect((await inbox.list(account('bob'))).notifications).toEqual([]);
    // Too late.
    const late = await inbox.alert(account('alice'), 'A', { title: 'Hostiles' });
    clock.advance(PING_UNDO_MS + 1);
    await expect(inbox.retract(account('alice'), 'A', late.id)).rejects.toMatchObject({
      code: 'conflict',
      message: 'Too late to take this ping back',
    });
    // Not through another map, and nothing the server raised.
    await expect(inbox.retract(account('alice'), 'B', late.id)).rejects.toMatchObject({ code: 'not_found' });
  });

  it("takes notifications out of one account's bell for good, unread count with them, and back", async () => {
    const { inbox, clock } = setup();
    const ping = await inbox.alert(account('alice'), 'A', { title: 'Hostiles', level: 'strategic' });
    clock.advance(10);
    const other = await inbox.alert(account('alice'), 'A', { title: 'Form up' });
    expect((await inbox.list(account('bob'))).unread).toBe(2);
    await inbox.dismiss(account('bob'), [ping.id]);
    const bob = await inbox.list(account('bob'));
    expect(bob.notifications.map((n) => n.title)).toEqual(['Form up']);
    expect(bob.unread).toBe(1);
    // Only Bob's bell: Alice still has both.
    expect((await inbox.list(account('alice'))).notifications).toHaveLength(2);
    // Clear all, then its Undo.
    await inbox.dismiss(account('bob'), [other.id]);
    expect((await inbox.list(account('bob'))).notifications).toEqual([]);
    await inbox.restore(account('bob'), [ping.id, other.id]);
    expect((await inbox.list(account('bob'))).notifications).toHaveLength(2);
    // A notification of a map Carol may not see is not hers to dismiss.
    await inbox.dismiss(account('carol'), [ping.id]);
  });
});

describe('the native apps (APNs)', () => {
  it('sends the same content as Web Push to the devices of everyone who may view the map', async () => {
    const { inbox, pushed, native, devices, goneTokens } = setup();
    await inbox.subscribe(account('bob'), {
      endpoint: 'https://push.test/bob',
      keys: { p256dh: 'p', auth: 'a' },
    });
    await inbox.subscribeDevice(account('alice'), {
      token: token(1).toUpperCase(),
      platform: 'ios',
      environment: 'sandbox',
    });
    await inbox.subscribeDevice(account('bob'), {
      token: token(2),
      platform: 'macos',
      environment: 'sandbox',
    });
    await inbox.subscribeDevice(account('carol'), {
      token: token(3),
      platform: 'ios',
      environment: 'sandbox',
    });
    await inbox.subscribeDevice(account('bob'), {
      token: token(4),
      platform: 'ios',
      environment: 'production',
    });
    goneTokens.add(token(4));

    const sent = await inbox.alert(account('alice'), 'A', { title: 'Hostiles in home', body: 'Loki fleet' });

    // Tokens are kept in lower case; Carol may not view map A; Bob's old token is gone.
    expect(native.map(([d]) => [d.accountId, d.token, d.platform]).sort()).toEqual([
      ['alice', token(1), 'ios'],
      ['bob', token(2), 'macos'],
    ]);
    // The same content as the browser's Web Push.
    expect(native[0]![1]).toEqual(pushed[0]![1]);
    expect(native[0]![1]).toEqual({
      title: 'Hostiles in home',
      body: 'Loki fleet\nMap A',
      url: '/m/map-a',
      tag: sent.id,
      severity: 'danger',
    });
    expect(devices.rows.map((d) => d.token)).not.toContain(token(4));
  });

  it("keeps a personal notification to its account's devices", async () => {
    const { inbox, native } = setup();
    await inbox.subscribeDevice(account('alice'), {
      token: token(1),
      platform: 'ios',
      environment: 'sandbox',
    });
    await inbox.subscribeDevice(account('bob'), { token: token(2), platform: 'ios', environment: 'sandbox' });
    await inbox.raise({
      mapId: 'A',
      kind: 'route',
      severity: 'info',
      title: 'Exit to Jita',
      body: '',
      url: null,
      author: null,
      accountId: 'bob',
    });
    expect(native.map(([d]) => d.accountId)).toEqual(['bob']);
  });

  it('gives a device to the account that signed in on it last, and lets it sign off', async () => {
    const { inbox, native } = setup();
    await inbox.subscribeDevice(account('alice'), {
      token: token(1),
      platform: 'ios',
      environment: 'sandbox',
    });
    await inbox.subscribeDevice(account('bob'), { token: token(1), platform: 'ios', environment: 'sandbox' });
    await inbox.alert(account('alice'), 'A', { title: 'One' });
    expect(native.map(([d]) => d.accountId)).toEqual(['bob']);
    await inbox.unsubscribeDevice(account('bob'), token(1).toUpperCase());
    await inbox.alert(account('alice'), 'A', { title: 'Two' });
    expect(native).toHaveLength(1);
    await expect(
      inbox.subscribeDevice(null, { token: token(1), platform: 'ios', environment: 'sandbox' }),
    ).rejects.toThrow();
  });

  it('keeps devices but sends nothing to them while APNs is off', async () => {
    const { inbox, native, devices, pushed } = setup({}, [], false);
    expect(inbox.nativePushOn()).toBe(false);
    await inbox.subscribe(account('bob'), {
      endpoint: 'https://push.test/bob',
      keys: { p256dh: 'p', auth: 'a' },
    });
    await inbox.subscribeDevice(account('bob'), { token: token(2), platform: 'ios', environment: 'sandbox' });
    await inbox.alert(account('alice'), 'A', { title: 'Hostiles' });
    expect(native).toEqual([]);
    expect(devices.rows).toHaveLength(1);
    // Web Push goes on as before.
    expect(pushed.map(([endpoint]) => endpoint)).toEqual(['https://push.test/bob']);
  });
});
