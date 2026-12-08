import { expect, it } from 'vitest';
import { ManualClock, type Actor, type MapAccess } from '@darkbeacon/core';
import { describeEachDialect } from '@darkbeacon/db/testing';
import { AlertPresets } from '@darkbeacon/notifications';
import { DEFAULT_ALERT_PRESETS, type AlertPresetDto } from '@darkbeacon/shared';
import { KyselyAlertPresetRepository } from './kysely-alert-presets.js';
import { KyselyNotificationRepository } from './kysely-inbox.js';

const alice: Actor = { kind: 'account', id: 'alice', instanceRole: 'user' };
const access: MapAccess = {
  roleOf: async (_actor, mapId) => (mapId.startsWith('m') ? 'member' : null),
  mapsFor: async () => [],
};

describeEachDialect('ping presets in the database', (t) => {
  it('marks a map as given its defaults once: only the first mark wins', async () => {
    const repo = new KyselyAlertPresetRepository(t.db);
    expect(await repo.isSeeded('m1')).toBe(false);
    const marks = await Promise.all([repo.markSeeded('m1', 1), repo.markSeeded('m1', 2)]);
    expect(marks.filter(Boolean)).toHaveLength(1);
    expect(await repo.markSeeded('m1', 3)).toBe(false);
    expect(await repo.isSeeded('m1')).toBe(true);
    expect(await repo.isSeeded('m2')).toBe(false);
  });

  it('seeds the defaults on the first read, never after the last one was removed', async () => {
    const presets = new KyselyAlertPresetRepository(t.db);
    const use = new AlertPresets({ presets, access, uow: t.db, clock: new ManualClock(1000) });
    // Two first reads at once: the defaults go in once, and both see them.
    const [a, b] = await Promise.all([use.list(alice, 'm1'), use.list(alice, 'm1')]);
    expect([a.length, b.length]).toEqual([DEFAULT_ALERT_PRESETS.length, DEFAULT_ALERT_PRESETS.length]);
    const list = await use.list(alice, 'm1');
    expect(list.map((p) => p.title)).toEqual(DEFAULT_ALERT_PRESETS.map((p) => p.title));
    for (const p of list) await use.remove(alice, 'm1', p.id);
    expect(await use.list(alice, 'm1')).toEqual([]);
  });

  it('keeps a preset its details, and a map with presets of its own gets no defaults', async () => {
    const presets = new KyselyAlertPresetRepository(t.db);
    const formUp: AlertPresetDto = {
      id: 'p1',
      mapId: 'm2',
      title: 'Form up',
      message: '',
      level: 'strategic',
      requiresSystem: false,
      fields: { formup: 31000399, comms: 'Op 1 https://gnf.lt/x', doctrine: 'Harpy fleet' },
      createdAt: 1,
      updatedAt: 1,
    };
    await presets.insert(formUp);
    await presets.insert({ ...formUp, id: 'p2', title: 'Plain', createdAt: 2, updatedAt: 2 });
    await presets.update({ ...formUp, id: 'p2', title: 'Plain', fields: {}, createdAt: 2, updatedAt: 3 });
    const use = new AlertPresets({ presets, access, clock: new ManualClock(1000) });
    const list = await use.list(alice, 'm2');
    expect(list.map((p) => [p.title, p.fields ?? null])).toEqual([
      ['Form up', formUp.fields],
      ['Plain', null],
    ]);
    expect(await presets.isSeeded('m2')).toBe(true);
  });

  it("keeps an alert's details, and none for a plain one", async () => {
    const repo = new KyselyNotificationRepository(t.db);
    const base = {
      mapId: 'm1',
      kind: 'alert' as const,
      severity: 'danger' as const,
      title: 'Form up',
      body: '',
      url: null,
      author: 'Sonreir',
      level: 'strategic' as const,
    };
    await repo.insert({
      ...base,
      id: 'n1',
      fields: { fc: 'Sonreir', doctrine: 'Harpy fleet' },
      createdAt: 1,
    });
    await repo.insert({ ...base, id: 'n2', createdAt: 2 });
    const rows = await repo.listForMaps(['m1'], 10, 'alice');
    expect(rows.map((r) => [r.id, r.fields])).toEqual([
      ['n2', null],
      ['n1', { fc: 'Sonreir', doctrine: 'Harpy fleet' }],
    ]);
  });
});
