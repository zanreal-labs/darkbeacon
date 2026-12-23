// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';
import {
  DEFAULT_ROUTE_PREFERENCES,
  routes,
  type HubRouteDto,
  type HubRoutesDto,
  type MapExitDto,
  type RouteDto,
  type RouteStepDto,
  type RouteWatchDto,
  type ThreatDto,
  type RouteWatchListDto,
} from '@darkbeacon/shared';
import { mapPermissions } from '../../lib/roles';
import { MAP_ID, meFixture } from '../../test/fixtures';
import { installFlowMocks, renderWithProviders, setupMockServer } from '../../test/setup';
import { Toaster, TooltipProvider } from '../../ui';
import { SECURITY_COLORS } from '../nodeFacts';
import { RoutesWidget, unreachableText } from './RoutesSection';
import { SPACE_COLORS, stepClass, stepClassColor, stepLook } from './RouteStrip';

const step = (
  solarSystemId: number,
  name: string,
  security: number,
  extra: Partial<RouteStepDto> = {},
): RouteStepDto => ({
  solarSystemId,
  name,
  security,
  whClass: security >= 0.45 ? 7 : security > 0 ? 8 : 9,
  classLabel: null,
  via: 'gate',
  connectionId: null,
  regionName: 'The Forge',
  ...extra,
});

const START = step(31000001, 'J100001', -1, { whClass: 3, via: 'start', regionName: 'A-R00001' });
const jita: HubRouteDto = {
  solarSystemId: 30000142,
  name: 'Jita',
  security: 0.946,
  kind: 'map',
  near: null,
  jumps: 3,
  steps: [
    START,
    step(30002813, 'Tama', 0.3, { via: 'wormhole', connectionId: 'c1', regionName: 'The Citadel' }),
    step(30000144, 'Perimeter', 0.94, { edge: 'ansiblex', via: 'bridge' }),
    step(30000142, 'Jita', 0.946),
  ],
};
const far: HubRouteDto = { ...jita, solarSystemId: 30002187, name: 'Amarr', jumps: null, steps: [] };

// Radix measures controls with ResizeObserver, which jsdom lacks.
installFlowMocks();

const queries: URLSearchParams[] = [];
/** The map's route alerts as the server keeps them, and what was asked of it. */
let watchList: RouteWatchListDto = { watches: [], home: null };
const watchRequests: Array<{ method: string; body: unknown }> = [];
const watch = (extra: Partial<RouteWatchDto> = {}): RouteWatchDto => ({
  id: 'w1',
  mapId: MAP_ID,
  accountId: 'acc-demo',
  ownerName: 'Demo pilot',
  target: { solarSystemId: 30000142, name: 'Jita', security: 0.946 },
  maxJumps: 10,
  mode: 'highsec',
  expiresAt: Date.now() + 24 * 3_600_000,
  createdAt: 0,
  route: null,
  ...extra,
});
/** What the next hub routes request answers for the map's hubs. */
let mapHubRoutes: Pick<HubRoutesDto, 'routes' | 'unreachable'> = { routes: [jita, far] };
/** Gate camps, battles and evictions going on. */
let threats: ThreatDto[] = [];
const server = setupMockServer(
  http.get(routes.accounts.me.path, () => HttpResponse.json(meFixture())),
  http.get(routes.intel.threats.path, () => HttpResponse.json({ threats, live: true })),
  http.get(routes.routing.hubs.path, () =>
    HttpResponse.json({ trade: [jita, far], map: [jita, far], personal: [] }),
  ),
  http.get(routes.routing.hubRoutes.path, ({ request }) => {
    const query = new URL(request.url).searchParams;
    queries.push(query);
    const body: HubRoutesDto = {
      from: 31000001,
      mode: 'shortest',
      limit: 20,
      ...(query.get('hubs') === 'personal' ? { routes: [] } : mapHubRoutes),
    };
    return HttpResponse.json(body);
  }),
  http.get(routes.routing.preferences.path, () => HttpResponse.json(DEFAULT_ROUTE_PREFERENCES)),
  http.get(routes.routeWatches.list.path, () => HttpResponse.json(watchList)),
  http.post(routes.routeWatches.create.path, async ({ request }) => {
    const body = (await request.json()) as { maxJumps: number };
    watchRequests.push({ method: 'POST', body });
    watchList = { ...watchList, watches: [watch({ maxJumps: body.maxJumps })] };
    return HttpResponse.json(watchList.watches[0], { status: 201 });
  }),
  http.delete(routes.routeWatches.remove.path, ({ params }) => {
    watchRequests.push({ method: 'DELETE', body: params.watchId });
    watchList = { ...watchList, watches: [] };
    return new HttpResponse(null, { status: 204 });
  }),
  http.get(routes.discordNotify.routeWatches.path, () => HttpResponse.json({ posting: false })),
  http.get(routes.routing.stations.path, () => HttpResponse.json([])),
  http.put(routes.routing.updatePreferences.path, async ({ request }) =>
    HttpResponse.json({ ...DEFAULT_ROUTE_PREFERENCES, ...((await request.json()) as object) }),
  ),
);

beforeEach(() => {
  window.localStorage.clear();
  queries.length = 0;
  mapHubRoutes = { routes: [jita, far] };
  watchList = { watches: [], home: null };
  watchRequests.length = 0;
  threats = [];
});

const section = (onSelectSystem = vi.fn()) => {
  renderWithProviders(
    <TooltipProvider>
      <RoutesWidget
        mapId={MAP_ID}
        solarSystemId={31000001}
        can={mapPermissions('member')}
        myCharacters={meFixture().characters}
        onMap={new Set([31000001, 30002813])}
        onSelectSystem={onSelectSystem}
      />
      <Toaster />
    </TooltipProvider>,
  );
  return onSelectSystem;
};

const hexToRgb = (hex: string) => {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgb(${n >> 16}, ${(n >> 8) & 255}, ${n & 255})`;
};

describe('route strip', () => {
  it("draws every system as Wanderer does: the game's security palette, its class colours and shapes", () => {
    // Known space: a square in the game's own security colour.
    expect(stepLook(step(1, 'Jita', 0.946))).toEqual({ color: SECURITY_COLORS['0.9'], shape: 'square' });
    expect(stepLook(step(1, 'Null', -0.4))).toEqual({ color: SECURITY_COLORS['0.0'], shape: 'square' });
    // Turnur is low-sec 0.4 like any other: no mark of its own in the fork or the SDE.
    expect(stepLook({ solarSystemId: 30002086, whClass: 8, security: 0.387 })).toEqual({
      color: SECURITY_COLORS['0.4'],
      shape: 'square',
    });
    // Wormhole space: rounded, in the fork's class colours; Thera white.
    expect(stepLook({ whClass: 3, security: -1 })).toEqual({ color: SPACE_COLORS.c3, shape: 'round' });
    expect(stepLook({ whClass: 3, security: -1 }).color).toBe('#a8cb70');
    expect(stepLook({ solarSystemId: 31000005, whClass: 12, security: -0.99 })).toEqual({
      color: '#ffffff',
      shape: 'round',
    });
    expect(stepLook({ whClass: 13, security: -1 }).color).toBe('#988cb5');
    expect(stepLook({ whClass: 15, security: -1 }).color).toBe('#ff44f6');
    // Pochven: a triangle in the C6 red; invaded known space a triangle in its security colour.
    expect(stepLook({ whClass: 25, security: -1 })).toEqual({ color: '#e76363', shape: 'triangle' });
    expect(stepLook({ whClass: 7, security: 0.6, invasion: 'edencom' })).toEqual({
      color: SECURITY_COLORS['0.6'],
      shape: 'triangle',
    });
    // Zarzakh in the fork's near-black, named in its security colour.
    expect(stepLook({ solarSystemId: 30100000, whClass: 9, security: -1 }).color).toBe('#212121');
    expect(stepClassColor({ solarSystemId: 30100000, whClass: 9, security: -1 })).toBe(
      SECURITY_COLORS['0.0'],
    );
    expect(stepClass({ whClass: 12, security: -1 })).toBe('Thera');
    expect(stepClass({ whClass: 25, security: -1 })).toBe('Pochven');
    expect(stepClass({ whClass: 8, security: 0.04 })).toBe('0.1');
  });
});

describe('routes section', () => {
  it('rings a system with a gate camp in the strip and names it', async () => {
    const camped = jita.steps[1]!;
    threats = [
      {
        kind: 'gate-camp',
        solarSystemId: camped.solarSystemId,
        since: Date.now() - 900_000,
        lastAt: Date.now() - 300_000,
        kills: 4,
        pilots: 6,
        structures: 0,
        value: 4e8,
        gate: { id: 50001248, name: 'Perimeter' },
        groups: [],
      },
    ];
    section();
    const marked = await screen.findAllByRole('button', {
      name: new RegExp(`${camped.name}, Gate camp on the Perimeter gate$`),
    });
    expect(marked[0]!.dataset.threat).toBe('true');
    expect(document.querySelectorAll('[data-threat]')).toHaveLength(marked.length);
  });

  it('ranks the exits by jumps to Turnur by stargates, after the best way from here', async () => {
    const exit = (solarSystemId: number, name: string): MapExitDto => ({
      kind: 'connected',
      solarSystemId,
      name,
      security: 0.3,
      whClass: 8,
      classLabel: null,
      connectionId: `c-${name}`,
      chainSystemId: 31000001,
      statics: [],
      nearest: null,
      hubs: [],
    });
    const TURNUR = step(30002086, 'Turnur', 0.39, { regionName: 'Metropolis' });
    const way = (from: RouteStepDto, ...rest: RouteStepDto[]): RouteDto => ({
      from: from.solarSystemId,
      to: 30002086,
      mode: 'shortest',
      jumps: rest.length,
      steps: [{ ...from, via: 'start' }, ...rest],
      securityStatus: null,
    });
    const tama = step(30002813, 'Tama', 0.3, { regionName: 'The Citadel' });
    const hek = step(30002053, 'Hek', 0.5, { regionName: 'Metropolis' });
    const asked: string[] = [];
    server.use(
      http.get(routes.routing.exits.path, () =>
        HttpResponse.json({ mode: 'shortest', exits: [exit(30002813, 'Tama'), exit(30002053, 'Hek')] }),
      ),
      http.get(routes.routing.route.path, ({ request }) => {
        const params = new URL(request.url).searchParams;
        const from = params.get('from');
        const chain = params.get('chain');
        asked.push(`${from}>${params.get('to')}${chain ? ` chain=${chain}` : ''}`);
        if (from === '30002813')
          return HttpResponse.json(
            way(tama, step(30000001, 'Nonni', 0.4), step(30000002, 'Kedama', 0.4), TURNUR),
          );
        if (from === '30002053')
          return HttpResponse.json(way(hek, { ...TURNUR, edge: 'eve-scout', via: 'gate' }));
        return HttpResponse.json(
          way(START, { ...hek, via: 'wormhole', connectionId: 'c-Hek' }, { ...TURNUR, edge: 'eve-scout' }),
        );
      }),
    );
    section();
    const tabs = await screen.findByRole('radiogroup', { name: 'Routes to' });
    await userEvent.click(within(tabs).getByRole('radio', { name: 'Exits' }));
    const best = await screen.findByRole('list', { name: 'Best way to Turnur' });
    await waitFor(() => expect(within(best).getByRole('listitem').textContent).toBe('From J1000012'));
    const ranked = await screen.findByRole('list', { name: 'Exits by jumps to Turnur' });
    await waitFor(() =>
      expect(
        within(ranked)
          .getAllByRole('listitem')
          .map((r) => r.textContent),
      ).toEqual(['Hek1', 'Tama3']),
    );
    // The best way from here goes through the chain; each exit's way is the autopilot's.
    expect(asked).toContain('31000001>30002086');
    expect(asked).toContain('30002813>30002086 chain=false');
    expect(asked).toContain('30002053>30002086 chain=false');
    expect(window.localStorage.getItem('dbk-routes-tab')).toBe('"exits"');
  });

  it('lists the map hubs nearest first, with a strip per route and a dash without one', async () => {
    const select = section();
    const list = await screen.findByRole('list', { name: 'Routes to map hubs' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows.map((r) => r.textContent)).toEqual(['Jita3', 'AmarrNo connection']);
    expect(within(rows[1]!).getByText('No connection')).toBeTruthy();
    const marks = within(rows[0]!).getAllByRole('button', { name: /^0\.\d / });
    expect(marks.map((m) => m.getAttribute('aria-label'))).toEqual(['0.3 Tama', '0.9 Perimeter', '0.9 Jita']);
    // Off the stargates or not, a mark looks the same: no ring of our own.
    expect(marks.some((m) => m.hasAttribute('data-via'))).toBe(false);
    fireEvent.pointerEnter(marks[0]!);
    // The tooltip is the system: its security filled with the client's colour, in text that reads
    // on it, and its name, nothing else.
    // In a portal (never clipped by the list or covered by the tab bar), named at once.
    const tip = await screen.findByRole('tooltip');
    expect(rows[0]!.contains(tip)).toBe(false);
    expect(tip.textContent).toBe('0.3Tama');
    const security = tip.firstElementChild!.firstElementChild as HTMLElement;
    expect(security.style.background).toBe(hexToRgb(SECURITY_COLORS['0.3']!));
    expect(security.style.color).toBe('rgb(255, 255, 255)');
    // A click on a system on the map selects it; one off the map does nothing.
    fireEvent.click(marks[0]!);
    expect(select).toHaveBeenCalledWith(30002813);
    fireEvent.click(marks[2]!);
    expect(select).toHaveBeenCalledTimes(1);
    expect(queries[0]!.get('from')).toBe('31000001');
    expect(queries[0]!.get('hubs')).toBe('map');
  });

  it("opens a system's own menu on a right-click on its mark, not its hub's", async () => {
    section();
    const list = await screen.findByRole('list', { name: 'Routes to map hubs' });
    const row = within(list).getAllByRole('listitem')[0]!;
    fireEvent.contextMenu(within(row).getByRole('button', { name: '0.9 Perimeter' }));
    expect(await screen.findByText('Perimeter', { selector: '[role="menu"] *' })).toBeTruthy();
    expect(screen.queryByText('Jita', { selector: '[role="menu"] *' })).toBeNull();
  });

  it('has its tabs in the title bar, switches to my hubs and remembers the tab', async () => {
    section();
    await screen.findByRole('list', { name: 'Routes to map hubs' });
    const titleBar = document.querySelector('header')!;
    const tabs = within(titleBar).getByRole('radiogroup', { name: 'Routes to' });
    await waitFor(() =>
      expect(
        within(tabs)
          .getAllByRole('radio')
          .map((t) => t.textContent),
      ).toEqual(['Map 2', 'Mine', 'Nearest', 'Exits', 'Alerts']),
    );
    await userEvent.click(within(tabs).getByRole('radio', { name: 'Mine' }));
    expect(await screen.findByText(/No hubs of yours/)).toBeTruthy();
    expect(window.localStorage.getItem('dbk-routes-tab')).toBe('"personal"');
  });

  it('sends the route options with every request and sums them up', async () => {
    section();
    await screen.findByRole('list', { name: 'Routes to map hubs' });
    await userEvent.click(screen.getByRole('button', { name: 'Route options' }));
    await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'End-of-life holes' }));
    await waitFor(() => expect(queries.at(-1)!.get('skip')).toBe('eol'));
    expect(screen.getByRole('button', { name: 'Route options: no EOL', hidden: true })).toBeTruthy();
  });

  it('lists every hub even without a route, as "No connection" with the reason on hover', async () => {
    mapHubRoutes = {
      routes: [far, { ...far, solarSystemId: 30002659, name: 'Dodixie' }],
      unreachable: 'no-exit',
    };
    section();
    const list = await screen.findByRole('list', { name: 'Routes to map hubs' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringContaining('Amarr'),
      expect.stringContaining('Dodixie'),
    ]);
    const none = within(list).getAllByText('No connection');
    expect(none).toHaveLength(2);
    fireEvent.pointerEnter(none[0]!, { pointerType: 'mouse' });
    expect((await screen.findByRole('tooltip')).textContent).toBe('No route out of this chain to k-space.');
    expect(unreachableText('isolated', false)).toMatch(/no connections on the map/);
    expect(unreachableText('no-exit', true)).toBe(
      'No route out of this chain to k-space with these route options.',
    );
  });

  it("sets a route alert from a row's bell in one click, with Undo", async () => {
    section();
    const list = await screen.findByRole('list', { name: 'Routes to map hubs' });
    expect(screen.queryByRole('list', { name: 'Route alerts' })).toBeNull();
    await userEvent.click(within(list).getByRole('button', { name: 'Notify me about Jita' }));

    // One popover: Jita is 3 jumps away, so it offers 2; high-sec only, as alerts always did.
    let form = await screen.findByRole('form', { name: 'New route alert' });
    expect(form.textContent).toMatch(/Notify me when Jita is within/);
    expect((within(form).getByRole('spinbutton', { name: 'Jumps at most' }) as HTMLInputElement).value).toBe(
      '2',
    );
    expect(within(form).getByRole('checkbox', { name: 'High-sec only' }).getAttribute('aria-checked')).toBe(
      'true',
    );
    await userEvent.click(within(form).getByRole('button', { name: 'Notify me' }));
    await waitFor(() =>
      expect(watchRequests).toEqual([
        {
          method: 'POST',
          body: { solarSystemId: 30000142, maxJumps: 2, mode: 'highsec', from: 'chain', hours: null },
        },
      ]),
    );
    expect(await screen.findByText('Alert set: Jita within 2 jumps')).toBeTruthy();
    expect(screen.queryByRole('form', { name: 'New route alert' })).toBeNull();
    const chips = await screen.findByRole('list', { name: 'Route alerts' });
    expect(within(chips).getByRole('listitem').textContent).toBe('Jita ≤2 HS');

    // Undo takes it away again.
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(watchRequests.at(-1)).toEqual({ method: 'DELETE', body: 'w1' }));
    await waitFor(() => expect(screen.queryByRole('list', { name: 'Route alerts' })).toBeNull());

    // Amarr has no route: 5, and any route once High-sec only is off.
    await userEvent.click(within(list).getByRole('button', { name: 'Notify me about Amarr' }));
    form = await screen.findByRole('form', { name: 'New route alert' });
    expect((within(form).getByRole('spinbutton', { name: 'Jumps at most' }) as HTMLInputElement).value).toBe(
      '5',
    );
    await userEvent.click(within(form).getByRole('checkbox', { name: 'High-sec only' }));
    await userEvent.click(within(form).getByRole('button', { name: 'Notify me' }));
    await waitFor(() =>
      expect(watchRequests.at(-1)).toEqual({
        method: 'POST',
        body: { solarSystemId: 30002187, maxJumps: 5, mode: 'shortest', from: 'chain', hours: null },
      }),
    );
  });

  it('opens an alert of mine from its filled bell, to save a new limit or remove it', async () => {
    watchList = { home: null, watches: [watch({ maxJumps: 7 })] };
    section();
    const list = await screen.findByRole('list', { name: 'Routes to map hubs' });
    expect(within(list).queryByRole('button', { name: 'Notify me about Jita' })).toBeNull();
    await userEvent.click(within(list).getByRole('button', { name: 'Change the alert for Jita' }));
    const form = await screen.findByRole('form', { name: 'Route alert for Jita' });
    const jumps = within(form).getByRole('spinbutton', { name: 'Jumps at most' });
    expect((jumps as HTMLInputElement).value).toBe('7');
    await userEvent.clear(jumps);
    await userEvent.type(jumps, '4');
    await userEvent.click(within(form).getByRole('button', { name: 'Save' }));
    // Saved as it was set (from home, its time), only the limit new.
    await waitFor(() => expect(watchRequests).toHaveLength(1));
    expect(watchRequests[0]).toMatchObject({
      method: 'POST',
      body: { solarSystemId: 30000142, maxJumps: 4, mode: 'highsec', from: 'home', hours: 24 },
    });
    expect(await screen.findByText('Alert set: Jita within 4 jumps')).toBeTruthy();

    await userEvent.click(await within(list).findByRole('button', { name: 'Change the alert for Jita' }));
    await userEvent.click(
      within(await screen.findByRole('form', { name: 'Route alert for Jita' })).getByRole('button', {
        name: 'Remove',
      }),
    );
    await waitFor(() => expect(watchRequests.at(-1)).toEqual({ method: 'DELETE', body: 'w1' }));
    expect(await screen.findByText('Alert removed: Jita')).toBeTruthy();
  });

  it("shows only my own route alerts, never others' (which an admin is sent too)", async () => {
    watchList = {
      home: null,
      watches: [
        watch({ maxJumps: 7 }),
        watch({
          id: 'w2',
          accountId: 'acc-other',
          ownerName: 'Someone else',
          target: { solarSystemId: 30002187, name: 'Amarr', security: 1 },
        }),
      ],
    };
    section();
    const chips = await screen.findByRole('list', { name: 'Route alerts' });
    expect(within(chips).getAllByRole('listitem')).toHaveLength(1);
    expect(within(chips).queryByText(/Amarr/)).toBeNull();
    expect(screen.queryByText(/Someone else/)).toBeNull();
  });

  it('says once that alerts come to the bell when Discord is not linked, without blocking', async () => {
    server.use(
      http.get(routes.discordNotify.routeWatches.path, () =>
        HttpResponse.json({ posting: true, dm: 'unlinked' }),
      ),
    );
    section();
    const list = await screen.findByRole('list', { name: 'Routes to map hubs' });
    await userEvent.click(within(list).getByRole('button', { name: 'Notify me about Jita' }));
    const form = await screen.findByRole('form', { name: 'New route alert' });
    expect(await within(form).findByText('Alerts come to the bell.')).toBeTruthy();
    expect(within(form).getByRole('link', { name: 'Link Discord' })).toBeTruthy();
    expect(within(form).getByRole('button', { name: 'Notify me' }).hasAttribute('disabled')).toBe(false);
  });

  it('adds an alert for any system from the Alerts tab, and from a route menu', async () => {
    watchList = {
      home: { solarSystemId: 31000001, name: 'J100001' },
      watches: [
        watch({
          route: {
            jumps: 9,
            gates: 6,
            wormholeJumps: 3,
            mouth: { solarSystemId: 30002813, name: 'Tama', security: 0.3 },
          },
        }),
      ],
    };
    section();
    const chips = await screen.findByRole('list', { name: 'Route alerts' });
    const chip = within(chips).getByRole('listitem');
    expect(chip.textContent).toBe('Jita ≤10 HS, 9j via Tama');
    fireEvent.pointerEnter(chip, { pointerType: 'mouse' });
    expect((await screen.findByRole('tooltip')).textContent).toMatch(
      /3 wormhole jumps to Tama, then 6 gates/,
    );
    fireEvent.pointerLeave(chip, { pointerType: 'mouse' });

    // A route's menu opens the same popover, for that system.
    const list = await screen.findByRole('list', { name: 'Routes to map hubs' });
    await userEvent.click(within(list).getAllByRole('button', { name: 'Route actions' })[1]!);
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Alert me when a route opens to here' }),
    );
    expect(screen.getByRole('radio', { name: /^Alerts/ }).getAttribute('aria-checked')).toBe('true');
    let form = await screen.findByRole('form', { name: 'New route alert' });
    expect(form.textContent).toMatch(/Notify me when Amarr is within/);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('form', { name: 'New route alert' })).toBeNull());

    // Add alert: the same popover with a system picker first.
    await userEvent.click(screen.getByRole('button', { name: 'Add alert' }));
    form = await screen.findByRole('form', { name: 'New route alert' });
    expect(within(form).getByRole('combobox', { name: 'System' })).toBeTruthy();
    expect(within(form).getByRole('button', { name: 'Notify me' }).hasAttribute('disabled')).toBe(true);
  });

  it('adds a hub from the title bar', async () => {
    section();
    await screen.findByRole('list', { name: 'Routes to map hubs' });
    expect(screen.queryByRole('combobox', { name: 'Add a map hub' })).toBeNull();
    await userEvent.click(
      within(document.querySelector('header')!).getByRole('button', { name: 'Add a map hub' }),
    );
    expect(await screen.findByRole('combobox', { name: 'Add a map hub' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('combobox', { name: 'Add a map hub' })).toBeNull();
  });
});
