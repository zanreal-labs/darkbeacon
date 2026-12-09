import { beforeEach, expect, it } from 'vitest';
import { describeEachDialect } from '@darkbeacon/db/testing';
import { KyselyContactListStore } from './kysely-contact-lists.js';

describeEachDialect('contact list store', (ctx) => {
  let store: KyselyContactListStore;
  beforeEach(() => {
    store = new KyselyContactListStore(ctx.db);
  });

  it('keeps one list per owner, replaces it, lists and removes owners', async () => {
    const corp = {
      kind: 'corporation' as const,
      id: 98000001,
      pages: [{ etag: '"p1"', contacts: [{ id: 2_112_000_001, standing: -10 }] }],
      checkedAt: 1_000,
      expiresAt: 301_000,
    };
    await store.save(corp);
    await store.save({ ...corp, kind: 'alliance', id: 99000001 });
    await store.save({ ...corp, kind: 'character', id: 2_123_456_789, pages: [] });
    await store.save({ ...corp, pages: [{ etag: '"p2"', contacts: [] }], checkedAt: 2_000 });

    expect(await store.lists([{ kind: 'corporation', id: 98000001 }])).toEqual([
      { ...corp, pages: [{ etag: '"p2"', contacts: [] }], checkedAt: 2_000 },
    ]);
    // Same id, other kind: not mixed up.
    expect(await store.lists([{ kind: 'character', id: 98000001 }])).toEqual([]);
    expect((await store.owners()).map((o) => `${o.kind}:${o.id}`).sort()).toEqual([
      'alliance:99000001',
      'character:2123456789',
      'corporation:98000001',
    ]);
    await store.remove([
      { kind: 'character', id: 2_123_456_789 },
      { kind: 'alliance', id: 99000001 },
    ]);
    expect((await store.owners()).map((o) => `${o.kind}:${o.id}`)).toEqual(['corporation:98000001']);
  });
});
