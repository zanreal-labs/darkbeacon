import { describe, expect, it, vi } from 'vitest';
import type { CharacterDto, LabelDto, MapRole, SystemLabelDto } from '@darkbeacon/shared';
import type { MenuItem } from '../components/ContextMenu';
import { mapPermissions } from '../lib/roles';
import type { SlotEntry } from '../plugins/registry';
import { connectionFixture, MAP_ID, systemFixture } from '../test/fixtures';
import { connectionMenu, paneMenu, systemMenu } from './menus';
import { selectionMenu } from './menus/selection';
import type { MapStore } from './useMapStore';

const store = () => ({
  updateSystem: vi.fn<MapStore['updateSystem']>(),
  removeSystem: vi.fn<MapStore['removeSystem']>(),
  updateConnection: vi.fn<MapStore['updateConnection']>(),
  removeConnection: vi.fn<MapStore['removeConnection']>(),
});

const LABELS: LabelDto[] = [
  { id: 'l1', name: 'Scouted', color: '#3b82f6', description: '' },
  { id: 'l2', name: 'Rolling', color: '#f59e0b', description: '' },
] as LabelDto[];

const SYSTEM_LABELS: SystemLabelDto[] = [
  { id: 'wh1', name: 'WH1', description: '' },
  { id: 'wh2', name: 'WH2', description: 'Static to high-sec' },
];

const pilot = (id: number, name: string, canSetWaypoints = true): CharacterDto => ({
  id,
  name,
  corporationId: 1,
  allianceId: null,
  tokenValid: true,
  linkedAt: 0,
  canSetWaypoints,
});

/** Top-level rows as text, separators as "—". */
const rows = (items: MenuItem[]) =>
  items.map((i) => (i.kind === 'separator' ? '—' : 'label' in i ? i.label : i.kind));
const sub = (items: MenuItem[], label: string) => {
  const item = items.find((i) => i.kind === 'submenu' && i.label === label);
  if (item?.kind !== 'submenu') throw new Error(`no submenu ${label}`);
  return item.items;
};
const pick = (items: MenuItem[], label: string) => {
  const item = items.find((i) => 'label' in i && i.label === label);
  if (!item || !('onSelect' in item)) throw new Error(`no item ${label}`);
  item.onSelect();
};

function system(role: MapRole, extra: Parameters<typeof systemFixture>[1] = {}, more = {}) {
  const commands = store();
  const items = systemMenu({
    mapId: MAP_ID,
    system: systemFixture(31000005, { labelIds: ['l1'], ...extra }),
    name: 'J123456',
    labels: LABELS,
    systemLabels: SYSTEM_LABELS,
    can: mapPermissions(role),
    store: commands,
    plugins: [],
    onManageLabels: () => {},
    onManageTags: () => {},
    ...more,
  });
  return { items, commands };
}

describe('system menu', () => {
  it('shows a viewer only what a viewer can do', () => {
    expect(rows(system('viewer').items)).toEqual(['Links']);
    const withPilot = system('viewer', {}, { characters: [pilot(1, 'Ayla Vex')] }).items;
    expect(rows(withPilot)).toEqual(['Route', 'Links']);
    // One character: each way is one click.
    const route = sub(withPilot, 'Route');
    expect(rows(route)).toEqual(['Set destination', 'Add waypoint', 'Add waypoint first']);
    expect(route.every((item) => item.kind === 'action')).toBe(true);
  });

  it('toggles map hubs for members and own hubs for everyone', () => {
    const toggle = vi.fn();
    const hubs = {
      trade: [],
      map: [{ solarSystemId: 31000005, name: 'J123456', security: -1, kind: 'map' as const, near: null }],
      personal: [],
    };
    const viewer = system('viewer', {}, { routes: { hubs, canEdit: false, toggle } }).items;
    expect(rows(viewer)).toEqual(['Route', 'Links']);
    expect(rows(sub(viewer, 'Route'))).toEqual(['My hub']);
    const member = system('member', {}, { routes: { hubs, canEdit: true, toggle } }).items;
    const mapHub = sub(member, 'Route').find((i) => i.kind === 'check' && i.label === 'Map hub');
    if (mapHub?.kind !== 'check') throw new Error('Map hub');
    expect(mapHub.checked).toBe(true);
    mapHub.onSelect();
    expect(toggle).toHaveBeenCalledWith('map', { solarSystemId: 31000005, name: 'J123456' }, false);
  });

  it('lets anyone set their own standing towards the holder, and go back to their contacts', () => {
    const set: Array<number | null> = [];
    const holder = (standing: number | null, overridden: boolean) => ({
      holder: { id: 1354830081, name: 'Goonswarm Federation', ticker: 'CONDI' },
      standing,
      overridden,
      set: (v: number | null) => void set.push(v),
    });
    const items = system('viewer', {}, { holder: holder(5, false) }).items;
    expect(rows(items)).toEqual(['Standing towards [CONDI]', 'Links']);
    const choices = sub(items, 'Standing towards [CONDI]');
    expect(rows(choices)).toEqual([
      'Excellent (+10)',
      'Good (+5)',
      'Neutral (0)',
      'Bad (-5)',
      'Terrible (-10)',
    ]);
    pick(choices, 'Terrible (-10)');
    const overridden = sub(
      system('viewer', {}, { holder: holder(-10, true) }).items,
      'Standing towards [CONDI]',
    );
    pick(overridden, 'Use my contacts again');
    expect(set).toEqual([-10, null]);
  });

  it('keeps the member top level short: details in submenus, remove last', () => {
    const { items } = system('member');
    expect(rows(items)).toEqual([
      'Status',
      'Labels',
      'Tags',
      'Rename',
      '—',
      'Route',
      'Links',
      '—',
      'Remove from map',
    ]);
    expect(items.filter((i) => i.kind !== 'separator').length).toBeLessThanOrEqual(8);
    expect(rows(sub(items, 'Labels'))).toEqual(['Custom label', '—', 'WH1', 'WH2 — Static to high-sec']);
    expect(rows(sub(items, 'Tags'))).toEqual(['Scouted', 'Rolling']);
  });

  it('gives managers Lock, "Manage labels" and "Manage tags" at the bottom of their submenus', () => {
    const { items } = system('manager');
    expect(rows(items)).toContain('Lock');
    expect(rows(sub(items, 'Labels'))).toEqual([
      'Custom label',
      '—',
      'WH1',
      'WH2 — Static to high-sec',
      '—',
      'Manage labels',
    ]);
    expect(rows(sub(items, 'Tags'))).toEqual(['Scouted', 'Rolling', '—', 'Manage tags']);
  });

  it('labels: the custom label first, toggles, Clear and Remove only when there is something', () => {
    const { items, commands } = system('member', { systemLabelIds: ['wh2'], customLabel: 'bait' });
    const labels = sub(items, 'Labels');
    expect(rows(labels)).toEqual([
      'Custom label',
      'Remove custom label',
      '—',
      'WH1',
      'WH2 — Static to high-sec',
      '—',
      'Clear',
    ]);
    // The submenu row names what is on.
    const row = items.find((i) => i.kind === 'submenu' && i.label === 'Labels');
    expect(row?.kind === 'submenu' && row.hint).toBe('WH2 bait');
    expect(labels.filter((i) => i.kind === 'check' && i.checked).map((i) => 'label' in i && i.label)).toEqual(
      ['WH2 — Static to high-sec'],
    );

    pick(labels, 'WH1');
    expect(commands.updateSystem).toHaveBeenLastCalledWith(31000005, { systemLabelIds: ['wh2', 'wh1'] });
    pick(labels, 'WH2 — Static to high-sec');
    expect(commands.updateSystem).toHaveBeenLastCalledWith(31000005, { systemLabelIds: [] });
    pick(labels, 'Clear');
    expect(commands.updateSystem).toHaveBeenLastCalledWith(31000005, { systemLabelIds: [] });
    pick(labels, 'Remove custom label');
    expect(commands.updateSystem).toHaveBeenLastCalledWith(31000005, { customLabel: null });

    const custom = labels[0]!;
    if (custom.kind !== 'input') throw new Error('no field');
    expect(custom).toMatchObject({ value: 'bait', maxLength: 16 });
    custom.onSubmit('scout');
    expect(commands.updateSystem).toHaveBeenLastCalledWith(31000005, { customLabel: 'scout' });
    custom.onSubmit('');
    expect(commands.updateSystem).toHaveBeenLastCalledWith(31000005, { customLabel: null });
  });

  it('a locked system offers Unlock and neither Remove nor Hide', () => {
    const r = rows(system('manager', { locked: true }).items);
    expect(r).toContain('Unlock');
    expect(r).not.toContain('Remove from map');
    expect(r).not.toContain('Hide from routes');
  });

  describe('on a shared map, a system locked on a map it merges', () => {
    const onCorpA = {
      locked: true,
      lockedBy: 'source' as const,
      lockedOn: [{ sourceId: 'a', name: 'Corp A' }],
    };
    const action = (items: MenuItem[], label: string) => {
      const item = items.find((i) => i.kind === 'action' && i.label === label);
      if (item?.kind !== 'action') throw new Error(`no action ${label}`);
      return item;
    };

    it('says where it is locked, offers no Lock, Remove or Hide, and does nothing when picked', () => {
      // Even the shared map's own manager: the lock is Corp A's.
      for (const role of ['member', 'manager'] as const) {
        const { items, commands } = system(role, onCorpA, { managesSource: () => false });
        const r = rows(items);
        expect(r).not.toContain('Lock');
        expect(r).not.toContain('Unlock');
        expect(r).not.toContain('Remove from map');
        expect(r).not.toContain('Hide from routes');
        const held = action(items, 'Locked on Corp A');
        expect(held).toMatchObject({ disabled: true, title: 'Only a manager of Corp A can unlock it' });
        held.onSelect();
        expect(commands.updateSystem).not.toHaveBeenCalled();
      }
      expect(rows(system('viewer', onCorpA).items)).not.toContain('Locked on Corp A');
    });

    it('offers Unlock to a manager of that map, which unlocks it there', () => {
      const { items, commands } = system('member', onCorpA, { managesSource: (id: string) => id === 'a' });
      expect(action(items, 'Unlock')).toMatchObject({
        hint: 'Corp A',
        title: 'Unlocks the system on Corp A',
      });
      expect(rows(items)).not.toContain('Remove from map');
      pick(items, 'Unlock');
      expect(commands.updateSystem).toHaveBeenCalledWith(31000005, { locked: false });
    });

    it('lifts the shared map’s own lock first, for its managers', () => {
      const both = { ...onCorpA, lockedBy: 'here' as const };
      expect(rows(system('member', both).items)).not.toContain('Unlock');
      const { items, commands } = system('manager', both);
      expect(action(items, 'Unlock').hint).toBeUndefined();
      pick(items, 'Unlock');
      expect(commands.updateSystem).toHaveBeenCalledWith(31000005, { locked: false });
    });
  });

  it('marks the current status and sets another; toggles tags', () => {
    const { items, commands } = system('member', { status: 'hostile' });
    const status = sub(items, 'Status');
    expect(status.filter((i) => i.kind === 'radio' && i.checked).map((i) => 'label' in i && i.label)).toEqual(
      ['Hostile'],
    );
    pick(status, 'Friendly');
    expect(commands.updateSystem).toHaveBeenCalledWith(31000005, { status: 'friendly' });

    const tags = sub(items, 'Tags');
    pick(tags, 'Scouted');
    pick(tags, 'Rolling');
    expect(commands.updateSystem).toHaveBeenCalledWith(31000005, { labelIds: [] });
    expect(commands.updateSystem).toHaveBeenCalledWith(31000005, { labelIds: ['l1', 'l2'] });
  });

  it('saves the name from its field, an empty field clears it; the old free-text tag is gone', () => {
    const { items, commands } = system('member', { tag: 'C3a' });
    const field = (label: string) => {
      const item = items.find((i) => i.kind === 'input' && i.label === label);
      if (item?.kind !== 'input') throw new Error(label);
      return item;
    };
    expect(items.some((i) => 'label' in i && i.label === 'Tag')).toBe(false);
    field('Rename').onSubmit('Home');
    field('Rename').onSubmit('');
    expect(commands.updateSystem).toHaveBeenCalledWith(31000005, { customName: 'Home' });
    expect(commands.updateSystem).toHaveBeenCalledWith(31000005, { customName: null });
  });

  it('routes several characters separately and leaves out those without the EVE grant', () => {
    const { items } = system(
      'member',
      {},
      {
        characters: [pilot(1, 'Ayla Vex'), pilot(2, 'Bren Tal'), pilot(3, 'No Scope', false)],
      },
    );
    const route = sub(items, 'Route');
    expect(rows(route).slice(0, 3)).toEqual(['Set destination', 'Add waypoint', 'Add waypoint first']);
    // Several: the way first, then all or one of them, which sends at once.
    const destination = sub(route, 'Set destination');
    expect(rows(destination)).toEqual(['All characters', '—', 'Ayla Vex', 'Bren Tal']);
    expect(
      destination.filter((item) => item.kind !== 'separator').every((item) => item.kind === 'action'),
    ).toBe(true);
    expect(rows(sub(route, 'Add waypoint first'))).toEqual(['All characters', '—', 'Ayla Vex', 'Bren Tal']);
  });

  it('offers only the characters in game, and says so when none is', () => {
    const characters = [pilot(1, 'Ayla Vex'), pilot(2, 'Bren Tal'), pilot(3, 'Cara Dun')];
    const online = (ids: number[]) =>
      sub(system('member', {}, { characters, onlineCharacterIds: new Set(ids) }).items, 'Route');
    expect(rows(sub(online([1, 3]), 'Set destination'))).toEqual([
      'All characters',
      '—',
      'Ayla Vex',
      'Cara Dun',
    ]);
    // One online: it acts at once, for that one.
    const one = online([2]).find((i) => 'label' in i && i.label === 'Set destination');
    expect(one?.kind).toBe('action');
    expect(rows(online([]))[0]).toBe('No character online');
  });

  it('puts plugin items into one "More" submenu at the bottom', () => {
    const entry = { key: 'p:1', pluginId: 'p', title: 'Ping', order: 0, component: () => null };
    const { items } = system('member', {}, { plugins: [entry] as SlotEntry<'systemContextMenu'>[] });
    expect(rows(items).slice(-4)).toEqual(['Links', 'More', '—', 'Remove from map']);
    expect(rows(sub(items, 'More'))).toEqual(['custom']);
  });
});

describe('connection menu', () => {
  const menu = (role: MapRole, extra: Parameters<typeof connectionFixture>[3] = {}) => {
    const commands = store();
    const items = connectionMenu({
      mapId: MAP_ID,
      connection: connectionFixture('c1', 1, 2, extra),
      names: { source: 'J123456', target: 'Jita' },
      can: mapPermissions(role),
      store: commands,
      plugins: [],
      accountId: 'bob',
    });
    return { items, commands };
  };

  it('has submenus for the states, two toggles and remove last', () => {
    const { items } = menu('member');
    expect(rows(items)).toEqual([
      'Mass stability',
      'Reliable lifetime',
      'Size',
      'Bubbled',
      'Type',
      '—',
      'Dangerous',
      'Mass saved',
      'Rolling',
      'Notify when EOL',
      'Link signatures',
      '—',
      'Remove connection',
    ]);
    // In the game's words (Show Info).
    expect(rows(sub(items, 'Mass stability'))).toEqual([
      'More than 50% remaining',
      'Less than 50% remaining',
      'Less than 10% remaining',
    ]);
    expect(rows(sub(items, 'Reliable lifetime'))).toEqual([
      'Less than 1 day remaining',
      'Less than 4 hours remaining',
      'Less than 1 hour remaining',
      'Expired, closure imminent',
    ]);
  });

  it('locks and unlocks for managers; a locked connection is read-only for members', () => {
    const { items } = menu('member');
    expect(rows(items)).not.toContain('Lock');
    const managed = menu('manager');
    expect(rows(managed.items)).toContain('Lock');
    pick(managed.items, 'Lock');
    expect(managed.commands.updateConnection.mock.calls).toEqual([['c1', { locked: true }]]);
    const locked = { locked: true };
    expect(rows(menu('member', locked).items)).not.toContain('Remove connection');
    expect(rows(menu('manager', locked).items)).toContain('Unlock');
    expect(rows(sub(items, 'Bubbled'))).toEqual(['None', 'Near J123456', 'Near Jita', 'Both ends']);
  });

  it('offers the game sizes S, M, L and XL; XL covers the freighter and the capital holes', () => {
    const checked = (items: MenuItem[]) =>
      items.filter((i) => i.kind === 'radio' && i.checked).map((i) => ('label' in i ? i.label : ''));
    const size = sub(menu('member').items, 'Size');
    expect(rows(size)).toEqual(['Small', 'Medium', 'Large', 'Extra large']);
    expect(size.map((i) => ('hint' in i ? i.hint : null))).toEqual(['S', 'M', 'L', 'XL']);
    expect(checked(size)).toEqual(['Large']);
    for (const shipSize of ['xlarge', 'capital'] as const) {
      const { items, commands } = menu('member', { shipSize });
      expect(checked(sub(items, 'Size'))).toEqual(['Extra large']);
      expect((items.find((i) => i.kind === 'submenu' && i.label === 'Size') as { hint?: string }).hint).toBe(
        'XL',
      );
      pick(sub(items, 'Size'), 'Extra large');
      expect(commands.updateConnection.mock.calls).toEqual([['c1', { shipSize: 'capital' }]]);
    }
  });

  it('marks a hole as rolling and clears it, like mass saved', () => {
    const off = menu('member');
    pick(off.items, 'Rolling');
    expect(off.commands.updateConnection.mock.calls).toEqual([['c1', { rolling: true }]]);
    const on = menu('member', { rolling: true });
    expect(on.items.find((i) => 'label' in i && i.label === 'Rolling')).toMatchObject({ checked: true });
    pick(on.items, 'Rolling');
    expect(on.commands.updateConnection.mock.calls).toEqual([['c1', { rolling: false }]]);
  });

  it('leaves a connection locked on a merged map to that map’s managers', () => {
    const onCorpA = {
      locked: true,
      lockedBy: 'source' as const,
      lockedOn: [{ sourceId: 'a', name: 'Corp A' }],
    };
    const shared = (role: MapRole, manages: boolean) => {
      const commands = store();
      const items = connectionMenu({
        mapId: MAP_ID,
        connection: connectionFixture('c1', 1, 2, onCorpA),
        names: { source: 'J123456', target: 'Jita' },
        can: mapPermissions(role),
        store: commands,
        plugins: [],
        managesSource: () => manages,
      });
      return { items, commands };
    };
    const outsider = rows(shared('manager', false).items);
    expect(outsider).toContain('Locked on Corp A');
    for (const gone of ['Mass stability', 'Dangerous', 'Unlock', 'Remove connection'])
      expect(outsider).not.toContain(gone);
    const { items, commands } = shared('member', true);
    expect(rows(items)).toEqual(
      expect.arrayContaining(['Mass stability', 'Dangerous', 'Unlock', 'Remove connection']),
    );
    pick(items, 'Unlock');
    expect(commands.updateConnection).toHaveBeenCalledWith('c1', { locked: false });
  });

  it('colours the mass options like the line on the map', () => {
    const mass = sub(menu('member').items, 'Mass stability');
    expect(mass.map((i) => i.kind === 'radio' && i.swatch?.color)).toEqual([
      'var(--dbk-edge-color)',
      'var(--dbk-edge-mass-reduced)',
      'var(--dbk-edge-mass-critical)',
    ]);
  });

  it('updates the connection', () => {
    const { items, commands } = menu('member');
    pick(sub(items, 'Mass stability'), 'Less than 10% remaining');
    pick(sub(items, 'Reliable lifetime'), 'Less than 4 hours remaining');
    pick(sub(items, 'Reliable lifetime'), 'Less than 1 hour remaining');
    pick(sub(items, 'Reliable lifetime'), 'Expired, closure imminent');
    pick(sub(items, 'Bubbled'), 'Near Jita');
    pick(items, 'Dangerous');
    pick(items, 'Remove connection');
    expect(commands.updateConnection.mock.calls).toEqual([
      ['c1', { massStatus: 'critical' }],
      ['c1', { timeStatus: 'eol', lifetime: null }],
      ['c1', { timeStatus: 'eol', lifetime: '1h' }],
      ['c1', { timeStatus: 'eol', lifetime: 'expired' }],
      ['c1', { bubbled: 'target' }],
      ['c1', { dangerous: true }],
    ]);
    expect(commands.removeConnection).toHaveBeenCalledWith('c1', { withSignatures: false });
  });

  it('toggles the viewer\u2019s own Notify when EOL in one click; not on a merged map', () => {
    const notify = (items: MenuItem[]) =>
      items.find((i) => i.kind === 'check' && i.label === 'Notify when EOL') as
        Extract<MenuItem, { kind: 'check' }> | undefined;
    const off = menu('member');
    expect(notify(off.items)?.checked).toBe(false);
    pick(off.items, 'Notify when EOL');
    expect(off.commands.updateConnection.mock.calls).toEqual([['c1', { notifyEol: true }]]);
    // Someone else's does not check it for the viewer; their own does.
    expect(notify(menu('member', { notifyEolBy: ['mia'] }).items)?.checked).toBe(false);
    const on = menu('member', { notifyEolBy: ['mia', 'bob'] });
    expect(notify(on.items)?.checked).toBe(true);
    pick(on.items, 'Notify when EOL');
    expect(on.commands.updateConnection.mock.calls).toEqual([['c1', { notifyEol: false }]]);
    // Viewers, a member on a connection locked here, and a merged map's connections: not offered.
    expect(rows(menu('viewer').items)).not.toContain('Notify when EOL');
    expect(rows(menu('member', { locked: true }).items)).not.toContain('Notify when EOL');
    const merged = menu('member', {
      provenance: { sources: ['a'], updatedBy: 'a', updatedAt: 0, writable: true },
    });
    expect(rows(merged.items)).not.toContain('Notify when EOL');
  });

  it('leaves out wormhole states on a gate, and everything for a viewer', () => {
    expect(rows(menu('member', { type: 'gate' }).items)).toEqual([
      'Bubbled',
      'Type',
      '—',
      'Dangerous',
      '—',
      'Remove connection',
    ]);
    expect(menu('viewer').items).toEqual([]);
  });
});

describe('pane menu', () => {
  it('adds a system for members; everyone can fit the chain and center on themselves', () => {
    const ctx = { onAddSystem: vi.fn(), onFitChain: vi.fn(), onCenterOnMe: vi.fn() };
    expect(rows(paneMenu({ ...ctx, can: mapPermissions('viewer') }))).toEqual([
      'Fit chain',
      'Center on me',
      '—',
      'Wormhole types',
    ]);
    const member = paneMenu({ ...ctx, can: mapPermissions('member') });
    expect(rows(member)).toEqual([
      'Add system here',
      '—',
      'Fit chain',
      'Center on me',
      '—',
      'Wormhole types',
    ]);
    pick(member, 'Fit chain');
    expect(ctx.onFitChain).toHaveBeenCalledOnce();
  });

  it('offers to undo the last gesture and to paste copied systems', () => {
    const ctx = { onAddSystem: vi.fn(), onFitChain: vi.fn(), onCenterOnMe: vi.fn() };
    const onUndo = vi.fn();
    const items = paneMenu({
      ...ctx,
      can: mapPermissions('member'),
      undoLabel: 'Removed J123456',
      onUndo,
      onPaste: vi.fn(),
    });
    expect(rows(items)).toEqual([
      'Undo removed J123456',
      '—',
      'Add system here',
      'Paste systems here',
      '—',
      'Fit chain',
      'Center on me',
      '—',
      'Wormhole types',
    ]);
    pick(items, 'Undo removed J123456');
    expect(onUndo).toHaveBeenCalledOnce();
  });
});

describe('system menu links and pings', () => {
  const JITA = {
    id: 30000142,
    name: 'Jita',
    regionName: 'The Forge',
    constellationName: 'Kimotoro',
    security: 0.9,
    whClass: 7,
    statics: [],
    effect: null,
  };
  const HOLE = { ...JITA, id: 31000005, name: 'J123456', regionName: 'A-R00001', whClass: 3 };

  it('links Dotlan where the viewer asked, Anoikis for wormholes, and copies the custom name there', () => {
    const open = vi.fn();
    vi.stubGlobal('window', { open });
    const kspace = system('viewer', {}, { info: JITA, dotlan: 'sov' }).items;
    // The map calls it J123456 here: Links copies that, the menu's own item the real name.
    expect(rows(sub(kspace, 'Links'))).toEqual(['zKillboard', 'Dotlan', '—', 'Copy name']);
    pick(sub(kspace, 'Links'), 'Dotlan');
    expect(open).toHaveBeenLastCalledWith(
      'https://evemaps.dotlan.net/map/The_Forge/Jita#sov',
      '_blank',
      'noopener,noreferrer',
    );
    const wormhole = system('viewer', {}, { info: HOLE, dotlan: 'sov' }).items;
    expect(rows(sub(wormhole, 'Links'))).toEqual(['zKillboard', 'Dotlan', 'Anoikis']);
    pick(sub(wormhole, 'Links'), 'Dotlan');
    expect(open).toHaveBeenLastCalledWith(
      'https://evemaps.dotlan.net/system/J123456',
      '_blank',
      'noopener,noreferrer',
    );
    vi.unstubAllGlobals();
  });

  it('sets no destination in wormhole space, where EVE routes nowhere', () => {
    const items = system('viewer', {}, { info: HOLE, characters: [pilot(1, 'Ayla Vex')] }).items;
    expect(rows(items)).toEqual(['Copy system name', 'Links']);
  });

  it('copies the real system name, not the one the map shows', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const notify = vi.fn();
    const items = system('viewer', { customName: 'Farm' }, { info: HOLE, name: 'Farm', notify }).items;
    pick(items, 'Copy system name');
    await vi.waitFor(() => expect(notify).toHaveBeenCalled());
    expect(writeText).toHaveBeenCalledWith('J123456');
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ title: 'Copied J123456' }));
    vi.unstubAllGlobals();
  });

  it('pings about the system, and cancels a rally kept from before on its own system', () => {
    const onPing = vi.fn();
    const onCancelRally = vi.fn();
    const plain = system('member', {}, { ping: { onPing, onCancelRally } }).items;
    expect(rows(plain)).toContain('Ping');
    expect(rows(plain)).not.toContain('Call a rally here');
    pick(plain, 'Ping');
    expect(onPing).toHaveBeenCalledOnce();
    // Viewers cannot alert the map.
    expect(rows(system('viewer', {}, { ping: { onPing } }).items)).not.toContain('Ping');
    // Nor members, on a map whose admins keep pings for managers.
    expect(rows(system('member', {}, { ping: { onPing, canPing: false } }).items)).not.toContain('Ping');

    const rally = {
      id: 'p1',
      mapId: MAP_ID,
      solarSystemId: 31000005,
      type: 'rally' as const,
      message: '',
      createdBy: 'a',
      createdByName: null,
      characterId: null,
      characterName: null,
      createdAt: 0,
    };
    const here = system('member', {}, { ping: { onPing, rally, onCancelRally } }).items;
    expect(rows(here)).toContain('Cancel the old rally');
    expect(rows(here)).not.toContain('Remove from map');
    pick(here, 'Cancel the old rally');
    expect(onCancelRally).toHaveBeenCalledWith('p1');
    // Cancelling a rally kept from before stays with whoever may change the map.
    expect(
      rows(system('member', {}, { ping: { onPing, rally, onCancelRally, canPing: false } }).items),
    ).toEqual(expect.arrayContaining(['Cancel the old rally']));
    const elsewhere = system(
      'member',
      {},
      { ping: { onPing, rally: { ...rally, solarSystemId: 1 }, onCancelRally } },
    );
    expect(rows(elsewhere.items)).not.toContain('Cancel the old rally');
    expect(rows(elsewhere.items)).toContain('Remove from map');
  });
});

describe('selection menu', () => {
  const statusOptions = [
    { value: 'unknown' as const, label: 'Unknown' },
    { value: 'hostile' as const, label: 'Hostile' },
  ];
  const menu = (role: MapRole, removable = 2) => {
    const calls = {
      onStatus: vi.fn(),
      onLabel: vi.fn(),
      onTag: vi.fn(),
      onLock: vi.fn(),
      onCopy: vi.fn(),
      onRemove: vi.fn(),
    };
    const items = selectionMenu({
      systems: [systemFixture(1, { systemLabelIds: ['wh1'] }), systemFixture(2)],
      connections: 0,
      can: mapPermissions(role),
      statusOptions,
      systemLabels: SYSTEM_LABELS,
      tags: LABELS,
      removable,
      ...calls,
    });
    return { items, calls };
  };

  it('changes every selected system at once, copies and removes them', () => {
    const { items, calls } = menu('manager');
    expect(rows(items)).toEqual(['Status', 'Labels', 'Tags', 'Lock', '—', 'Copy', '—', 'Remove from map']);
    pick(sub(items, 'Status'), 'Hostile');
    expect(calls.onStatus).toHaveBeenCalledWith('hostile');
    // WH1 is on one of the two: checking it puts it on both.
    pick(sub(items, 'Labels'), 'WH1');
    expect(calls.onLabel).toHaveBeenCalledWith('wh1', true);
    pick(items, 'Remove from map');
    expect(calls.onRemove).toHaveBeenCalledOnce();
  });

  it('says how many of the selection go when some stay, and gives viewers only Copy', () => {
    expect(rows(menu('member', 1).items).at(-1)).toBe('Remove 1 of 2');
    expect(rows(menu('viewer').items)).toEqual(['Copy']);
  });
});
