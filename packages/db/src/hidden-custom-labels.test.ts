import { expect, it } from 'vitest';
import { clearHiddenCustomLabels } from '../migrations/mapping/2000_hidden_custom_labels.js';
import { describeEachDialect } from './testing.js';

interface Tables {
  maps: {
    id: string;
    slug: string;
    name: string;
    owner_account_id: string;
    settings: string;
    labels: string;
    created_at: number;
    updated_at: number;
  };
  map_systems: {
    map_id: string;
    solar_system_id: number;
    x: number;
    y: number;
    status: string;
    description: string;
    label_ids: string;
    locked: number;
    visible: number;
    custom_label: string | null;
    created_at: number;
    updated_at: number;
  };
}

describeEachDialect('migration mapping/2000_hidden_custom_labels', (t) => {
  const db = () => t.db.db<Tables>();
  const system = (id: number, visible: boolean, customLabel: string | null) =>
    db()
      .insertInto('map_systems')
      .values({
        map_id: 'm',
        solar_system_id: id,
        x: 0,
        y: 0,
        status: 'unknown',
        description: '',
        label_ids: '[]',
        locked: 0,
        visible: visible ? 1 : 0,
        custom_label: customLabel,
        created_at: 1,
        updated_at: 1,
      })
      .execute();

  it('clears the custom labels of hidden systems and keeps those of shown ones', async () => {
    await db()
      .insertInto('maps')
      .values({
        id: 'm',
        slug: 'm',
        name: 'm',
        owner_account_id: 'alice',
        settings: '{}',
        labels: '[]',
        created_at: 1,
        updated_at: 1,
      })
      .execute();
    await system(31000001, true, 'bait');
    await system(31000002, false, 'old');
    await system(31000003, false, null);

    expect(await clearHiddenCustomLabels(t.db.db())).toBe(1);
    const rows = await db()
      .selectFrom('map_systems')
      .select(['solar_system_id', 'custom_label'])
      .orderBy('solar_system_id')
      .execute();
    expect(rows.map((r) => [Number(r.solar_system_id), r.custom_label])).toEqual([
      [31000001, 'bait'],
      [31000002, null],
      [31000003, null],
    ]);
    expect(await clearHiddenCustomLabels(t.db.db())).toBe(0);
  });
});
