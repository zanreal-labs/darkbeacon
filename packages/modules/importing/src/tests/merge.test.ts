import type { ConnectionDto, MapSystemDto, SignatureDto } from '@darkbeacon/shared';
import { describe, expect, it } from 'vitest';
import { apiDump, SYS, systemName } from '../test-support.js';
import {
  decideAccess,
  decideConnection,
  decideSignature,
  decideSystem,
  ownership,
  removedHere,
  type SignatureWrite,
} from '../domain/decide.js';
import { mergeFields } from '../domain/merge.js';
import { translate } from '../domain/translate.js';

interface Note {
  name: string | null;
  notes: string;
  tags: string[];
}

const merge = (
  input: Partial<Parameters<typeof mergeFields<Note>>[0]> &
    Pick<Parameters<typeof mergeFields<Note>>[0], 'here' | 'wanderer'>,
) =>
  mergeFields<Note>({
    base: null,
    hereAt: 100,
    wandererAt: 200,
    fields: ['name', 'notes', 'tags'],
    joined: ['notes', 'tags'],
    ...input,
  });

describe('merging field by field', () => {
  it('fills blanks here and ignores blanks in Wanderer on a first import', () => {
    const { patch, conflicts } = merge({
      here: { name: null, notes: 'mine', tags: [] },
      wanderer: { name: 'theirs', notes: '', tags: ['a'] },
    });
    expect(patch).toEqual({ name: 'theirs', tags: ['a'] });
    expect(conflicts).toEqual([]);
  });

  it('lets the newer side win where both have a value', () => {
    expect(
      merge({ here: { name: 'old', notes: '', tags: [] }, wanderer: { name: 'new', notes: '', tags: [] } })
        .patch,
    ).toEqual({
      name: 'new',
    });
    const kept = merge({
      here: { name: 'mine', notes: '', tags: [] },
      wanderer: { name: 'theirs', notes: '', tags: [] },
      hereAt: 300,
    });
    expect(kept.patch).toEqual({});
    expect(kept.conflicts).toEqual([
      expect.objectContaining({ field: 'name', keeps: 'here', why: 'Changed later here' }),
    ]);
    // Without a time from Wanderer the map keeps its value.
    expect(
      merge({
        here: { name: 'mine', notes: '', tags: [] },
        wanderer: { name: 'theirs', notes: '', tags: [] },
        wandererAt: null,
      }).patch,
    ).toEqual({});
  });

  it('never loses notes or labels: different ones are joined', () => {
    const { patch, conflicts } = merge({
      here: { name: null, notes: 'Ours', tags: ['a'] },
      wanderer: { name: null, notes: 'Theirs', tags: ['b'] },
      hereAt: 999,
    });
    expect(patch).toEqual({ notes: 'Ours\n\nTheirs', tags: ['a', 'b'] });
    expect(conflicts.map((c) => c.keeps)).toEqual(['wanderer', 'wanderer']);
    // Already in there: nothing to do.
    expect(
      merge({
        here: { name: null, notes: 'Ours\n\nTheirs', tags: [] },
        wanderer: { name: null, notes: 'Theirs', tags: [] },
      }).patch,
    ).toEqual({});
  });

  it('is a three-way merge against what the last import wrote', () => {
    const base: Note = { name: 'A', notes: 'Imported', tags: ['a'] };
    // Only Wanderer changed: taken. Only here changed: kept.
    expect(
      merge({ base, here: { ...base, name: 'Mine' }, wanderer: { ...base, notes: 'Imported, then edited' } })
        .patch,
    ).toEqual({
      notes: 'Imported, then edited',
    });
    // Nobody changed: nothing.
    expect(merge({ base, here: base, wanderer: base }).patch).toEqual({});
    // Both changed the notes: Wanderer's new text replaces what the import wrote, in place.
    expect(
      merge({
        base,
        here: { ...base, notes: 'Imported\nplus mine' },
        wanderer: { ...base, notes: 'Updated' },
      }).patch,
    ).toEqual({ notes: 'Updated\nplus mine' });
  });

  it('keeps the map value where both sides changed a field, however new Wanderer is', () => {
    const base: Note = { name: 'A', notes: 'Imported', tags: [] };
    const { patch, conflicts } = merge({
      base,
      here: { ...base, name: 'Mine' },
      wanderer: { ...base, name: 'Theirs', tags: ['x'] },
      hereAt: 1,
      wandererAt: 999,
      hereWins: true,
    });
    expect(patch).toEqual({ tags: ['x'] });
    expect(conflicts).toEqual([expect.objectContaining({ field: 'name', keeps: 'here' })]);
  });

  it('protects fields with a reason', () => {
    const { patch, conflicts } = merge({
      here: { name: 'Here', notes: '', tags: [] },
      wanderer: { name: 'There', notes: '', tags: [] },
      protect: { name: 'The system is locked here' },
    });
    expect(patch).toEqual({});
    expect(conflicts[0]).toMatchObject({ keeps: 'here', why: 'The system is locked here' });
  });
});

describe('import decisions', () => {
  const { plan } = translate(apiDump(), { systemName, layoutScale: 1 });
  const planned = plan.systems.find((s) => s.solarSystemId === SYS.home)!;
  const labelIds = new Map(plan.labels.map((l) => [l.key, `id-${l.name}`]));
  const systemLabelIds = new Map(plan.systemLabels.map((l) => [l.id, `sl-${l.name}`]));
  const here: MapSystemDto = {
    mapId: 'm',
    solarSystemId: SYS.home,
    position: { x: 500, y: 500 },
    customName: null,
    temporaryName: null,
    tag: 'HOME',
    status: 'unknown',
    description: 'Our notes',
    labelIds: ['id-Other'],
    systemLabelIds: ['sl-B'],
    customLabel: null,
    locked: true,
    visible: true,
    createdAt: 1,
    updatedAt: Date.parse('2026-10-12T10:00:00Z'),
  };

  it('creates a system as Wanderer has it', () => {
    const decision = decideSystem(
      planned,
      undefined,
      null,
      labelIds,
      { removeMissing: false },
      systemLabelIds,
    );
    expect(decision.action).toBe('create');
    // Wanderer's labels are Labels, its custom label the custom label, its tag a Tag.
    expect(decision.write).toMatchObject({
      status: 'home',
      customName: 'Home sweet home',
      labelIds: ['id-HQ'],
      systemLabelIds: ['sl-a', 'sl-1'],
      customLabel: 'Staging',
    });
    expect(decision.write).not.toHaveProperty('tag');
  });

  it('leaves a system made on the map as it is, listing where Wanderer differs', () => {
    for (const removeMissing of [false, true]) {
      const decision = decideSystem(planned, here, null, labelIds, { removeMissing }, systemLabelIds);
      expect(decision).toMatchObject({ action: 'unchanged', write: {}, origin: 'native' });
      // Wanderer's values are kept as the base all the same.
      expect(decision.written.customName).toBe('Home sweet home');
      expect(decision.conflicts.map((c) => c.field)).toEqual(
        expect.arrayContaining(['customName', 'status', 'description', 'customLabel']),
      );
      expect(decision.conflicts.every((c) => c.keeps === 'here')).toBe(true);
      // Where it stands is the map's layout, not a disagreement.
      expect(decision.conflicts.some((c) => c.field === 'position')).toBe(false);
    }
  });

  it("merges a system it created: Wanderer's changes taken, the map's value wins where both changed", () => {
    const base = decideSystem(
      planned,
      undefined,
      null,
      labelIds,
      { removeMissing: false },
      systemLabelIds,
    ).written;
    const mine: MapSystemDto = { ...here, ...base, locked: false, customLabel: 'Ours', updatedAt: 5_000 };
    const changed = {
      ...planned,
      fields: { ...planned.fields, customName: 'Renamed in Wanderer', customLabel: 'Theirs' },
    };
    const decision = decideSystem(
      changed,
      mine,
      base,
      labelIds,
      { removeMissing: true, importedAt: 4_000, owner: 'imported' },
      systemLabelIds,
    );
    expect(decision.origin).toBe('created');
    expect(decision.write).toEqual({ customName: 'Renamed in Wanderer' });
    expect(decision.conflicts).toEqual([
      expect.objectContaining({ field: 'customLabel', here: 'Ours', keeps: 'here' }),
    ]);
  });

  it('hides a system it created and Wanderer took off its map, only when removals are asked for', () => {
    const hidden = { ...planned, fields: { ...planned.fields, visible: false } };
    const base = decideSystem(planned, undefined, null, labelIds, { removeMissing: false }).written;
    const shown = { ...here, ...base, locked: false, updatedAt: 0 };
    const decide = (removeMissing: boolean) =>
      decideSystem(hidden, shown, base, labelIds, { removeMissing, importedAt: 1, owner: 'imported' }).write
        .visible;
    expect(decide(false)).toBeUndefined();
    expect(decide(true)).toBe(false);
  });

  it('hides a system Wanderer hid while an earlier pull kept it shown, unless changed here since', () => {
    const hidden = { ...planned, fields: { ...planned.fields, visible: false } };
    const shown = { ...here, locked: false, updatedAt: 1_000 };
    // The base already says hidden: an earlier pull without removals kept it shown here.
    const base = decideSystem(hidden, undefined, null, labelIds, { removeMissing: false }).written;
    const decide = (system: MapSystemDto, importedAt: number | null, removeMissing = true) =>
      decideSystem(hidden, system, base, labelIds, { removeMissing, importedAt, owner: 'imported' }).write
        .visible;
    expect(decide(shown, 2_000)).toBe(false);
    // Removals off, never pulled into it, locked, or shown again here after that pull: kept.
    expect(decide(shown, 2_000, false)).toBeUndefined();
    expect(decide(shown, null)).toBeUndefined();
    expect(decide({ ...shown, locked: true }, 2_000)).toBeUndefined();
    expect(decide({ ...shown, updatedAt: 3_000 }, 2_000)).toBeUndefined();
  });

  it('never hides a system made on the map, nor one linked before origins were kept', () => {
    const hidden = { ...planned, fields: { ...planned.fields, visible: false } };
    const base = decideSystem(hidden, undefined, null, labelIds, { removeMissing: false }).written;
    const shown = { ...here, locked: false, updatedAt: 1_000 };
    for (const owner of ['native', 'legacy'] as const) {
      const decision = decideSystem(hidden, shown, base, labelIds, {
        removeMissing: true,
        importedAt: 2_000,
        owner,
      });
      expect(decision.write.visible).toBeUndefined();
      expect(decision.origin).toBe(owner === 'native' ? 'native' : null);
    }
  });

  it('a system it hid and someone put back on the map is the map own from then on', () => {
    const hidden = { ...planned, fields: { ...planned.fields, visible: false } };
    const base = decideSystem(hidden, undefined, null, labelIds, { removeMissing: false }).written;
    // Added again here (a jump, by hand) after the import last wrote it.
    const back = { ...here, ...base, visible: true, locked: false, updatedAt: 3_000 };
    // Wanderer meanwhile changed its notes: nothing is written, and it is never hidden again.
    const edited = { ...hidden, fields: { ...hidden.fields, description: 'Changed in Wanderer' } };
    const decision = decideSystem(edited, back, base, labelIds, {
      removeMissing: true,
      importedAt: 2_000,
      owner: 'imported',
    });
    expect(decision).toMatchObject({ action: 'unchanged', write: {}, origin: 'native' });
  });

  it('shows a system that is not on the map, unless it was taken off here while Wanderer showed it', () => {
    const off = { ...here, visible: false, locked: false, description: 'Old notes' };
    const decision = decideSystem(planned, off, null, labelIds, { removeMissing: false }, systemLabelIds);
    expect(decision.origin).toBe('created');
    expect(decision.write).toMatchObject({ visible: true, position: planned.fields.position });
    // What the hidden record kept stays.
    expect(decision.write.description).toBeUndefined();
    const base = decideSystem(planned, undefined, null, labelIds, { removeMissing: false }).written;
    expect(decideSystem(planned, off, base, labelIds, { removeMissing: false, owner: 'native' }).action).toBe(
      'unchanged',
    );
  });

  it('tells whose an object is from its link', () => {
    expect(ownership(undefined, 'a')).toBe('native');
    expect(ownership({ localId: 'a', origin: 'created' }, 'a')).toBe('imported');
    // Another record at the same place (a connection drawn again here): the map's.
    expect(ownership({ localId: 'a', origin: 'created' }, 'b')).toBe('native');
    expect(ownership({ localId: 'a', origin: 'native' }, 'a')).toBe('native');
    expect(ownership({ localId: 'a', origin: null }, 'a')).toBe('legacy');
    expect(ownership({ localId: 'a' }, 'a')).toBe('legacy');
  });

  it('marks a connection it created end of life from Wanderer but never clears a mark made here', () => {
    const eol = plan.connections.find((c) => c.fields.timeStatus === 'eol')!;
    const normal = { ...eol, fields: { ...eol.fields, timeStatus: 'normal' as const, eolAt: null } };
    const base = decideConnection(normal, undefined, null).written;
    const fresh: ConnectionDto = {
      id: 'c',
      mapId: 'm',
      source: eol.source,
      target: eol.target,
      type: 'wormhole',
      timeStatus: 'normal',
      massStatus: 'fresh',
      shipSize: normal.fields.shipSize,
      massSaved: false,
      dangerous: false,
      bubbled: 'none',
      eolAt: null,
      massStatusAt: null,
      createdAt: 1,
      updatedAt: Date.parse('2026-10-12T12:00:00Z'),
    };
    const decision = decideConnection(eol, fresh, base, 'imported');
    expect(decision.write).toMatchObject({ timeStatus: 'eol', eolAt: eol.fields.eolAt });
    expect(
      decideConnection(normal, { ...fresh, timeStatus: 'eol', eolAt: 5 }, base, 'imported').write.timeStatus,
    ).toBeUndefined();
    // Drawn on the map: Wanderer's EOL is listed, not written.
    const native = decideConnection(eol, fresh, null);
    expect(native).toMatchObject({ action: 'unchanged', write: {}, origin: 'native' });
    expect(native.conflicts).toEqual(
      expect.arrayContaining([expect.objectContaining({ field: 'timeStatus', keeps: 'here' })]),
    );
    expect(native.conflicts.every((c) => c.keeps === 'here')).toBe(true);
  });

  it('merges a signature it created: notes joined, a link made here kept', () => {
    const sig = plan.signatures.find((s) => s.eveId === 'DEF-456')!;
    const base: SignatureWrite = { ...sig.fields, group: 'unknown', name: null, description: '' };
    const mine: SignatureDto = {
      id: 's',
      mapId: 'm',
      solarSystemId: SYS.home,
      eveId: 'DEF-456',
      group: 'unknown',
      type: null,
      name: null,
      description: 'Ran it',
      connectionId: 'c-here',
      createdAt: 1,
      updatedAt: 2,
    };
    const decision = decideSignature(sig, mine, base, null, 'imported');
    expect(decision.write).toEqual({
      group: 'relic',
      name: 'Forgotten Perimeter Coronation Platform',
      description: 'Ran it\n\nHacked half',
    });
    // Scanned on the map: left as it is.
    expect(decideSignature(sig, mine, null, null)).toMatchObject({ action: 'unchanged', origin: 'native' });
    expect(decideSignature(sig, mine, base, null, 'native').write).toEqual({});
  });

  it('adds missing access rules, follows rules it added, keeps the map own ones', () => {
    const rule = plan.access.find((r) => r.key === 'character:2112625428')!;
    expect(decideAccess(rule, undefined, null).action).toBe('create');
    const existing = {
      id: 'r1',
      mapId: 'm',
      subjectKind: 'character' as const,
      subjectId: '2112625428',
      guildId: null,
      role: 'member' as const,
      createdAt: 1,
    };
    expect(decideAccess(rule, existing, null)).toMatchObject({
      action: 'unchanged',
      conflict: { keeps: 'here' },
    });
    expect(decideAccess(rule, existing, { role: 'member', ruleId: 'r1' }).action).toBe('replace');
    expect(decideAccess(rule, { ...existing, role: 'admin' }, null).action).toBe('unchanged');
  });
});

describe('signatures deleted on the map', () => {
  const key = '31002531:PKM-342';
  const deletedAt = Date.parse('2026-10-14T12:00:00Z');
  const tombstones = new Map([[key, { deletedAt }]]);
  const at = (iso: string | null) => (iso === null ? null : Date.parse(iso));

  it('are not added again while Wanderer has not changed them since', () => {
    const wanderer = (iso: string | null) => ({ key, remoteUpdatedAt: at(iso), seenAt: at(iso) });
    expect(removedHere(wanderer('2026-10-14T11:59:00Z'), new Map(), tombstones)).toBe(true);
    // Wanderer gave no time: the deletion here stands.
    expect(removedHere(wanderer(null), new Map(), tombstones)).toBe(true);
    // Scanned again in Wanderer after it was deleted here: it comes back.
    expect(removedHere(wanderer('2026-10-14T12:05:00Z'), new Map(), tombstones)).toBe(false);
    // Never deleted, or here again (pasted anew): merged as usual.
    expect(removedHere({ key: '31002531:EHX-232', remoteUpdatedAt: 0 }, new Map(), tombstones)).toBe(false);
    expect(removedHere(wanderer(null), new Map([[key, {}]]), tombstones)).toBe(false);
  });

  it('come back after the sweeper let them expire, once Wanderer has seen them since the expiry counted', () => {
    // Expired at noon, last seen here the day before at 11:00.
    const expired = new Map([[key, { deletedAt, expiredFrom: Date.parse('2026-10-13T11:00:00Z') }]]);
    const wanderer = (iso: string | null) => ({ key, remoteUpdatedAt: at(iso), seenAt: at(iso) });
    // Re-pasted in Wanderer after that (before the deletion, too): back, to be judged again.
    expect(removedHere(wanderer('2026-10-13T17:56:00Z'), new Map(), expired)).toBe(false);
    expect(removedHere(wanderer('2026-10-14T12:05:00Z'), new Map(), expired)).toBe(false);
    // Not seen in Wanderer since: stays out, so the sweeper and the sync do not take turns.
    expect(removedHere(wanderer('2026-10-13T11:00:00Z'), new Map(), expired)).toBe(true);
    // Wanderer gave no time of its own (the read time stands in for it): stays out.
    expect(
      removedHere(
        { key, remoteUpdatedAt: Date.parse('2026-10-14T13:00:00Z'), seenAt: null },
        new Map(),
        expired,
      ),
    ).toBe(true);
    // An expiry from before the reason was kept with its time: any time Wanderer gives brings it back.
    const unknown = new Map([[key, { deletedAt, expiredFrom: null }]]);
    expect(removedHere(wanderer('2026-10-01T00:00:00Z'), new Map(), unknown)).toBe(false);
  });
});
