// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReactElement } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReactFlowProvider } from '@xyflow/react';
import { http, HttpResponse } from 'msw/http';
import {
  buildPath,
  routes,
  type CharacterPresenceDto,
  type KillmailDto,
  type MapDto,
  type MapSystemDto,
  type SystemActivityDto,
  type StreamSnapshotDto,
  type UniverseSystemDto,
} from '@darkbeacon/shared';
import { mapPermissions } from '../../lib/roles';
import { MapView } from '../../screens/MapView';
import { connectionFixture, MAP_ID, meFixture, signatureFixture, systemFixture } from '../../test/fixtures';
import { installFlowMocks, renderWithProviders, setupMockServer } from '../../test/setup';
import { Toaster, TooltipProvider } from '../../ui';
import { OPEN_ALERT_EVENT } from '../alerts/api';
import { useFitPasteTarget } from '../connection/fitPasteTarget';
import { emptyMapState, type MapState } from '../mapState';
import { useMapStore } from '../useMapStore';
import {
  clampBox,
  DEFAULT_VISIBLE,
  DOCK_GAP,
  dockColumn,
  dockWidth,
  EMPTY_LAYOUT,
  fitToContent,
  fromStored,
  GUTTER,
  LAYOUT_KEY,
  LAYOUT_VERSION,
  migrateSidebarLayout,
  MIN_SIZE,
  minSize,
  moveBox,
  parseLayout,
  placeFloating,
  resizeBox,
  resizeDocked,
  resolveBoxes,
  snappedUnder,
  toStored,
  type Box,
  type WidgetsLayout,
} from './layout';
import { EditSystemDialog } from './EditSystemDialog';
import { MapWidgets } from './MapWidgets';
import { SystemInfoWidget } from './SystemDetails';
import { useWidgetsLayout } from './useWidgetsLayout';
import win from './window.module.css';

installFlowMocks();

/** Every ResizeObserver callback, to measure again as the browser would after content changed. */
const observed: ResizeObserverCallback[] = [];
const FlowObserver = globalThis.ResizeObserver;
globalThis.ResizeObserver = class extends FlowObserver {
  constructor(callback: ResizeObserverCallback) {
    super(callback);
    observed.push(callback);
  }
};
const remeasure = () =>
  act(() => {
    for (const callback of observed) callback([], null as unknown as ResizeObserver);
  });

const WH = 31000001;
const JITA = 30000142;
const universe: Record<number, UniverseSystemDto> = {
  [WH]: {
    id: WH,
    name: 'J100001',
    regionName: 'A-R00001',
    constellationName: 'A-C00311',
    security: -0.99,
    whClass: 3,
    statics: ['D845'],
    effect: 'pulsar',
  },
  [JITA]: {
    id: JITA,
    name: 'Jita',
    regionName: 'The Forge',
    constellationName: 'Kimotoro',
    security: 0.946,
    whClass: 7,
    statics: [],
    effect: null,
  },
};
const me = meFixture();
const pilot = (id: number, name: string, solarSystemId: number): CharacterPresenceDto => ({
  characterId: id,
  accountId: 'acc',
  name,
  solarSystemId,
  shipTypeId: 11567,
  shipName: `${name}'s Loki`,
  online: true,
  updatedAt: 1,
});
const pilots = [
  pilot(me.characters[0]!.id, me.characters[0]!.name, WH),
  pilot(95_000_001, 'Hostile Guy', WH),
];

const server = setupMockServer(
  http.get(routes.accounts.me.path, () => HttpResponse.json(me)),
  http.get(routes.universe.getSystem.path, ({ params }) =>
    HttpResponse.json(universe[Number(params.solarSystemId)]),
  ),
  http.get(routes.connections.intel.path, () => HttpResponse.json([])),
  http.get(routes.maps.getPreferences.path, () =>
    HttpResponse.json({ viewport: null, bookmarkTemplate: null, updatedAt: 0 }),
  ),
  http.get(routes.tracking.characters.path, () => HttpResponse.json(pilots)),
  http.get(routes.maps.get.path, () => HttpResponse.json(mapDto)),
  http.get(routes.intel.map.path, () => HttpResponse.json({ systems: [], live: true })),
  http.get(routes.intel.standings.path, () =>
    HttpResponse.json({ standings: [], missingScopes: false, overrides: [] }),
  ),
  http.get(routes.characters.mapSettings.path, () =>
    HttpResponse.json({ mainCharacterId: null, followCharacterId: null }),
  ),
  http.get(routes.routing.hubs.path, () => HttpResponse.json({ trade: [], map: [], personal: [] })),
  http.get(routes.intel.system.path, () => HttpResponse.json(activityFixture())),
  http.get(routes.intel.kills.path, ({ request }) => {
    const all = !new URL(request.url).searchParams.has('systems');
    return HttpResponse.json({
      kills: all ? [killFixture(1, WH), killFixture(2, JITA)] : [killFixture(1, WH)],
    });
  }),
);

function killFixture(id: number, solarSystemId: number): KillmailDto {
  return {
    id,
    solarSystemId,
    time: Date.now() - 12 * 60_000,
    value: 1_250_000_000,
    npc: false,
    solo: false,
    victim: {
      character: { id: 90000001, name: 'Unlucky Pilot', ticker: null },
      corporation: { id: 98000001, name: 'Victim Corp', ticker: 'VIC' },
      alliance: null,
      ship: { id: 11987, name: 'Guardian', ticker: null },
    },
    finalBlow: null,
    attackerCount: 4,
    attackers: [
      {
        corporation: { id: 98000002, name: 'Hunters', ticker: 'HUNT' },
        alliance: { id: 99000002, name: 'Hunting Party', ticker: 'HPTY' },
        pilots: 3,
      },
    ],
  };
}

function activityFixture(): SystemActivityDto {
  const hour = Date.UTC(2026, 9, 12, 13);
  return {
    intel: {
      solarSystemId: WH,
      sovereignty: null,
      regionHolder: null,
      kills1h: 6,
      npcKills1h: null,
      jumps1h: null,
      lastKillAt: Date.now(),
    },
    hours: Array.from({ length: 24 }, (_, i) => ({
      hour: hour - (23 - i) * 3_600_000,
      shipKills: null,
      podKills: null,
      npcKills: null,
      jumps: null,
      killmails: i === 23 ? 6 : 0,
    })),
    kills: [killFixture(1, WH)],
    groups: {
      '1h': [
        {
          kind: 'alliance',
          entity: { id: 99000002, name: 'Hunting Party', ticker: 'HPTY' },
          kills: 1,
          losses: 0,
        },
      ],
      '24h': [
        {
          kind: 'alliance',
          entity: { id: 99000002, name: 'Hunting Party', ticker: 'HPTY' },
          kills: 4,
          losses: 1,
        },
        {
          kind: 'corporation',
          entity: { id: 98000001, name: 'Victim Corp', ticker: 'VIC' },
          kills: 0,
          losses: 3,
        },
      ],
      '7d': [
        {
          kind: 'alliance',
          entity: { id: 99000002, name: 'Hunting Party', ticker: 'HPTY' },
          kills: 9,
          losses: 1,
        },
        {
          kind: 'corporation',
          entity: { id: 98000001, name: 'Victim Corp', ticker: 'VIC' },
          kills: 0,
          losses: 3,
        },
      ],
    },
    coveredSince: 0,
  };
}

const mapDto: MapDto = {
  id: MAP_ID,
  slug: 'home',
  name: 'Home',
  ownerAccountId: 'acc',
  settings: { scopes: ['wormhole'] },
  labels: [{ id: 'l1', name: 'Staging', color: '#3b82f6', description: '' }],
  systemLabels: [
    { id: 'wh1', name: 'WH1', description: '' },
    { id: 'wh2', name: 'WH2', description: 'Second hole' },
  ],
  createdAt: 1,
  updatedAt: 1,
};

const wrap = (ui: ReactElement) =>
  renderWithProviders(
    <TooltipProvider>
      {ui}
      <Toaster />
    </TooltipProvider>,
  );

/** A matchMedia that answers the phone query as told. */
function screenWidth(phone: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: phone && query.includes('max-width'),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
}

/** The size jsdom gives the widgets' layer (it lays nothing out): a 1440x900 screen below the top bar. */
const AREA = { width: 1440, height: 848 };
const layerSize = (key: 'width' | 'height') =>
  function (this: HTMLElement) {
    return this.dataset?.widgetsLayer !== undefined ? AREA[key] : 0;
  };
/**
 * jsdom lays nothing out either: every title bar is 26 px, every window's content 120 px unless a
 * test gives one widget's content another height (`contentOf`).
 */
const CONTENT = 120;
const TITLE = 26;
const contentOf: Record<string, number> = {};
Object.defineProperties(HTMLElement.prototype, {
  clientWidth: { configurable: true, get: layerSize('width') },
  clientHeight: { configurable: true, get: layerSize('height') },
  offsetHeight: {
    configurable: true,
    get(this: HTMLElement) {
      if (this.dataset?.widgetContent !== undefined)
        return contentOf[this.closest<HTMLElement>('[data-widget]')?.dataset.widget ?? ''] ?? CONTENT;
      if (this.tagName === 'HEADER') return TITLE;
      return 0;
    },
  },
});

beforeEach(() => {
  window.localStorage.clear();
  screenWidth(false);
  observed.length = 0;
  for (const id of Object.keys(contentOf)) delete contentOf[id];
});
afterEach(() => vi.restoreAllMocks());

const region = (name: string) => screen.getByRole('region', { name });
/** The windows as they showed by default before Local went off; most window tests use Local. */
const WITH_LOCAL = ['info', 'signatures', 'local', 'routes', 'kills'];
const showLocal = () =>
  window.localStorage.setItem(LAYOUT_KEY, JSON.stringify({ ...EMPTY_LAYOUT, visible: WITH_LOCAL }));
const storedLayout = () =>
  JSON.parse(window.localStorage.getItem(LAYOUT_KEY) ?? 'null') as WidgetsLayout | null;

describe('the map view', () => {
  const snapshot: StreamSnapshotDto = {
    stream: `map:${MAP_ID}`,
    seq: 1,
    data: {
      systems: [
        systemFixture(WH, { position: { x: 0, y: 0 } }),
        systemFixture(JITA, { position: { x: 400, y: 0 } }),
      ],
      connections: [],
      signatures: [signatureFixture('s1', WH, 'ABC-123', { group: 'wormhole', type: 'D845' })],
    },
  };

  const view = () =>
    wrap(
      <ReactFlowProvider>
        <div style={{ width: 1200, height: 800 }}>
          <MapView map={mapDto} role="member" snapshot={snapshot} />
        </div>
      </ReactFlowProvider>,
    );

  const node = async (id: number) => {
    await waitFor(() => expect(document.querySelector(`.react-flow__node[data-id="${id}"]`)).toBeTruthy());
    return document.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`)!;
  };

  it('shows home while nothing is selected (the oldest system on a map without one), the selected system once one is', async () => {
    showLocal();
    view();
    await node(WH);
    // Never an empty map of windows: no home here, so the oldest system.
    expect(await within(region('System info')).findByRole('heading', { name: 'J100001' })).toBeTruthy();
    expect(within(region('Signatures')).getByText('ABC-123')).toBeTruthy();
    expect(screen.queryByText('No system selected')).toBeNull();

    // A plain click: d3-drag reads `event.view` on mousedown, which jsdom leaves empty.
    fireEvent.click(await node(JITA));
    expect(await within(region('System info')).findByRole('heading', { name: /Jita/ })).toBeTruthy();
    fireEvent.click(await node(WH));
    expect(await within(region('System info')).findByRole('heading', { name: 'J100001' })).toBeTruthy();
    expect(await within(region('Local')).findByText('Hostile Guy')).toBeTruthy();
    expect(screen.queryByRole('tablist')).toBeNull();
  });

  it('opens a pilot’s links in Local from a tap or Enter on the line, with no more button', async () => {
    const user = userEvent.setup();
    showLocal();
    view();
    fireEvent.click(await node(WH));
    const local = await screen.findByRole('region', { name: 'Local' });
    const row = await within(local).findByRole('button', { name: /^Hostile Guy/ });
    expect(within(local).queryByRole('button', { name: /^Links for/ })).toBeNull();
    await user.click(row);
    expect(await screen.findByRole('menuitem', { name: 'zKillboard' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'EveWho' })).toBeTruthy();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    row.focus();
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('menuitem', { name: 'zKillboard' })).toBeTruthy();
  });

  it('opens Edit system from the context menu’s Edit and from a double-click on the system', async () => {
    const user = userEvent.setup();
    view();
    fireEvent.contextMenu(await node(WH));
    const items = await screen.findAllByRole('menuitem');
    // Ping comes first (the menu's primary action), then Edit.
    expect(items[0]!.textContent).toContain('Ping');
    expect(items[1]!.textContent).toContain('Edit');
    await user.click(items[1]!);
    const dialog = await screen.findByRole('dialog', { name: /Edit system/ });
    expect(within(dialog).getByRole('textbox', { name: 'Custom name' })).toBeTruthy();
    expect(within(dialog).getByRole('combobox', { name: 'Status' })).toBeTruthy();
    // The footer's Close (the X in the corner is called Close too).
    await user.click(
      within(dialog)
        .getAllByRole('button', { name: 'Close' })
        .find((b) => b.textContent === 'Close')!,
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    fireEvent.doubleClick(await node(JITA));
    const again = await screen.findByRole('dialog', { name: /Edit system/ });
    expect(within(again).getByRole('heading', { name: /Jita/ })).toBeTruthy();
  });

  it('shows and hides widgets from the top bar’s menu, and resets the layout', async () => {
    const user = userEvent.setup();
    view();
    fireEvent.click(await node(WH));
    await screen.findByRole('region', { name: 'System info' });
    await user.click(screen.getByRole('button', { name: /^Widgets and views/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Widgets' }));
    fireEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Structures' }));
    // The submenu stays open for the next switch.
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Kills' }));
    await user.keyboard('{Escape}');
    expect(region('Structures')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Kills' })).toBeNull();
    // Turned on, it joins the column.
    const layout = storedLayout()!;
    expect(layout.visible).toEqual(['info', 'signatures', 'routes', 'structures']);
    expect(layout.boxes).toEqual({});
    expect(region('Structures').dataset.docked).toBe('true');

    // All of them away for a moment, and back.
    await user.click(screen.getByRole('button', { name: /^Widgets and views/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Widgets' }));
    fireEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Show widgets' }));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('region', { name: 'Signatures' })).toBeNull();

    await user.click(screen.getByRole('button', { name: /^Widgets and views/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Reset layout' }));
    for (const name of ['System info', 'Signatures', 'Routes', 'Kills']) expect(region(name)).toBeTruthy();
    // Local is off by default: who is on the map is the top bar's "On the map".
    expect(DEFAULT_VISIBLE).toEqual(['info', 'signatures', 'routes', 'kills']);
    expect(screen.queryByRole('region', { name: 'Local' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Structures' })).toBeNull();
    expect(storedLayout()).toEqual(EMPTY_LAYOUT);
  });

  /** The layout menu's switch for a widget, read with its Widgets submenu open; the menu closed again. */
  const layoutSwitch = async (name: string) => {
    await userEvent.click(screen.getByRole('button', { name: /^Widgets and views/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Widgets' }));
    const checked = (await screen.findByRole('menuitemcheckbox', { name })).getAttribute('aria-checked');
    await userEvent.keyboard('{Escape}');
    await userEvent.keyboard('{Escape}');
    return checked;
  };

  it('hides a widget from its title bar’s menu (right click), as its switch in the layout menu does', async () => {
    view();
    fireEvent.click(await node(WH));
    const signatures = await screen.findByRole('region', { name: 'Signatures' });
    fireEvent.contextMenu(signatures.querySelector('header')!, { clientX: 1100, clientY: 260 });
    const menu = await screen.findByRole('menu');
    const items = within(menu)
      .getAllByRole('menuitem')
      .map((i) => i.textContent);
    // Hide first, then what the title bar's own buttons do, without ellipses.
    expect(items[0]).toBe('Hide Signatures');
    expect(items.every((t) => !t!.includes('…'))).toBe(true);
    // The title bar's checkbox too, done as a press on it.
    const box = () =>
      within(signatures.querySelector('header')!).getByRole('checkbox').getAttribute('aria-checked');
    const was = box();
    const removeMissing = within(menu).getByRole('menuitemcheckbox', { name: 'Remove missing' });
    expect(removeMissing.getAttribute('aria-checked')).toBe(was);
    fireEvent.click(removeMissing);
    const now = was === 'true' ? 'false' : 'true';
    await waitFor(() => expect(box()).toBe(now));
    fireEvent.contextMenu(signatures.querySelector('header')!, { clientX: 1100, clientY: 260 });
    const again = within(await screen.findByRole('menu')).getByRole('menuitemcheckbox', {
      name: 'Remove missing',
    });
    expect(again.getAttribute('aria-checked')).toBe(now);
    fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: 'Hide Signatures' }));
    expect(screen.queryByRole('region', { name: 'Signatures' })).toBeNull();
    expect(storedLayout()!.visible).not.toContain('signatures');
    expect(await layoutSwitch('Signatures')).toBe('false');
    expect(await layoutSwitch('Routes')).toBe('true');
  });

  it('opens a window’s menu with Shift+F10 or the menu key on its focused title bar', async () => {
    view();
    fireEvent.click(await node(WH));
    const routes = await screen.findByRole('region', { name: 'Routes' });
    act(() => routes.focus());
    fireEvent.keyDown(routes, { key: 'F10', shiftKey: true });
    expect(
      within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Hide Routes' }),
    ).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    fireEvent.keyDown(routes, { key: 'ContextMenu' });
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Hide Routes' }));
    expect(screen.queryByRole('region', { name: 'Routes' })).toBeNull();
  });

  it('keeps site checks out of the widgets: no window, no switch, a dialog from the map’s menu', async () => {
    view();
    fireEvent.click(await node(WH));
    await screen.findByRole('region', { name: 'Kills' });
    expect(screen.queryByRole('region', { name: 'Site alerts' })).toBeNull();
    fireEvent.contextMenu(document.querySelector<HTMLElement>('.react-flow__pane')!, {
      clientX: 300,
      clientY: 300,
    });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Widgets' }));
    const sub = await screen.findByRole('menu', { name: 'Widgets' });
    expect(within(sub).queryByRole('menuitemcheckbox', { name: 'Site alerts' })).toBeNull();
    fireEvent.click(screen.getAllByRole('menuitem', { name: 'Site alerts' })[0]!);
    expect(await screen.findByRole('dialog', { name: 'Site alerts' })).toBeTruthy();
    // A layout kept with the old window drops it.
    expect(
      parseLayout({
        version: 2,
        visible: null,
        boxes: { checks: { x: 1, y: 1, w: 300, h: 200 } },
        order: ['checks'],
        caps: { checks: 300 },
      }),
    ).toEqual({ version: 2, visible: null, boxes: {}, order: [], caps: {} });
  });

  it('shows and hides widgets from the map’s right-click menu, in step with the layout menu', async () => {
    view();
    fireEvent.click(await node(WH));
    await screen.findByRole('region', { name: 'Kills' });
    const pane = () => document.querySelector<HTMLElement>('.react-flow__pane')!;
    const widgetsSub = async () => {
      fireEvent.contextMenu(pane(), { clientX: 300, clientY: 300 });
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Widgets' }));
      return screen.findByRole('menu', { name: 'Widgets' });
    };
    // The same switches as the layout menu, in the same order.
    let sub = await widgetsSub();
    const names = within(sub)
      .getAllByRole('menuitemcheckbox')
      .map((i) => i.textContent);
    expect(names).toEqual([
      'Show widgets',
      'System info',
      'Signatures',
      'Local',
      'Routes',
      'Kills',
      'Structures',
      'Comments',
      'Connections',
      'History',
    ]);
    expect(within(sub).getByRole('menuitemcheckbox', { name: 'Kills' }).getAttribute('aria-checked')).toBe(
      'true',
    );
    // Off: the window goes, and the layout menu says so.
    fireEvent.click(within(sub).getByRole('menuitemcheckbox', { name: 'Kills' }));
    expect(screen.queryByRole('region', { name: 'Kills' })).toBeNull();
    // A submenu stays open for the next switch: on, the window comes.
    fireEvent.click(within(sub).getByRole('menuitemcheckbox', { name: 'Structures' }));
    expect(await screen.findByRole('region', { name: 'Structures' })).toBeTruthy();
    fireEvent.keyDown(sub, { key: 'Escape' });
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(await layoutSwitch('Kills')).toBe('false');
    expect(await layoutSwitch('Structures')).toBe('true');

    // And back: a change in the layout menu shows in the map's menu.
    await userEvent.click(screen.getByRole('button', { name: /^Widgets and views/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Widgets' }));
    fireEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Kills' }));
    await userEvent.keyboard('{Escape}');
    await userEvent.keyboard('{Escape}');
    expect(await screen.findByRole('region', { name: 'Kills' })).toBeTruthy();
    sub = await widgetsSub();
    expect(within(sub).getByRole('menuitemcheckbox', { name: 'Kills' }).getAttribute('aria-checked')).toBe(
      'true',
    );
  });
});

function Widgets({
  state,
  solarSystemId = WH,
  system,
  selected = true,
}: {
  state: Partial<MapState>;
  solarSystemId?: number;
  system?: Partial<MapSystemDto>;
  selected?: boolean;
}) {
  const store = useMapStore(MAP_ID);
  const controller = useWidgetsLayout();
  const full = { ...emptyMapState(), has: { signatures: true, characters: true }, ...state };
  return (
    <div style={{ position: 'relative', height: 900 }}>
      <MapWidgets
        mapId={MAP_ID}
        system={selected ? systemFixture(solarSystemId, system) : undefined}
        info={universe[solarSystemId]}
        universe={new Map(Object.values(universe).map((u) => [u.id, u]))}
        labels={mapDto.labels}
        systemLabels={mapDto.systemLabels}
        state={full}
        can={mapPermissions('member')}
        store={store}
        myCharacters={me.characters}
        plugins={[]}
        controller={controller}
        shown
        onSelectSystem={() => {}}
        onCover={() => {}}
      />
    </div>
  );
}

const windowBox = (name: string) => {
  const el = region(name);
  return {
    x: parseFloat(el.style.left),
    y: parseFloat(el.style.top),
    w: parseFloat(el.style.width),
    h: parseFloat(el.style.height),
  };
};

describe('widget windows', () => {
  beforeEach(showLocal);
  const NAMES = ['System info', 'Signatures', 'Local', 'Routes', 'Kills'];
  const IDS = ['info', 'signatures', 'local', 'routes', 'kills'];
  /** Two boxes share pixels. */
  const overlap = (a: Box, b: Box) =>
    a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const drag = (name: string, dx: number, dy: number) => {
    const title = region(name).querySelector('header')!;
    fireEvent.pointerDown(title, { button: 0, clientX: 500, clientY: 300, pointerId: 1 });
    fireEvent.pointerMove(title, { clientX: 500 + dx, clientY: 300 + dy, pointerId: 1 });
    fireEvent.pointerUp(title, { pointerId: 1 });
  };

  it('stand in one narrow column against the right edge, as tall as their content, 8 px apart', () => {
    wrap(<Widgets state={{}} />);
    const boxes = NAMES.map(windowBox);
    const width = dockWidth(AREA);
    expect(width).toBe(360);
    let y = GUTTER;
    for (const [i, box] of boxes.entries()) {
      expect(box.x + box.w).toBe(AREA.width - GUTTER);
      expect(box.w).toBe(width);
      expect(box.y).toBe(y);
      // The title bar and the content, nothing more, but never below the window's minimum.
      expect(box.h).toBe(Math.max(TITLE + CONTENT, minSize(IDS[i]!).h));
      expect(region(NAMES[i]!).dataset.docked).toBe('true');
      y += box.h + DOCK_GAP;
    }
  });

  it('floats where its title bar is dragged and stays there; the column closes up', () => {
    const first = wrap(<Widgets state={{}} />);
    const sigs = windowBox('Signatures');
    const local = windowBox('Local');
    drag('Signatures', -800, 40);
    const moved = windowBox('Signatures');
    expect(moved).toMatchObject({ x: sigs.x - 800, y: sigs.y + 40, h: sigs.h });
    expect(region('Signatures').dataset.docked).toBeUndefined();
    expect(storedLayout()!.boxes.signatures).toBeTruthy();
    // Local moves up into the place Signatures left.
    expect(windowBox('Local').y).toBe(sigs.y);
    expect(local.y).toBeGreaterThan(sigs.y);
    first.unmount();

    wrap(<Widgets state={{}} />);
    expect(windowBox('Signatures')).toEqual(moved);
  });

  it('lets a menu opened from a title bar be used: its items do not start a drag', async () => {
    const capture = vi.fn();
    const before = HTMLElement.prototype.setPointerCapture;
    HTMLElement.prototype.setPointerCapture = capture;
    try {
      const user = userEvent.setup();
      wrap(<Widgets state={{}} />);
      const sigs = windowBox('Signatures');
      await user.click(within(region('Signatures')).getByRole('button', { name: 'Signature settings' }));
      // Opened from the keyboard: jsdom has no pointer path into the submenu.
      (await screen.findByRole('menuitem', { name: 'Show' })).focus();
      await user.keyboard('{ArrowRight}');
      const relic = await screen.findByRole('menuitemcheckbox', { name: 'Relic' });
      // The menu sits in a portal, but React passes its pointer events up to the title bar.
      await user.click(relic);
      expect(capture).not.toHaveBeenCalled();
      expect(JSON.parse(window.localStorage.getItem('dbk-signature-prefs')!)).toMatchObject({
        groups: { relic: false },
      });
      await user.keyboard('{Escape}{Escape}');
      expect(windowBox('Signatures')).toEqual(sigs);
    } finally {
      HTMLElement.prototype.setPointerCapture = before;
    }
  });

  it('never leaves a docked window under one dropped over the column', () => {
    wrap(<Widgets state={{}} />);
    // Signatures dropped partly over the column, lower down: the others stack around it.
    drag('Signatures', -100, 250);
    const sigs = windowBox('Signatures');
    expect(region('Signatures').dataset.docked).toBeUndefined();
    const docked = ['System info', 'Local', 'Routes', 'Kills'].map(windowBox);
    for (const [i, box] of docked.entries())
      expect(overlap(box, sigs), ['info', 'local', 'routes', 'kills'][i]).toBe(false);
    // System info and Local still fit above it; Kills goes on below it.
    expect(docked[1]!.y + docked[1]!.h).toBeLessThanOrEqual(sigs.y - DOCK_GAP);
    expect(docked[3]!.y).toBeGreaterThanOrEqual(sigs.y + sigs.h + DOCK_GAP);

    // Another layout, then this one again: the same, nothing under it.
    const kept = storedLayout()!;
    act(() => window.localStorage.setItem(LAYOUT_KEY, JSON.stringify(EMPTY_LAYOUT)));
    act(() => window.dispatchEvent(new StorageEvent('storage', { key: LAYOUT_KEY })));
    expect(region('Signatures').dataset.docked).toBe('true');
    act(() => window.localStorage.setItem(LAYOUT_KEY, JSON.stringify(kept)));
    act(() => window.dispatchEvent(new StorageEvent('storage', { key: LAYOUT_KEY })));
    expect(windowBox('Signatures')).toEqual(sigs);
    for (const name of ['System info', 'Local', 'Routes', 'Kills'])
      expect(overlap(windowBox(name), sigs), name).toBe(false);
  });

  it('moves the windows below one whose content grows or shrinks, the shrink a moment later', async () => {
    wrap(<Widgets state={{}} />);
    const sigs = windowBox('Signatures');
    contentOf.signatures = 180;
    remeasure();
    expect(windowBox('Signatures').h).toBe(TITLE + 180);
    expect(windowBox('Local').y).toBe(sigs.y + TITLE + 180 + DOCK_GAP);
    // Shorter content waits a moment, so a list that empties on a jump does not make it jump twice.
    contentOf.signatures = 160;
    remeasure();
    expect(windowBox('Signatures').h).toBe(TITLE + 180);
    await act(() => new Promise((resolve) => setTimeout(resolve, 450)));
    expect(windowBox('Signatures').h).toBe(TITLE + 160);
    expect(windowBox('Local').y).toBe(sigs.y + TITLE + 160 + DOCK_GAP);
  });

  it('keeps System info at its height when another system is picked, until fitted again', () => {
    const at = (id: number) => (
      <TooltipProvider>
        <Widgets state={{}} solarSystemId={id} />
        <Toaster />
      </TooltipProvider>
    );
    const { rerender } = renderWithProviders(at(WH));
    // While the first system shows, it follows its content.
    contentOf.info = 160;
    remeasure();
    const info = windowBox('System info');
    expect(info.h).toBeGreaterThan(TITLE + CONTENT);
    // Another system, taller or shorter: the same height, the column does not move.
    const routes = windowBox('Routes');
    rerender(at(JITA));
    contentOf.info = 260;
    remeasure();
    expect(windowBox('System info').h).toBe(info.h);
    expect(windowBox('Routes').y).toBe(routes.y);
    expect(storedLayout()!.caps).toEqual({ info: info.h });
    // Fit heights (a double-click on a corner): its content again.
    fireEvent.doubleClick(region('System info').querySelector<HTMLElement>('[data-corner="se"]')!);
    expect(storedLayout()!.caps).toBeUndefined();
    expect(windowBox('System info').h).toBeGreaterThan(info.h);
  });

  it('keeps a docked window resized by hand at that height, its content scrolling, until fitted again', async () => {
    wrap(<Widgets state={{}} />);
    const local = windowBox('Local');
    const corner = region('Local').querySelector<HTMLElement>('[data-corner="se"]')!;
    fireEvent.pointerDown(corner, { button: 0, clientX: 0, clientY: 0, pointerId: 2 });
    fireEvent.pointerMove(corner, { clientX: 0, clientY: 40, pointerId: 2 });
    fireEvent.pointerUp(corner, { pointerId: 2 });
    expect(storedLayout()!.caps).toEqual({ local: local.h + 40 });
    expect(windowBox('Local')).toEqual({ ...local, h: local.h + 40 });
    expect(region('Local').dataset.docked).toBe('true');
    // The windows under it move down.
    expect(windowBox('Routes').y).toBe(local.y + local.h + 40 + DOCK_GAP);
    // Its content grows: the window keeps its height and the content scrolls.
    contentOf.local = 500;
    remeasure();
    expect(windowBox('Local').h).toBe(local.h + 40);
    // Never smaller than its minimum.
    fireEvent.pointerDown(corner, { button: 0, clientX: 0, clientY: 0, pointerId: 3 });
    fireEvent.pointerMove(corner, { clientX: 0, clientY: -400, pointerId: 3 });
    fireEvent.pointerUp(corner, { pointerId: 3 });
    expect(windowBox('Local').h).toBe(minSize('local').h);
    // A double-click on the corner: back to its content.
    contentOf.local = 150;
    remeasure();
    await act(() => new Promise((resolve) => setTimeout(resolve, 450)));
    fireEvent.doubleClick(corner);
    expect(storedLayout()!.caps).toBeUndefined();
    expect(windowBox('Local').h).toBe(TITLE + 150);
  });

  it('keeps a floating window snapped under another under it as that one grows or moves', () => {
    wrap(<Widgets state={{}} />);
    drag('Signatures', -800, 0);
    const sigs = windowBox('Signatures');
    const local = windowBox('Local');
    // Local dropped right under Signatures (snapped 10 px below it).
    drag('Local', sigs.x - local.x, sigs.y + sigs.h + GUTTER - local.y + 4);
    expect(storedLayout()!.boxes.local!.below).toBe('signatures');
    expect(windowBox('Local').y).toBe(sigs.y + sigs.h + GUTTER);
    contentOf.signatures = 260;
    remeasure();
    expect(windowBox('Local').y).toBe(sigs.y + TITLE + 260 + GUTTER);
    drag('Signatures', 0, 40);
    expect(windowBox('Local').y).toBe(windowBox('Signatures').y + TITLE + 260 + GUTTER);
  });

  it('is a focusable, labelled region the arrow keys move out of the column and, with Shift, resize', () => {
    wrap(<Widgets state={{}} />);
    const local = region('Local');
    const before = windowBox('Local');
    act(() => local.focus());
    expect(document.activeElement).toBe(local);
    expect(local.getAttribute('aria-describedby')).toBeTruthy();
    fireEvent.keyDown(local, { key: 'ArrowLeft' });
    expect(windowBox('Local')).toEqual({ ...before, x: before.x - 10 });
    fireEvent.keyDown(local, { key: 'ArrowUp', shiftKey: true });
    expect(windowBox('Local')).toEqual({ ...before, x: before.x - 10, h: before.h - 10 });
  });

  it('comes to the front when touched', () => {
    wrap(<Widgets state={{}} />);
    fireEvent.pointerDown(region('Routes'));
    const z = (name: string) => Number(region(name).style.zIndex);
    expect(z('Routes')).toBeGreaterThan(z('Signatures'));
    fireEvent.pointerDown(region('Signatures'));
    expect(z('Signatures')).toBeGreaterThan(z('Routes'));
  });

  it('shows nothing at all while no system is selected', () => {
    wrap(<Widgets state={{}} selected={false} />);
    for (const name of NAMES) expect(screen.queryByRole('region', { name })).toBeNull();
    expect(screen.queryByText('No system selected')).toBeNull();
  });

  it('says an empty list in one line', () => {
    wrap(<Widgets state={{}} />);
    expect(within(region('Local')).getByText('Nobody here')).toBeTruthy();
    expect(within(region('Signatures')).getByText(/No signatures/)).toBeTruthy();
  });

  it('is a dock with one sheet at a time on phones, as in Wanderer, and nothing without a system', async () => {
    screenWidth(true);
    const user = userEvent.setup();
    const none = wrap(<Widgets state={{}} selected={false} />);
    expect(screen.queryByRole('list', { name: 'Widgets' })).toBeNull();
    none.unmount();
    wrap(
      <Widgets
        state={{
          signatures: new Map(
            [signatureFixture('s1', WH, 'ABC-123'), signatureFixture('s2', WH, 'DEF-456')].map((s) => [
              s.id,
              s,
            ]),
          ),
        }}
      />,
    );
    const dock = screen.getByRole('list', { name: 'Widgets' });
    const labels = within(dock)
      .getAllByRole('button')
      .map((b) => b.getAttribute('aria-label'));
    expect(labels.slice(0, 4)).toEqual(['System info', 'Signatures 2', 'Local 0', 'Routes']);
    expect(labels[4]).toMatch(/^Kills/);
    expect(screen.queryByRole('region', { name: 'Signatures' })).toBeNull();

    await user.click(within(dock).getByRole('button', { name: 'Signatures 2' }));
    const sheet = region('Signatures');
    expect(within(sheet).getByText('ABC-123')).toBeTruthy();
    // Phones always have the paste field.
    expect(within(sheet).getByRole('textbox', { name: 'Paste probe scanner results' })).toBeTruthy();
    await user.click(within(dock).getByRole('button', { name: 'Local 0' }));
    expect(screen.queryByRole('region', { name: 'Signatures' })).toBeNull();
    await user.click(within(region('Local')).getByRole('button', { name: 'Close Local' }));
    // The sheet slides away (it shows Local until it is gone); its button in the dock lets go.
    expect(within(dock).getByRole('button', { name: 'Local 0' }).getAttribute('aria-pressed')).toBe('false');
    expect(region('Local').closest('[role="dialog"]')!.getAttribute('data-state')).toBe('closed');
  });
  it('puts the widgets past five behind More in the phone dock', async () => {
    screenWidth(true);
    window.localStorage.setItem(
      LAYOUT_KEY,
      JSON.stringify({ ...EMPTY_LAYOUT, visible: [...WITH_LOCAL, 'connections', 'history'] }),
    );
    const user = userEvent.setup();
    wrap(<Widgets state={{}} />);
    const dock = screen.getByRole('list', { name: 'Widgets' });
    const labels = within(dock)
      .getAllByRole('button')
      .map((b) => b.getAttribute('aria-label'));
    expect(labels).toEqual(['System info', 'Signatures 0', 'Local 0', 'Routes', 'More']);

    await user.click(within(dock).getByRole('button', { name: 'More' }));
    const items = screen.getAllByRole('menuitem').map((i) => i.textContent);
    expect(items[0]).toMatch(/^Kills/);
    expect(items.slice(1)).toEqual(['Connections', 'History']);
    await user.click(screen.getByRole('menuitem', { name: 'History' }));
    expect(region('History')).toBeTruthy();
    expect(within(dock).getByRole('button', { name: 'More' }).getAttribute('aria-pressed')).toBe('true');
  });
});

describe('the widgets', () => {
  it('System info carries the system: pill, place, class, effect, statics and links out', async () => {
    wrap(<Widgets state={{}} />);
    const info = region('System info');
    expect(info.textContent).toContain('C3');
    // A wormhole's region and constellation codes are not shown.
    expect(info.textContent).not.toContain('A-R00001');
    expect(info.textContent).toContain('Class 3 wormhole');
    const effect = screen.getByLabelText(/^Pulsar: /);
    // Its tooltip lists what it changes in this class.
    act(() => effect.focus());
    expect((await screen.findAllByText('Shield capacity'))[0]!.nextElementSibling?.textContent).toBe('+58%');
    expect(
      within(screen.getByRole('list', { name: 'Statics' })).getByText('D845').nextSibling?.textContent,
    ).toBe('HS');
    // The links out are real buttons in the band, opening the other site in a new tab.
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    expect(within(info).queryAllByRole('link')).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'zKillboard' }));
    expect(open).toHaveBeenLastCalledWith(
      `https://zkillboard.com/system/${WH}/`,
      '_blank',
      'noopener,noreferrer',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Anoikis' }));
    expect(open).toHaveBeenLastCalledWith(
      'https://anoik.is/systems/J100001',
      '_blank',
      'noopener,noreferrer',
    );
    open.mockRestore();
    // The band: copy and the links out, then edit and Ping, Ping always last.
    const band = [...info.querySelectorAll('footer button')].map((b) => b.getAttribute('aria-label'));
    expect(band).toEqual(['Copy J100001', 'zKillboard', 'Dotlan', 'Anoikis']);
    // No browser titles anywhere in it: the app's tooltip names things.
    expect(info.querySelectorAll('[title]')).toHaveLength(0);
  });

  it('System info ends its band with edit, then Ping: filled, icon only, last', () => {
    const onPing = vi.fn();
    renderWithProviders(
      <TooltipProvider>
        <SystemInfoWidget
          mapId={MAP_ID}
          system={systemFixture(WH, { locked: true })}
          info={universe[WH]}
          canEdit
          onEdit={() => {}}
          onPing={onPing}
        />
      </TooltipProvider>,
    );
    const info = region('System info');
    const band = [...info.querySelectorAll('footer button')];
    expect(band.map((b) => b.getAttribute('aria-label'))).toEqual([
      'Copy J100001',
      'zKillboard',
      'Dotlan',
      'Anoikis',
      'Edit system',
      'Ping',
    ]);
    const ping = band.at(-1)!;
    expect(ping.textContent).toBe('');
    fireEvent.click(ping);
    expect(onPing).toHaveBeenCalledOnce();
    // The lock stays in the title bar, named by the app's tooltip.
    expect(within(info.querySelector('header')!).getByRole('img', { name: /lock/i })).toBeTruthy();
    expect(info.querySelectorAll('[title]')).toHaveLength(0);
  });

  it('System info shows known space with its security and no Anoikis link', () => {
    wrap(<Widgets state={{}} solarSystemId={JITA} />);
    expect(region('System info').textContent).toContain('High-sec 0.95');
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    fireEvent.click(screen.getByRole('button', { name: 'Dotlan' }));
    expect(open).toHaveBeenLastCalledWith(
      'https://evemaps.dotlan.net/system/Jita',
      '_blank',
      'noopener,noreferrer',
    );
    open.mockRestore();
    expect(screen.queryByRole('button', { name: 'Anoikis' })).toBeNull();
    // Where it is, under the name.
    expect(region('System info').querySelector('header')!.textContent).toContain('The Forge › Kimotoro');
  });

  it('sums each widget up in its title bar, and nothing appears twice', async () => {
    const signatures = [
      signatureFixture('s1', WH, 'ABC-123', { group: 'wormhole', type: 'D845' }),
      signatureFixture('s2', WH, 'DEF-456'),
      signatureFixture('s3', WH, 'GHI-789'),
      signatureFixture('s4', WH, 'JKL-012', { kind: 'anomaly', group: 'combat' }),
    ];
    window.localStorage.setItem(
      LAYOUT_KEY,
      JSON.stringify({ ...EMPTY_LAYOUT, visible: [...WITH_LOCAL, 'connections'] }),
    );
    const connections = [connectionFixture('c1', WH, JITA, { timeStatus: 'eol', massStatus: 'critical' })];
    wrap(
      <Widgets
        state={{
          signatures: new Map(signatures.map((s) => [s.id, s])),
          connections: new Map(connections.map((c) => [c.id, c])),
          characters: new Map([pilots[0]!, { ...pilots[1]!, online: false }].map((p) => [p.characterId, p])),
        }}
      />,
    );
    const title = (name: string) => region(name).querySelector('header')!.firstElementChild!.textContent;
    expect(title('Signatures')).toBe('Signatures4');
    expect(title('Local')).toBe('Local1');
    expect(title('Connections')).toBe('Connections11 EOL, 1 crit');
    await waitFor(() => expect(title('Kills')).toBe('Kills14h'));
    // The holder, the kill intel and the statics each live in one widget.
    expect(screen.getAllByRole('list', { name: 'Statics' })).toHaveLength(1);
    expect(screen.getAllByRole('group', { name: 'Kill intel' })).toHaveLength(1);
    expect(within(region('Kills')).queryByRole('group', { name: 'Kill intel' })).toBeNull();
  });

  it('System info keeps Labels and Tags on the map, its notes under More, nothing to edit and no status chip', async () => {
    const user = userEvent.setup();
    wrap(
      <Widgets
        state={{}}
        system={{
          status: 'hostile',
          systemLabelIds: ['wh2'],
          labelIds: ['l1'],
          customLabel: 'bait',
          temporaryName: 'C3a',
          description: 'Loki fleet lives here.\n\nThey log in at 19:00.',
        }}
      />,
    );
    const info = region('System info');
    // The status, the Labels and the Tags are on the map's node, not here.
    expect(within(info).queryByRole('img', { name: /^Status/ })).toBeNull();
    expect(within(info).queryByRole('list', { name: 'Labels' })).toBeNull();
    expect(within(info).queryByRole('list', { name: 'Tags' })).toBeNull();
    expect(info.textContent).not.toContain('bait');
    // The notes, whole, under More.
    expect(
      within(info)
        .getByText(/Loki fleet lives here/)
        .closest('[hidden]'),
    ).not.toBeNull();
    await user.click(within(info).getByRole('button', { name: 'More' }));
    expect(
      within(info)
        .getByText(/Loki fleet lives here/)
        .closest('[hidden]'),
    ).toBeNull();
    expect(within(info).getByText(/They log in at 19:00/)).toBeTruthy();
    // Nothing to type into or toggle.
    expect(within(info).queryAllByRole('textbox')).toEqual([]);
    expect(within(info).queryByRole('button', { name: 'WH1' })).toBeNull();
    expect(within(info).queryByRole('button', { name: /Status/ })).toBeNull();
  });

  it('System info sums up the kill intel: kills in view, the last kill and who kills here under More', async () => {
    const user = userEvent.setup();
    wrap(<Widgets state={{}} />);
    const info = region('System info');
    const intel = await within(info).findByRole('group', { name: 'Kill intel' });
    await waitFor(() => expect(intel.textContent).toBe('6 kills last hour6 last 24h'));
    expect(within(intel).getByRole('img', { name: 'Kills per hour, last 24 hours' })).toBeTruthy();
    await user.click(within(info).getByRole('button', { name: 'More' }));
    expect(info.textContent).toContain('Last killJust now, Guardian');
    expect(within(info).getByText('Top killers, last 7 days')).toBeTruthy();
    const killers = within(info).getByRole('list', { name: 'Most kills here, last 7 days' });
    expect(killers.textContent).toBe('HPTY9 kills');
    expect(within(killers).getByRole('link', { name: 'HPTY' }).getAttribute('href')).toBe(
      'https://zkillboard.com/alliance/99000002/',
    );
  });

  it('pastes probe scanner text with Ctrl+V anywhere outside a text field', async () => {
    const bodies: unknown[] = [];
    server.use(
      http.post(
        buildPath(routes.signatures.paste.path, { mapId: MAP_ID, solarSystemId: WH }),
        async ({ request }) => {
          bodies.push(await request.json());
          return HttpResponse.json({ added: 3, updated: 1, removed: 0, skipped: [] });
        },
      ),
    );
    wrap(<Widgets state={{ signatures: new Map([['s1', signatureFixture('s1', WH, 'XYZ-999')]]) }} />);
    // With signatures listed, the field gives way to Ctrl+V; there is no paste button.
    expect(screen.queryByRole('textbox', { name: 'Paste probe scanner results' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Paste/ })).toBeNull();
    expect(within(region('Signatures')).getByRole('checkbox', { name: 'Remove missing' })).toBeTruthy();
    const paste = (target: EventTarget, text: string) => {
      const event = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
      Object.defineProperty(event, 'clipboardData', { value: { getData: () => text } });
      act(() => void target.dispatchEvent(event));
    };
    // Into a field it is the field's text; random text is not a scan.
    const field = document.createElement('input');
    document.body.append(field);
    paste(field, 'ABC-123\tCosmic Signature');
    field.remove();
    paste(document.body, 'hello there');
    expect(await screen.findByText('Nothing to paste')).toBeTruthy();
    expect(bodies).toEqual([]);

    paste(document.body, 'ABC-123\tCosmic Signature\tWormhole\t\t0.0%\t2.1 AU');
    expect(await screen.findByText('3 new / 1 updated')).toBeTruthy();
    expect(bodies).toEqual([
      { text: 'ABC-123\tCosmic Signature\tWormhole\t\t0.0%\t2.1 AU', mode: 'replace' },
    ]);
  });

  it('routes Ctrl+V of a d-scan: its structures to the structures, its ships to a ping', async () => {
    const structureBodies: unknown[] = [];
    const signatureBodies: unknown[] = [];
    const opened: unknown[] = [];
    const listen = (e: Event) => opened.push((e as CustomEvent).detail);
    window.addEventListener(OPEN_ALERT_EVENT, listen);
    server.use(
      http.get(routes.universe.shipTypes.path, () =>
        HttpResponse.json([{ id: 11993, name: 'Cerberus', group: 'Heavy Assault Cruiser' }]),
      ),
      http.post(
        buildPath(routes.structures.paste.path, { mapId: MAP_ID, solarSystemId: WH }),
        async ({ request }) => {
          structureBodies.push(await request.json());
          return HttpResponse.json({ added: 2, updated: 0, skipped: [] });
        },
      ),
      http.post(
        buildPath(routes.signatures.paste.path, { mapId: MAP_ID, solarSystemId: WH }),
        async ({ request }) => {
          signatureBodies.push(await request.json());
          return HttpResponse.json({ added: 1, updated: 0, removed: 0, skipped: [] });
        },
      ),
    );
    wrap(<Widgets state={{ signatures: new Map([['s1', signatureFixture('s1', WH, 'XYZ-999')]]) }} />);
    // The Structures widget has no paste bar of its own any more.
    expect(screen.queryByRole('textbox', { name: 'Paste structures or a timer' })).toBeNull();
    const paste = (text: string) => {
      const event = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
      Object.defineProperty(event, 'clipboardData', { value: { getData: () => text } });
      act(() => void document.body.dispatchEvent(event));
    };
    const dscan = '35832\tJ123456 - Home\tAstrahus\t1,234 km\n11993\tSome Ship\tCerberus\t12 km';
    paste(dscan);
    expect(await screen.findByText('2 added')).toBeTruthy();
    // Only the structure rows go to the structures.
    expect(structureBodies).toEqual([{ text: '35832\tJ123456 - Home\tAstrahus\t1,234 km' }]);
    expect(signatureBodies).toEqual([]);
    // The ships propose a ping about the system.
    await waitFor(() => expect(opened).toEqual([{ solarSystemId: WH, message: { title: '1 Cerberus' } }]));
    window.removeEventListener(OPEN_ALERT_EVENT, listen);
  });

  it('hands a pasted fit to the fit field open now, and says when there is none', async () => {
    const filled: string[] = [];
    const fill = (text: string) => filled.push(text);
    function FitField() {
      useFitPasteTarget(fill);
      return null;
    }
    const fit = '[Megathron, Roller]\n1600mm Rolled Tungsten Compact Plates';
    const paste = (text: string) => {
      const event = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
      Object.defineProperty(event, 'clipboardData', { value: { getData: () => text } });
      act(() => void document.body.dispatchEvent(event));
    };
    const view = wrap(<Widgets state={{}} />);
    paste(fit);
    expect(await screen.findByText('Nothing to paste')).toBeTruthy();
    expect(filled).toEqual([]);
    view.unmount();
    wrap(
      <>
        <Widgets state={{}} />
        <FitField />
      </>,
    );
    paste(fit);
    expect(filled).toEqual([fit]);
  });

  it('Local lists who is in the system on one line each, mine first and highlighted, with their ships', () => {
    showLocal();
    wrap(<Widgets state={{ characters: new Map(pilots.map((p) => [p.characterId, p])) }} />);
    const local = region('Local');
    const rows = within(local).getAllByRole('listitem');
    expect(rows.map((r) => r.textContent)).toEqual([
      `${me.characters[0]!.name}, you${me.characters[0]!.name}'s Loki`,
      "Hostile GuyHostile Guy's Loki",
    ]);
    expect(rows[0]!.querySelector('button')!.dataset.mine).toBe('true');
    expect(rows[1]!.querySelector('button')!.dataset.mine).toBeUndefined();
    expect(within(rows[1]!).getByRole('img', { name: /Loki/ })).toBeTruthy();
    expect(within(local.querySelector('header')!).getByText('2')).toBeTruthy();
  });

  it('Local shows the online pilots only: offline ones are left out of the list and the count', () => {
    showLocal();
    wrap(
      <Widgets
        state={{
          characters: new Map([pilots[0]!, { ...pilots[1]!, online: false }].map((p) => [p.characterId, p])),
        }}
      />,
    );
    const local = region('Local');
    expect(local.querySelector('header')!.firstElementChild!.textContent).toBe('Local1');
    expect(within(local).getAllByRole('listitem')).toHaveLength(1);
    expect(within(local).queryByText('Hostile Guy')).toBeNull();
    expect(within(local).queryByText(/offline/i)).toBeNull();
  });

  it('Local turns its count red while a hostile pilot is here, with no words and no tags', async () => {
    showLocal();
    server.use(
      http.get(routes.intel.standings.path, () =>
        HttpResponse.json({
          standings: [{ id: 95_000_001, standing: -10, kind: 'character' }],
          missingScopes: false,
          overrides: [],
        }),
      ),
    );
    wrap(<Widgets state={{ characters: new Map(pilots.map((p) => [p.characterId, p])) }} />);
    const header = region('Local').querySelector('header')!;
    const count = within(header).getByText('2');
    await waitFor(() => expect(count.dataset.danger).toBe('true'));
    expect(header.firstElementChild!.textContent).toBe('Local2');
    expect(within(region('Local')).queryByRole('img', { name: /Standing/ })).toBeNull();
  });

  it('Local says nobody is here when every pilot is offline', () => {
    showLocal();
    wrap(
      <Widgets
        state={{ characters: new Map(pilots.map((p) => [p.characterId, { ...p, online: false }])) }}
      />,
    );
    const local = region('Local');
    expect(within(local).getByText('Nobody here')).toBeTruthy();
    expect(local.querySelector('header')!.firstElementChild!.textContent).toBe('Local0');
  });

  it('Kills lists the killmails only, with choices for the list', async () => {
    const user = userEvent.setup();
    wrap(<Widgets state={{}} />);
    const kills = region('Kills');
    expect(await within(kills).findByText('Guardian')).toBeTruthy();
    expect(within(kills).getByText('1.3b')).toBeTruthy();
    expect(within(kills).getByText('by [HPTY] +3')).toBeTruthy();
    expect(
      within(kills)
        .getByRole('link', { name: /Killmail Guardian on zKillboard/ })
        .getAttribute('href'),
    ).toBe('https://zkillboard.com/kill/1/');
    // The system's numbers are System info's.
    expect(within(kills).queryByRole('group', { name: 'Kill intel' })).toBeNull();
    expect(within(kills).queryByText('Who flies here')).toBeNull();

    // Every system on the map: the system's name leads each row.
    await user.click(within(kills).getByRole('button', { name: 'Kill list settings' }));
    await user.click(await screen.findByRole('menuitemradio', { name: 'Every system on the map' }));
    await user.keyboard('{Escape}');
    expect(await within(kills).findByText(/Jita/)).toBeTruthy();
    expect(JSON.parse(window.localStorage.getItem(`dbk-kills-settings:${MAP_ID}`)!)).toMatchObject({
      scope: 'all',
    });
  });

  it('System info names the holder and the claiming corporation, and asks to link again for standings', async () => {
    const held = activityFixture();
    held.intel.sovereignty = {
      kind: 'alliance',
      holder: { id: 1354830081, name: 'Goonswarm Federation', ticker: 'CONDI' },
      corporation: { id: 98000001, name: 'KarmaFleet', ticker: 'KARMA' },
    };
    server.use(
      http.get(routes.intel.system.path, () => HttpResponse.json(held)),
      http.get(routes.intel.standings.path, () =>
        HttpResponse.json({ standings: [], missingScopes: true, overrides: [] }),
      ),
    );
    const user = userEvent.setup();
    wrap(<Widgets state={{}} />);
    const info = region('System info');
    await user.click(within(info).getByRole('button', { name: 'More' }));
    const holder = await within(info).findByRole('link', { name: /Goonswarm Federation/ });
    // One short line: the name and ticker; who claimed it is in the tooltip.
    expect(holder.textContent).toBe('Goonswarm Federation CONDI');
    expect(info.textContent).not.toContain('claimed by');
    expect(holder.closest('p')!.querySelector('[title]')).toBeNull();
    act(() => holder.focus());
    expect((await screen.findByRole('tooltip')).textContent).toContain('claimed by KarmaFleet [KARMA]');
    const relink = await within(info).findByRole('link', { name: 'Link your characters again' });
    expect(relink.getAttribute('href')).toContain('/api/auth/eve/login');
    // A neutral holder has no tag.
    expect(within(holder.closest('p')!).queryByRole('img', { name: /^Standing/ })).toBeNull();
  });

  it("System info tags one's own alliance +10 dark blue with no contacts loaded", async () => {
    const held = activityFixture();
    held.intel.sovereignty = {
      kind: 'alliance',
      holder: { id: 1354830081, name: 'Goonswarm Federation', ticker: 'CONDI' },
      corporation: null,
    };
    const mine = meFixture();
    mine.characters[0]!.allianceId = 1354830081;
    server.use(
      http.get(routes.intel.system.path, () => HttpResponse.json(held)),
      http.get(routes.accounts.me.path, () => HttpResponse.json(mine)),
      // The contacts read never answers: one's own alliance comes from one's own characters.
      http.get(routes.intel.standings.path, () => new Promise<never>(() => {})),
    );
    const user = userEvent.setup();
    wrap(<Widgets state={{}} />);
    const info = region('System info');
    await user.click(within(info).getByRole('button', { name: 'More' }));
    const holder = await within(info).findByRole('link', { name: /Goonswarm Federation/ });
    const tag = await within(holder.closest('p')!).findByRole('img', { name: 'Standing +10 Excellent' });
    expect(tag.textContent).toBe('+');
    expect(tag.style.background).toBe('var(--dbk-standing-excellent)');
  });
});

describe('window geometry', () => {
  const area = { width: 1440, height: 848 };

  it('keeps windows 10 px inside the map and snaps them to its edges and to each other', () => {
    expect(clampBox({ x: -50, y: 900, w: 300, h: 200 }, area)).toEqual({ x: 10, y: 638, w: 300, h: 200 });
    // 7 px from the left edge's line: snapped onto it.
    expect(moveBox({ x: 100, y: 100, w: 300, h: 200 }, -83, 0, area, []).x).toBe(GUTTER);
    // Next to another window: 10 px apart, tops aligned.
    const other = { x: 500, y: 104, w: 200, h: 200 };
    expect(moveBox({ x: 100, y: 100, w: 300, h: 200 }, 85, 0, area, [other])).toMatchObject({
      x: 190,
      y: 104,
    });
  });

  it('resizes from a corner, never below the minimum, the opposite corner staying', () => {
    const start = { x: 400, y: 100, w: 300, h: 300 };
    expect(resizeBox(start, { x: -1, y: -1 }, 40, 30, area, [])).toEqual({ x: 440, y: 130, w: 260, h: 270 });
    expect(resizeBox(start, { x: 1, y: 1 }, -1000, -1000, area, [])).toEqual({
      x: 400,
      y: 100,
      w: MIN_SIZE.w,
      h: MIN_SIZE.h,
    });
  });

  it('keeps a window by the right or bottom edge there on another screen size', () => {
    const box = { x: 1040, y: 600, w: 390, h: 238 };
    const stored = toStored(box, area);
    expect(stored).toMatchObject({ right: true, bottom: true, x: 10, y: 10 });
    expect(fromStored(stored, { width: 1920, height: 1028 })).toEqual({ x: 1520, y: 780, w: 390, h: 238 });
    expect(toStored({ x: 10, y: 10, w: 300, h: 200 }, area)).toEqual({ x: 10, y: 10, w: 300, h: 200 });
  });

  it('docks a narrow column: about 360 px, 320-400, never more than 30% of the map', () => {
    expect(dockWidth({ width: 1440, height: 848 })).toBe(360);
    expect(dockWidth({ width: 1920, height: 1028 })).toBe(400);
    expect(dockWidth({ width: 1000, height: 600 })).toBe(300);
    expect(dockWidth({ width: 1440, height: 848 }, 333)).toBe(333);
  });

  it('sizes docked windows to their content, up to their share of the map', () => {
    const column = dockColumn(['kills', 'info', 'local', 'signatures'], area, {
      info: 110,
      signatures: 900,
      local: 48,
      kills: 60,
    });
    // System info, Signatures, Local, Routes, Kills: top to bottom.
    expect(Object.keys(column)).toEqual(['info', 'signatures', 'local', 'kills']);
    expect(column.info).toEqual({ x: 1440 - GUTTER - 360, y: GUTTER, w: 360, h: 110 });
    // Signatures stops at 45% of the map and scrolls; a pilot list of two is two rows tall.
    expect(column.signatures!.h).toBe(Math.round(848 * 0.45));
    expect(column.signatures!.y).toBe(GUTTER + 110 + DOCK_GAP);
    // A pilot list of two would be two rows: Local keeps its minimum, three rows.
    expect(column.local!.h).toBe(minSize('local').h);
    expect(column.kills!.y).toBe(column.local!.y + minSize('local').h + DOCK_GAP);
    // A height someone gave by hand wins over the content, either way.
    expect(dockColumn(['signatures'], area, { signatures: 900 }, { signatures: 200 }).signatures!.h).toBe(
      200,
    );
    expect(dockColumn(['signatures'], area, { signatures: 100 }, { signatures: 300 }).signatures!.h).toBe(
      300,
    );
    // Wide enough for its widest window's minimum.
    expect(dockColumn(['signatures'], { width: 1000, height: 600 }, {}).signatures!.w).toBe(320);
  });

  it('gives every window a minimum that shows something useful', () => {
    expect(minSize('signatures')).toEqual({ w: 320, h: 180 });
    expect(minSize('info')).toEqual({ w: 300, h: 110 });
    expect(minSize('local')).toEqual({ w: 240, h: 130 });
    expect(minSize('routes')).toEqual({ w: 280, h: 150 });
    expect(minSize('kills')).toEqual({ w: 280, h: 130 });
    expect(minSize('comments')).toEqual({ w: 260, h: 140 });
    expect(
      resizeBox(
        { x: 400, y: 100, w: 400, h: 400 },
        { x: 1, y: 1 },
        -1000,
        -1000,
        area,
        [],
        minSize('signatures'),
      ),
    ).toMatchObject({
      w: 320,
      h: 180,
    });
  });

  it('shrinks the lowest windows first when the column runs past the bottom, down to their minimums', () => {
    const ids = ['info', 'signatures', 'local', 'routes', 'kills'];
    const natural = { info: 150, signatures: 400, local: 200, routes: 120, kills: 200 };
    const mid = { width: 1000, height: 800 };
    const column = dockColumn(ids, mid, natural);
    const last = column.kills!;
    expect(last.y + last.h).toBe(mid.height - GUTTER);
    expect(column.info!.h).toBe(150);
    // Kills and Routes give way first, then Signatures down to five rows, then Local; System info
    // keeps its content.
    expect(column.kills!.h).toBe(minSize('kills').h);
    expect(column.routes!.h).toBe(minSize('routes').h);
    expect(column.signatures!.h).toBe(minSize('signatures').h);
    expect(column.local!.h).toBe(
      800 - 2 * GUTTER - 4 * DOCK_GAP - 150 - 180 - minSize('kills').h - minSize('routes').h,
    );

    // Too small for all of them: each stays at its minimum and scrolls, never smaller.
    const small = dockColumn(ids, { width: 1000, height: 600 }, natural);
    for (const id of ids) expect(small[id]!.h, id).toBe(minSize(id).h);
  });

  it('stacks the column around floating windows that stand over it', () => {
    const layout: WidgetsLayout = {
      ...EMPTY_LAYOUT,
      // Over the column's left part, a third of the way down.
      boxes: { signatures: { x: 900, y: 300, w: 400, h: 230, fixed: true } },
    };
    const natural = { info: 150, local: 150, routes: 150, kills: 150 };
    const resolved = resolveBoxes(layout, area, WITH_LOCAL, natural);
    const sigs = resolved.boxes.signatures!;
    expect(sigs).toEqual({ x: 900, y: 300, w: 400, h: 230 });
    // Nothing docked under it, all inside the map, in the column's order, 8 px apart at least.
    const docked = ['info', 'local', 'routes', 'kills'].map((id) => resolved.boxes[id]!);
    for (const box of docked) {
      expect(
        box.x < sigs.x + sigs.w &&
          sigs.x < box.x + box.w &&
          box.y < sigs.y + sigs.h &&
          sigs.y < box.y + box.h,
      ).toBe(false);
      expect(box.y + box.h).toBeLessThanOrEqual(area.height - GUTTER);
    }
    for (let i = 1; i < docked.length; i++)
      expect(docked[i]!.y).toBeGreaterThanOrEqual(docked[i - 1]!.y + docked[i - 1]!.h + DOCK_GAP);
    // Some go on below it, clear of it.
    expect(docked.at(-1)!.y).toBeGreaterThanOrEqual(sigs.y + sigs.h + DOCK_GAP);
    // A floating window beside the column changes nothing.
    const beside = resolveBoxes(
      { ...EMPTY_LAYOUT, boxes: { signatures: { x: 20, y: 300, w: 400, h: 250 } } },
      area,
      WITH_LOCAL,
      natural,
    );
    expect(beside.boxes.local!.y).toBe(GUTTER + 150 + DOCK_GAP);
  });

  it('keeps a floating window snapped under another under it', () => {
    const layout: WidgetsLayout = {
      ...EMPTY_LAYOUT,
      boxes: {
        signatures: { x: 20, y: 30, w: 400, h: 200 },
        local: { x: 20, y: 999, w: 400, h: 140, below: 'signatures' },
        kills: { x: 20, y: 999, w: 400, h: 140, below: 'local' },
      },
    };
    const at = (natural: Record<string, number>) =>
      resolveBoxes(layout, area, ['signatures', 'local', 'kills'], natural).boxes;
    const small = at({ signatures: 200, local: 150, kills: 140 });
    expect(small.local!.y).toBe(30 + 200 + GUTTER);
    expect(small.kills!.y).toBe(small.local!.y + 150 + GUTTER);
    // Signatures grows: both move down with it.
    const grown = at({ signatures: 300, local: 150, kills: 140 });
    expect(grown.local!.y).toBe(30 + 300 + GUTTER);
    expect(grown.kills!.y).toBe(grown.local!.y + 150 + GUTTER);
    // A loop someone could not make by hand is broken, not followed forever.
    const loop = resolveBoxes(
      {
        ...EMPTY_LAYOUT,
        boxes: {
          local: { x: 20, y: 30, w: 400, h: 140, below: 'kills' },
          kills: { x: 20, y: 400, w: 400, h: 140, below: 'local' },
        },
      },
      area,
      ['local', 'kills'],
      {},
    );
    expect(Object.keys(loop.boxes).sort()).toEqual(['kills', 'local']);
  });

  it('knows which window a box was dropped under, never one under itself', () => {
    const layout: WidgetsLayout = {
      ...EMPTY_LAYOUT,
      boxes: { local: { x: 20, y: 250, w: 300, h: 140, below: 'signatures' } },
    };
    const floating = {
      signatures: { x: 20, y: 30, w: 400, h: 200 },
      local: { x: 20, y: 250, w: 300, h: 140 },
    };
    expect(snappedUnder('kills', { x: 100, y: 400, w: 300, h: 140 }, floating, layout)).toBe('local');
    expect(snappedUnder('kills', { x: 600, y: 400, w: 300, h: 140 }, floating, layout)).toBeUndefined();
    expect(snappedUnder('kills', { x: 100, y: 420, w: 300, h: 140 }, floating, layout)).toBeUndefined();
    // Signatures dropped under Local, which hangs under Signatures: no loop.
    expect(snappedUnder('signatures', { x: 20, y: 400, w: 400, h: 200 }, floating, layout)).toBeUndefined();
  });

  it('fixes a floating window’s height when resized by hand, keeps it when moved, and fits it again', () => {
    const moved = placeFloating(EMPTY_LAYOUT, 'local', { x: 20, y: 30, w: 300, h: 200 }, area);
    expect(moved.boxes.local!.fixed).toBeUndefined();
    const resized = placeFloating(moved, 'local', { x: 20, y: 30, w: 300, h: 260 }, area, { resized: true });
    expect(resized.boxes.local).toMatchObject({ h: 260, fixed: true });
    const again = placeFloating(resized, 'local', { x: 60, y: 30, w: 300, h: 260 }, area, { below: 'info' });
    expect(again.boxes.local).toMatchObject({ x: 60, fixed: true, below: 'info' });
    expect(resolveBoxes(again, area, ['local'], { local: 500 }).boxes.local!.h).toBe(260);
    const fitted = fitToContent({ ...again, caps: { info: 300, kills: 200 } }, 'local');
    expect(fitted.boxes.local!.fixed).toBeUndefined();
    expect(fitted.caps).toEqual({ info: 300, kills: 200 });
    expect(fitToContent({ ...again, caps: { info: 300 } }).caps).toBeUndefined();
  });

  it('floats a window someone moved, as tall as its content, or the height it was given by hand', () => {
    const layout: WidgetsLayout = {
      ...EMPTY_LAYOUT,
      boxes: { signatures: { x: 20, y: 30, w: 400, h: 300 } },
    };
    const resolved = resolveBoxes(layout, area, WITH_LOCAL, { signatures: 250, info: 100 });
    expect(resolved.boxes.signatures).toEqual({ x: 20, y: 30, w: 400, h: 250 });
    // Short content: its minimum.
    expect(resolveBoxes(layout, area, WITH_LOCAL, { signatures: 60 }).boxes.signatures!.h).toBe(180);
    const fixed = { ...layout, boxes: { signatures: { ...layout.boxes.signatures!, fixed: true as const } } };
    expect(resolveBoxes(fixed, area, WITH_LOCAL, { signatures: 250 }).boxes.signatures!.h).toBe(300);
    expect([...resolved.docked]).toEqual(['info', 'local', 'routes', 'kills']);
    expect(resolved.column!.width).toBe(360 + 2 * GUTTER);
    const kills = resolved.boxes.kills!;
    expect(resolved.column!.bottom).toBe(kills.y + kills.h + GUTTER);
    expect(resolveBoxes(EMPTY_LAYOUT, area, []).column).toBeNull();
  });

  it('keeps a resized docked window’s height and the column’s width', () => {
    const resized = resizeDocked(EMPTY_LAYOUT, 'local', { x: 1000, y: 200, w: 380, h: 150 }, area);
    expect(resized.caps).toEqual({ local: 150 });
    expect(resized.dockWidth).toBe(380);
    expect(resizeDocked(resized, 'local', { x: 0, y: 0, w: 380, h: 90 }, area).dockWidth).toBe(380);
  });

  it('reads layouts kept before the column: the widgets stay, the windows go back to it', () => {
    const v1 = {
      visible: ['info', 'local'],
      boxes: { local: { x: 1, y: 2, w: 300, h: 600 } },
      order: ['local'],
    };
    expect(parseLayout(v1)).toEqual({
      version: LAYOUT_VERSION,
      visible: ['info', 'local'],
      boxes: {},
      order: ['local'],
    });
    const v2 = { ...v1, version: LAYOUT_VERSION, caps: { local: 200 } };
    expect(parseLayout(v2)).toEqual(v2);
    expect(parseLayout({ visible: 3 })).toBeNull();
    expect(parseLayout(null)).toBeNull();
  });

  it('carries the old sidebar’s hidden sections over as hidden widgets', () => {
    expect(migrateSidebarLayout({ hidden: ['system', 'kills', 'activity'], order: [] })).toEqual([
      'signatures',
      'local',
      'routes',
    ]);
    expect(migrateSidebarLayout({ hidden: ['history'], order: ['local'] })).toBeNull();
    expect(migrateSidebarLayout('nonsense')).toBeNull();
  });
});

describe('Edit system', () => {
  beforeAll(() => {
    // Radix Select reads pointer capture and scrolls the chosen option into view; jsdom has neither.
    Object.assign(Element.prototype, {
      hasPointerCapture: () => false,
      releasePointerCapture: () => {},
      scrollIntoView: () => {},
    });
  });

  function Dialog({
    system,
    info = universe[WH],
    role = 'member',
    onManageTags,
    onClose = () => {},
  }: {
    system?: Partial<MapSystemDto>;
    info?: UniverseSystemDto;
    role?: 'member' | 'manager';
    onManageTags?(): void;
    onClose?(): void;
  }) {
    const store = useMapStore(MAP_ID);
    return (
      <EditSystemDialog
        system={systemFixture(info?.id ?? WH, system)}
        info={info}
        labels={mapDto.labels}
        systemLabels={mapDto.systemLabels ?? []}
        can={mapPermissions(role)}
        store={store}
        onManageLabels={() => {}}
        onManageTags={onManageTags}
        onClose={onClose}
      />
    );
  }

  function recordPatches(solarSystemId = WH) {
    const patches: unknown[] = [];
    server.use(
      http.patch(
        buildPath(routes.systems.update.path, { mapId: MAP_ID, solarSystemId }),
        async ({ request }) => {
          patches.push(await request.json());
          return HttpResponse.json(systemFixture(solarSystemId));
        },
      ),
    );
    return patches;
  }

  it('edits the names, status, labels, custom label, tags and notes, each saved as it is made', async () => {
    const patches = recordPatches();
    const user = userEvent.setup();
    wrap(<Dialog system={{ status: 'hostile' }} />);
    const dialog = screen.getByRole('dialog', { name: /Edit system/ });
    // No free-text tag.
    expect(within(dialog).queryByRole('textbox', { name: 'Tag' })).toBeNull();
    await user.type(within(dialog).getByRole('textbox', { name: 'Temporary name' }), 'C3a{Enter}');
    // Enter saves the field and leaves the dialog open.
    expect(screen.getByRole('dialog')).toBeTruthy();

    // Status is one select: the current one with its name, the list with a line on each.
    const status = within(dialog).getByRole('combobox', { name: 'Status' });
    expect(status.textContent).toBe('Hostile');
    await user.click(status);
    const friendly = await screen.findByRole('option', { name: /^Friendly/ });
    expect(friendly.textContent).toContain('Friends live here.');
    await user.click(friendly);

    // Labels: a combobox listing the map's Labels, a description as the second line; picking one
    // keeps the list open.
    await user.click(within(dialog).getByRole('combobox', { name: 'Labels' }));
    const labelList = await screen.findByRole('listbox', { name: 'Labels' });
    expect(
      within(labelList)
        .getAllByRole('option')
        .map((o) => o.getAttribute('aria-selected')),
    ).toEqual(['false', 'false']);
    const wh2 = within(labelList).getByRole('option', { name: 'WH2' });
    expect(wh2.textContent).toContain('Second hole');
    await user.click(wh2);
    expect(within(labelList).getByRole('option', { name: 'WH1' })).toBeTruthy();
    await user.type(within(dialog).getByRole('textbox', { name: 'Custom label' }), 'bait{Enter}');
    await user.type(within(dialog).getByRole('textbox', { name: 'Notes' }), 'Loki fleet in C3');
    // Tags: typing filters, Enter puts the one found on.
    await user.type(within(dialog).getByRole('combobox', { name: 'Tags' }), 'stag{Enter}');
    await waitFor(() => expect(patches).toHaveLength(6));
    expect(patches.slice(0, 4)).toEqual([
      { temporaryName: 'C3a' },
      { status: 'friendly' },
      { systemLabelIds: ['wh2'] },
      { customLabel: 'bait' },
    ]);
    expect(patches.slice(4)).toEqual(
      expect.arrayContaining([{ description: 'Loki fleet in C3' }, { labelIds: ['l1'] }]),
    );
    // The header says the changes are in.
    await waitFor(() => expect(within(dialog).getByRole('status').textContent).toBe('Saved'));
  });

  it('shows what is on as chips in map order, × or Backspace takes one off', async () => {
    const patches = recordPatches();
    const user = userEvent.setup();
    wrap(<Dialog system={{ systemLabelIds: ['wh2', 'wh1'], customLabel: 'bait', labelIds: ['l1'] }} />);
    const dialog = screen.getByRole('dialog', { name: /Edit system/ });
    const chosen = within(dialog).getByRole('list', { name: 'Labels: chosen' });
    expect(
      within(chosen)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['WH1', 'WH2']);
    expect(
      within(within(dialog).getByRole('list', { name: 'Tags: chosen' })).getByText('Staging'),
    ).toBeTruthy();
    // On is ticked in the list.
    await user.click(within(dialog).getByRole('combobox', { name: 'Labels' }));
    const list = await screen.findByRole('listbox', { name: 'Labels' });
    expect(within(list).getByRole('option', { name: 'WH1' }).getAttribute('aria-selected')).toBe('true');
    await user.click(within(chosen).getByRole('button', { name: 'Remove WH2' }));
    await user.click(within(dialog).getByRole('combobox', { name: 'Tags' }));
    await user.keyboard('{Backspace}');
    await waitFor(() => expect(patches).toEqual([{ systemLabelIds: ['wh1'] }, { labelIds: [] }]));
    // Nothing previews the node any more.
    expect(within(dialog).queryByRole('figure', { name: 'On the map' })).toBeNull();
    expect(
      (within(dialog).getByRole('textbox', { name: 'Custom label' }) as HTMLInputElement).maxLength,
    ).toBe(16);
  });

  it('Escape closes an open list first, then the dialog', async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    wrap(<Dialog onClose={onClose} />);
    const dialog = screen.getByRole('dialog', { name: /Edit system/ });
    await user.click(within(dialog).getByRole('combobox', { name: 'Tags' }));
    expect(await screen.findByRole('listbox', { name: 'Tags' })).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox', { name: 'Tags' })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalled();
  });

  it('heads a wormhole with its class, never its region code, and known space with region › constellation', () => {
    const { unmount } = wrap(<Dialog />);
    let dialog = screen.getByRole('dialog', { name: /Edit system/ });
    expect(within(dialog).getByRole('heading', { name: /J100001/ })).toBeTruthy();
    const described = () => document.getElementById(dialog.getAttribute('aria-describedby')!)!.textContent;
    expect(described()).toContain('Class 3 wormhole');
    expect(described()).not.toContain('A-R00001');
    // The real name is the custom name's placeholder.
    expect(
      (within(dialog).getByRole('textbox', { name: 'Custom name' }) as HTMLInputElement).placeholder,
    ).toBe('J100001');
    unmount();

    wrap(<Dialog info={universe[JITA]} />);
    dialog = screen.getByRole('dialog', { name: /Edit system/ });
    expect(described()).toContain('The Forge › Kimotoro');
  });

  it('clears a name with its button; Escape puts unsaved typing back first, then closes', async () => {
    const patches = recordPatches();
    const onClose = vi.fn();
    const user = userEvent.setup();
    wrap(<Dialog system={{ customName: 'Home' }} onClose={onClose} />);
    const dialog = screen.getByRole('dialog', { name: /Edit system/ });
    await user.click(within(dialog).getByRole('button', { name: 'Clear custom name' }));
    await waitFor(() => expect(patches).toEqual([{ customName: null }]));

    const temp = within(dialog).getByRole('textbox', { name: 'Temporary name' }) as HTMLInputElement;
    await user.type(temp, 'C3b');
    await user.keyboard('{Escape}');
    expect(temp.value).toBe('');
    expect(onClose).not.toHaveBeenCalled();
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalled();
    expect(patches).toHaveLength(1);
  });

  it('shows the lock and Manage tags to managers only', async () => {
    const patches = recordPatches();
    const onManageTags = vi.fn();
    const user = userEvent.setup();
    const { unmount } = wrap(<Dialog onManageTags={onManageTags} />);
    let dialog = screen.getByRole('dialog', { name: /Edit system/ });
    expect(within(dialog).queryByRole('switch', { name: /Lock position/ })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: 'Manage tags' })).toBeNull();
    unmount();

    wrap(<Dialog role="manager" onManageTags={onManageTags} />);
    dialog = screen.getByRole('dialog', { name: /Edit system/ });
    await user.click(within(dialog).getByRole('switch', { name: /Lock position/ }));
    await waitFor(() => expect(patches).toEqual([{ locked: true }]));
    await user.click(within(dialog).getByRole('button', { name: 'Manage tags' }));
    expect(onManageTags).toHaveBeenCalled();
  });
});

/**
 * The windows' own stylesheet in the document, with the class names this build gives them: what
 * a press can reach depends on its `pointer-events` rules.
 */
function installWindowStyles() {
  const css = readFileSync(join(process.cwd(), 'apps/web/src/map/widgets/window.module.css'), 'utf8')
    .replace(/:global\(([^)]*)\)/g, '$1')
    .replace(/\.([a-zA-Z][\w-]*)/g, (all, name: string) => {
      const generated = (win as Record<string, string | undefined>)[name];
      return generated ? `.${generated}` : all;
    });
  const style = document.createElement('style');
  style.textContent = css;
  document.head.append(style);
  return () => style.remove();
}

describe('menus in widget windows', () => {
  it('open one at a time: a press outside the open menu, on another window too, only closes it', async () => {
    const removeStyles = installWindowStyles();
    try {
      const user = userEvent.setup();
      const signatures = [
        signatureFixture('s1', WH, 'ABC-123', { group: 'wormhole' }),
        signatureFixture('s2', WH, 'DEF-456', { group: 'wormhole' }),
      ];
      const connections = [connectionFixture('c1', WH, JITA)];
      wrap(
        <Widgets
          state={{
            signatures: new Map(signatures.map((s) => [s.id, s])),
            connections: new Map(connections.map((c) => [c.id, c])),
          }}
        />,
      );
      // An open menu hides the rest from assistive technology (aria-hidden): look past that.
      const windowOf = (name: string) => screen.getByRole('region', { name, hidden: true });
      const trigger = (window: string, name: string) =>
        within(windowOf(window)).getByRole('button', { name, hidden: true });
      const menus = () => screen.queryAllByRole('menu');

      await user.click(trigger('Signatures', 'Signature settings'));
      expect(menus()).toHaveLength(1);
      expect(trigger('Signatures', 'Signature settings').getAttribute('aria-expanded')).toBe('true');

      // While a menu is open everything outside it is inert, the windows' contents included: another
      // window's menu button cannot be pressed (it used to open a second menu over the first, and
      // the first then stayed open whatever was pressed).
      await expect(user.click(trigger('Routes', 'Route options'))).rejects.toThrow(/pointer-events: none/);
      expect(menus()).toHaveLength(1);
      // The press lands on the window, which only closes the menu.
      await user.click(windowOf('Signatures'));
      await waitFor(() => expect(menus()).toHaveLength(0));
      expect(trigger('Signatures', 'Signature settings').getAttribute('aria-expanded')).toBe('false');

      // The next press opens the other one, alone.
      await user.click(trigger('Routes', 'Route options'));
      expect(menus()).toHaveLength(1);
      await user.keyboard('{Escape}');
      await waitFor(() => expect(menus()).toHaveLength(0));
    } finally {
      removeStyles();
    }
  });
});
