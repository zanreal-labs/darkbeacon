// @vitest-environment jsdom
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';
import {
  buildPath,
  routes,
  type ConnectionDto,
  type MapPreferencesDto,
  type SignatureDto,
  type SiteCheckDto,
  type UniverseSystemDto,
} from '@darkbeacon/shared';
import type { MenuItem } from '../../components/ContextMenu';
import { mapPermissions } from '../../lib/roles';
import { connectionFixture, MAP_ID, signatureFixture } from '../../test/fixtures';
import { renderWithProviders, setupMockServer } from '../../test/setup';
import { ToastProvider, TooltipProvider } from '../../ui';
import { OPEN_ALERT_EVENT } from '../alerts/api';
import { OPEN_SITE_CHECKS_EVENT } from '../checks/useSiteChecks';
import { useMapStore } from '../useMapStore';
import {
  signaturePing,
  SignaturesSection,
  siteNamesSeen,
  useSignaturePaste,
} from '../widgets/SignaturesSection';
import { groupPatch, signatureMenu, trackedBy, type SignatureMenuContext } from './SignatureMenu';

const SYSTEM = 31000001;
const OTHER = 31000002;
const C3: UniverseSystemDto = {
  id: SYSTEM,
  name: 'J014348',
  regionName: 'C',
  constellationName: 'C',
  security: -1,
  whClass: 3,
  statics: ['D845', 'U210'],
  effect: null,
};

// ---- the items, without the screen ----

const find = (items: MenuItem[], label: string | RegExp): MenuItem => {
  for (const item of items) {
    if ('label' in item && (typeof label === 'string' ? item.label === label : label.test(item.label)))
      return item;
    if (item.kind === 'submenu') {
      const inner = items.length ? find(item.items, label) : undefined;
      if (inner) return inner;
    }
  }
  return undefined as never;
};
const select = (item: MenuItem) => {
  if (item.kind === 'action' || item.kind === 'check' || item.kind === 'radio') item.onSelect();
  else throw new Error(`not selectable: ${item.kind}`);
};
const labels = (items: MenuItem[]) =>
  items.map((i) => (i.kind === 'separator' ? '---' : 'label' in i ? i.label : i.kind));

function context(signature: SignatureDto, over: Partial<SignatureMenuContext> = {}): SignatureMenuContext {
  return {
    signature,
    system: C3,
    connections: new Map(),
    universe: new Map([[SYSTEM, C3]]),
    systemName: (id) => (id === OTHER ? 'J100002' : 'J014348'),
    siteNames: () => ['Sizeable Perimeter Reservoir', 'Barren Perimeter Reservoir'],
    canEdit: true,
    canPing: true,
    checks: [],
    update: vi.fn(),
    onEdit: vi.fn(),
    onRemove: vi.fn(),
    onCopy: vi.fn(),
    onPing: vi.fn(),
    onTrack: vi.fn(),
    onOpenChecks: vi.fn(),
    ...over,
  };
}

describe('a signature row menu', () => {
  it('lays out an unscanned signature: group, ping, copy, edit, remove', () => {
    const ctx = context(signatureFixture('s1', SYSTEM, 'ABC-123'));
    expect(labels(signatureMenu(ctx))).toEqual([
      'Group',
      '---',
      'Ping about this signature…',
      '---',
      'Copy ID',
      'Edit…',
      '---',
      'Remove',
    ]);
  });

  it('sets the group in one pick, as the editor saves it', () => {
    const update = vi.fn();
    const hole = signatureFixture('s1', SYSTEM, 'ABC-123', {
      group: 'wormhole',
      type: 'D845',
      connectionId: 'c1',
    });
    select(find(signatureMenu(context(hole, { update })), 'Gas'));
    expect(update).toHaveBeenCalledWith({ group: 'gas', type: null, connectionId: null });
    expect(groupPatch(signatureFixture('s2', SYSTEM, 'DEF-456', { name: 'Old' }), 'wormhole')).toEqual({
      group: 'wormhole',
      name: null,
    });
  });

  it('sets a site from the names seen, or a typed one, and none', () => {
    const update = vi.fn();
    const gas = signatureFixture('s1', SYSTEM, 'DEF-456', {
      group: 'gas',
      name: 'Barren Perimeter Reservoir',
    });
    const items = signatureMenu(context(gas, { update }));
    const site = find(items, 'Site');
    expect(site.kind === 'submenu' && labels(site.items)).toEqual([
      'Sizeable Perimeter Reservoir',
      'Barren Perimeter Reservoir',
      '---',
      'Another name',
      '---',
      'No name',
    ]);
    select(find(items, 'Sizeable Perimeter Reservoir'));
    expect(update).toHaveBeenLastCalledWith({ name: 'Sizeable Perimeter Reservoir' });
    const typed = find(items, 'Another name');
    if (typed.kind === 'input') typed.onSubmit(' Vital Core Reservoir ');
    expect(update).toHaveBeenLastCalledWith({ name: 'Vital Core Reservoir' });
    select(find(items, 'No name'));
    expect(update).toHaveBeenLastCalledWith({ name: null });
  });

  it("sets a wormhole's type from the class's statics and K162, its link, end of life and mass", () => {
    const update = vi.fn();
    const connection = connectionFixture('c1', SYSTEM, OTHER);
    const hole = signatureFixture('s1', SYSTEM, 'ABC-123', { group: 'wormhole' });
    const items = signatureMenu(
      context(hole, { update, connections: new Map([[connection.id, connection]]) }),
    );
    const type = find(items, 'Type');
    expect(type.kind === 'submenu' && labels(type.items).slice(0, 3)).toEqual(['D845', 'U210', 'K162']);
    select(find(items, 'D845'));
    expect(update).toHaveBeenLastCalledWith({ type: 'D845' });
    select(find(items, 'J100002'));
    expect(update).toHaveBeenLastCalledWith({ connectionId: 'c1' });
    select(find(items, 'End of life'));
    expect(update).toHaveBeenLastCalledWith({ timeStatus: 'eol' });
    select(find(items, 'Less than 10% remaining'));
    expect(update).toHaveBeenLastCalledWith({ massStatus: 'critical' });
  });

  it('tracks a site group and a site within 3 jumps', () => {
    const onTrack = vi.fn();
    const gas = signatureFixture('s1', SYSTEM, 'DEF-456', { group: 'gas', name: 'Vast Frontier Reservoir' });
    const items = signatureMenu(context(gas, { onTrack }));
    select(find(items, 'Track Gas within 3 jumps'));
    expect(onTrack).toHaveBeenLastCalledWith({ group: 'gas', name: null, maxJumps: 3 });
    select(find(items, 'Track Vast Frontier Reservoir within 3 jumps'));
    expect(onTrack).toHaveBeenLastCalledWith({ group: 'gas', name: 'Vast Frontier Reservoir', maxJumps: 3 });
  });

  it('says Tracked for a check that counts it already, and opens the Site checks', () => {
    const onTrack = vi.fn();
    const onOpenChecks = vi.fn();
    // Stored with a category typed as its name, which counts every gas site.
    const checks: SiteCheckDto[] = [{ id: 'g', group: 'gas', name: 'Gas site', maxJumps: 5 }];
    const gas = signatureFixture('s1', SYSTEM, 'DEF-456', { group: 'gas', name: 'Vast Frontier Reservoir' });
    const items = signatureMenu(context(gas, { onTrack, onOpenChecks, checks }));
    const tracked = find(items, 'Tracked: Gas');
    expect(tracked.kind === 'action' && tracked.hint).toBe('5 jumps');
    select(tracked);
    expect(onOpenChecks).toHaveBeenCalledOnce();
    expect(find(items, 'Track Vast Frontier Reservoir within 3 jumps')).toBeTruthy();
    expect(onTrack).not.toHaveBeenCalled();
    expect(trackedBy(checks, 'gas', null)?.id).toBe('g');
    expect(trackedBy(checks, 'relic', null)).toBeUndefined();
  });

  it('offers viewers only what does not change the map', () => {
    const ctx = context(signatureFixture('s1', SYSTEM, 'ABC-123', { group: 'gas' }), {
      canEdit: false,
      canPing: false,
    });
    expect(labels(signatureMenu(ctx))).toEqual(['Track Gas within 3 jumps', '---', 'Copy ID']);
  });

  it('pings with the signature in the message, and offers the names of this class first', () => {
    const hole = signatureFixture('s1', SYSTEM, 'ABC-123', {
      group: 'wormhole',
      type: 'K162',
      connectionId: 'c1',
    });
    const connections = new Map([['c1', connectionFixture('c1', SYSTEM, OTHER)]]);
    expect(signaturePing(hole, 'J014348', () => 'J100002', connections)).toEqual({
      title: 'ABC-123 in J014348',
      body: 'Wormhole K162 to J100002',
    });
    const sigs = [
      signatureFixture('a', 1, 'AAA-001', { group: 'gas', name: 'Vital Core Reservoir' }),
      signatureFixture('b', 2, 'BBB-002', { group: 'gas', name: 'Barren Perimeter Reservoir' }),
      signatureFixture('c', 2, 'CCC-003', { group: 'gas', name: 'Barren Perimeter Reservoir' }),
      signatureFixture('d', 3, 'DDD-004', { group: 'relic', name: 'Forgotten Site' }),
    ];
    const classOf = (id: number) => (id === 1 ? 5 : 3);
    expect(siteNamesSeen(sigs, 'gas', classOf, 3)).toEqual([
      'Barren Perimeter Reservoir',
      'Vital Core Reservoir',
    ]);
  });
});

// ---- on the screen ----

const server = setupMockServer();
let stored: SiteCheckDto[] = [];
const prefPatches: Array<{ siteChecks?: SiteCheckDto[] }> = [];
const sigPatches: unknown[] = [];
const preferences = (): MapPreferencesDto => ({
  viewport: null,
  bookmarkTemplate: null,
  bookmarkOrder: null,
  homeSystemId: null,
  siteChecks: stored,
  updatedAt: 1,
});

beforeEach(() => {
  stored = [];
  prefPatches.length = 0;
  sigPatches.length = 0;
  server.use(
    http.get(buildPath(routes.maps.getPreferences.path, { mapId: MAP_ID }), () =>
      HttpResponse.json(preferences()),
    ),
    http.patch(buildPath(routes.maps.updatePreferences.path, { mapId: MAP_ID }), async ({ request }) => {
      const body = (await request.json()) as { siteChecks?: SiteCheckDto[] };
      prefPatches.push(body);
      if (body.siteChecks) stored = body.siteChecks;
      return HttpResponse.json(preferences());
    }),
    http.patch(
      buildPath(routes.signatures.update.path, { mapId: MAP_ID, signatureId: 's1' }),
      async ({ request }) => {
        const patch = (await request.json()) as Partial<SignatureDto>;
        sigPatches.push(patch);
        return HttpResponse.json(signatureFixture('s1', SYSTEM, 'DEF-456', { group: 'gas', ...patch }));
      },
    ),
  );
});

function Section({
  signatures,
  connections = new Map(),
}: {
  signatures: SignatureDto[];
  connections?: Map<string, ConnectionDto>;
}) {
  const store = useMapStore(MAP_ID);
  const paste = useSignaturePaste(MAP_ID, SYSTEM, store);
  return (
    <SignaturesSection
      mapId={MAP_ID}
      solarSystemId={SYSTEM}
      signatures={signatures}
      streamed
      connections={connections}
      universe={new Map([[SYSTEM, C3]])}
      can={mapPermissions('member')}
      canPing
      store={store}
      paste={paste}
      onSelectSystem={() => {}}
    />
  );
}

const render = (ui: ReactElement) =>
  renderWithProviders(
    <TooltipProvider>
      <ToastProvider>{ui}</ToastProvider>
    </TooltipProvider>,
  );

const GAS = signatureFixture('s1', SYSTEM, 'DEF-456', { group: 'gas', name: 'Barren Perimeter Reservoir' });
const row = (id: string) => screen.getByText(id).closest('tr')!;

describe('the menu on a signature row', () => {
  it('opens on a right click, sets the group and tracks gas within 3 jumps', async () => {
    const user = userEvent.setup();
    render(<Section signatures={[GAS]} />);
    await waitFor(() => expect(screen.getByText('DEF-456')).toBeTruthy());

    await user.pointer({ keys: '[MouseRight]', target: row('DEF-456') });
    const menu = await screen.findByRole('menu', { name: 'DEF-456' });
    await user.click(within(menu).getByRole('menuitem', { name: /Group/ }));
    await user.click(
      within(screen.getByRole('menu', { name: 'Group' })).getByRole('menuitemradio', { name: 'Relic' }),
    );
    await waitFor(() => expect(sigPatches).toEqual([{ group: 'relic' }]));

    await user.pointer({ keys: '[MouseRight]', target: row('DEF-456') });
    await user.click(await screen.findByRole('menuitem', { name: 'Track Gas within 3 jumps' }));
    await waitFor(() => expect(prefPatches).toHaveLength(1));
    expect(prefPatches[0]!.siteChecks).toEqual([
      { id: expect.any(String) as string, group: 'gas', name: null, maxJumps: 3 },
    ]);
  });

  it('says Tracked when a check counts it already, and opens the Site checks', async () => {
    stored = [{ id: 'g', group: 'gas', name: null, maxJumps: 3 }];
    const opened = vi.fn();
    window.addEventListener(OPEN_SITE_CHECKS_EVENT, opened);
    const user = userEvent.setup();
    render(<Section signatures={[GAS]} />);
    await waitFor(() => expect(screen.getByText('DEF-456')).toBeTruthy());
    await user.pointer({ keys: '[MouseRight]', target: row('DEF-456') });
    const tracked = await screen.findByRole('menuitem', { name: /Tracked: Gas/ });
    await user.click(tracked);
    expect(opened).toHaveBeenCalledOnce();
    expect(prefPatches).toEqual([]);
    window.removeEventListener(OPEN_SITE_CHECKS_EVENT, opened);
  });

  it('opens on a long press on touch, not on a press that moves (a scroll)', async () => {
    vi.useFakeTimers();
    try {
      render(<Section signatures={[GAS]} />);
      const tr = row('DEF-456');
      fireEvent.pointerDown(tr, { pointerType: 'touch', clientX: 50, clientY: 50 });
      fireEvent.pointerMove(tr, { pointerType: 'touch', clientX: 50, clientY: 80 });
      act(() => vi.advanceTimersByTime(600));
      expect(screen.queryByRole('menu', { name: 'DEF-456' })).toBeNull();

      fireEvent.pointerDown(tr, { pointerType: 'touch', clientX: 50, clientY: 50 });
      act(() => vi.advanceTimersByTime(499));
      expect(screen.queryByRole('menu', { name: 'DEF-456' })).toBeNull();
      act(() => vi.advanceTimersByTime(1));
      expect(screen.getByRole('menu', { name: 'DEF-456' })).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('opens on the menu key or Shift+F10 on the selected row, and pings about the signature', async () => {
    const asked = vi.fn();
    const listen = (e: Event) => asked((e as CustomEvent).detail);
    window.addEventListener(OPEN_ALERT_EVENT, listen);
    const user = userEvent.setup();
    render(<Section signatures={[GAS]} />);
    await user.click(row('DEF-456').cells[0]!);
    await user.keyboard('{Shift>}{F10}{/Shift}');
    await user.click(await screen.findByRole('menuitem', { name: 'Ping about this signature…' }));
    expect(asked).toHaveBeenCalledWith({
      solarSystemId: SYSTEM,
      message: { title: 'DEF-456 in J014348', body: 'Gas: Barren Perimeter Reservoir' },
    });
    window.removeEventListener(OPEN_ALERT_EVENT, listen);
  });
});
