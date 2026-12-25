// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import {
  DEFAULT_ROUTE_PREFERENCES,
  routes,
  type BridgeDto,
  type CharacterDto,
  type JumpFuelPricesDto,
  type KnownStructuresDto,
  type JumpPilotDto,
  type JumpPlanDto,
  type JumpPlannerRouteDto,
  type JumpPlannerSavedDto,
  type JumpPlanRequest,
  type MapIntelDto,
  type MyTrackingDto,
  type RouteDto,
  type RouteStepDto,
  type StandingsDto,
  type StructureDto,
  type StructureSystemsDto,
  type SystemIntelDto,
  type ThreatsDto,
  type RouteHoleDto,
  type WaypointRequest,
} from '@darkbeacon/shared';
import { ARK, META, UNIVERSE } from '../jump/fixtures.test-support';
import { SETTINGS_KEY } from '../jump/settings';
import { meFixture } from '../test/fixtures';
import { catchGrant } from '../test/grant';
import { installFlowMocks, renderWithProviders, setupMockServer } from '../test/setup';
import { Toaster, TooltipProvider } from '../ui';
import { JumpPage } from './JumpPage';
import type { PlannerMap } from './JumpPlannerClient';

installFlowMocks({ width: 1200, height: 800 });
// jsdom has no canvas: the map draws nothing, the controls still work.
HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext'];
// Radix measures, scrolls and captures the pointer in selects, which jsdom cannot.
Element.prototype.scrollIntoView ??= () => {};
Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.releasePointerCapture ??= () => {};

const requests: JumpPlanRequest[] = [];
/** The route the server keeps for me (`/api/accounts/me/jump-route`), and whether it answers. */
const kept: { saved: JumpPlannerSavedDto; slow: boolean; calls: string[] } = {
  saved: { route: null, updatedAt: null },
  slow: false,
  calls: [],
};
const ref = (i: number) => ({
  id: UNIVERSE.systems.id[i]!,
  name: UNIVERSE.systems.name[i]!,
  security: UNIVERSE.systems.security[i]!,
  region: 'Domain',
  station: false,
  dock: null,
});
const plan: JumpPlanDto = {
  ship: ARK,
  rangeLy: 10,
  route: {
    legs: [
      {
        kind: 'jump',
        stop: false,
        from: ref(1),
        to: ref(2),
        ly: 9.95,
        fuel: 31_524,
        bridgeFuel: null,
        waitMinutes: 0,
        activationMinutes: 2,
        fatigueMinutes: 19.9,
      },
      {
        kind: 'jump',
        stop: false,
        from: ref(2),
        to: ref(3),
        ly: 8.17,
        fuel: 25_884,
        bridgeFuel: null,
        waitMinutes: 2,
        activationMinutes: 2,
        fatigueMinutes: 32.2,
      },
    ],
    jumps: 2,
    gates: 0,
    ansiblex: 0,
    ly: 18.12,
    fuel: 57_408,
    bridgeFuel: null,
    waitMinutes: 2,
    fatigueMinutes: 32.2,
    activationMinutes: 2,
    notes: [],
    best: [],
  },
  alternatives: [],
  problem: null,
  ignoredAnsiblex: [],
};

const AYLA = 3_900_000_001;
/** Ayla Vex linked before the planner asked for skills and fatigue. */
const withoutExtra: JumpPilotDto = {
  characterId: AYLA,
  skills: null,
  fatigueMinutes: null,
  fatigueExpiresAt: null,
  missingScopes: ['esi-skills.read_skills.v1', 'esi-characters.read_fatigue.v1'],
  problem: null,
  checkedAt: 0,
};

const server = setupMockServer(
  http.get(routes.jumps.savedRoute.path, async () => {
    kept.calls.push('GET');
    if (kept.slow) await delay('infinite');
    return HttpResponse.json(kept.saved);
  }),
  http.put(routes.jumps.saveRoute.path, async ({ request }) => {
    kept.calls.push('PUT');
    kept.saved = { route: (await request.json()) as JumpPlannerRouteDto, updatedAt: Date.now() };
    return HttpResponse.json(kept.saved);
  }),
  http.delete(routes.jumps.clearRoute.path, () => {
    kept.calls.push('DELETE');
    kept.saved = { route: null, updatedAt: null };
    return new HttpResponse(null, { status: 204 });
  }),
  http.get(routes.jumps.universe.path, () => HttpResponse.json(UNIVERSE)),
  http.get(routes.jumps.pilot.path, () => HttpResponse.json(withoutExtra)),
  http.post(routes.jumps.plan.path, async ({ request }) => {
    requests.push((await request.json()) as JumpPlanRequest);
    return HttpResponse.json(plan);
  }),
  http.get(routes.accounts.me.path, () => HttpResponse.json(meFixture())),
  // No maps (so no Ansiblex), no standings and nobody holding the route's systems by default.
  http.get(routes.maps.list.path, () => HttpResponse.json([])),
  // NPC stations and structures of the route's systems: Ami has one public Astrahus.
  http.get(routes.routing.structures.path, () =>
    HttpResponse.json({
      structures: [
        {
          id: 1_035_000_000_001,
          name: 'Ami - Haulers Rest',
          solarSystemId: 30005035,
          typeId: 35832,
          typeName: 'Astrahus',
          owner: { id: 98_000_001, name: 'Freight Co', ticker: 'FRGT' },
          source: 'public',
        },
      ],
      access: null,
    } satisfies KnownStructuresDto),
  ),
  http.get(routes.intel.standings.path, () =>
    HttpResponse.json({ standings: [], missingScopes: false, overrides: [] } satisfies StandingsDto),
  ),
  http.get(routes.intel.systems.path, () =>
    HttpResponse.json({ systems: [], live: false } satisfies MapIntelDto),
  ),
  http.get(routes.intel.threats.path, () =>
    HttpResponse.json({ threats: [], live: true } satisfies ThreatsDto),
  ),
  // EVE-Scout lists no hole unless a test says otherwise.
  http.get(routes.routing.eveScout.path, () => HttpResponse.json({ connections: [], fetchedAt: null })),
  // No price unless a test says otherwise: the summary shows the isotopes alone.
  http.get(routes.jumps.fuelPrices.path, () => new HttpResponse(null, { status: 503 })),
  // Ayla Vex (online) sits in Ignoitton.
  http.get(routes.characters.myTracking.path, () =>
    HttpResponse.json({
      characters: [
        {
          characterId: 3_900_000_001,
          solarSystemId: 30002647,
          shipTypeId: null,
          shipName: null,
          online: true,
          docked: false,
          updatedAt: 0,
          trackedOn: [],
        },
      ],
      maps: [],
    } satisfies MyTrackingDto),
  ),
);

/** The demo chain: Ahbazon is an exit, Ami a known-space system on it (and a wormhole). */
const CHAIN: PlannerMap = {
  id: 'm-home',
  map: 'Home chain',
  exits: [30005196],
  systems: [31002531, 30005196, 30005035],
};

function renderPage(chain: PlannerMap | null = null) {
  return renderWithProviders(
    <TooltipProvider>
      <JumpPage meta={META} chain={chain} />
      <Toaster />
    </TooltipProvider>,
  );
}

const optionNames = () => screen.getAllByRole('option').map((o) => o.textContent);

describe('JumpPage', () => {
  beforeEach(async () => {
    // A page closed at the end of a test sends what waited to be saved: let it land first.
    await new Promise((resolve) => setTimeout(resolve, 30));
    requests.length = 0;
    kept.saved = { route: null, updatedAt: null };
    kept.slow = false;
    kept.calls.length = 0;
    window.localStorage.clear();
    window.history.replaceState(null, '', '/jump');
  });

  it('renders the star map and the controls, and plans once start and destination are set', async () => {
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findByRole('img', { name: /Star map of known space/ })).toBeTruthy();
    const panel = screen.getByRole('complementary', { name: 'Planner' });
    expect(within(panel).getByRole('button', { name: 'Skills' })).toBeTruthy();
    expect(within(panel).queryByRole('region', { name: 'Route' })).toBeNull();

    await user.type(within(panel).getAllByRole('combobox')[2]!, 'Ignoi');
    await user.click(await screen.findByRole('option', { name: /Ignoitton/ }));
    await user.type(within(panel).getAllByRole('combobox')[2]!, 'Ami');
    await user.click(await screen.findByRole('option', { name: /Ami/ }));

    const route = await screen.findByRole('region', { name: 'Route' });
    // Without a fuel price the totals over the map count the isotopes.
    expect(
      within(screen.getByRole('region', { name: 'Route totals' })).getByText(/57,408 helium/),
    ).toBeTruthy();
    // Every leg shows in the trip's own list: the system between, then the destination's card.
    expect(route).toBeTruthy();
    expect(panel.querySelectorAll('[data-leg]')).toHaveLength(2);
    // Each system is one line, its numbers folded until it is clicked.
    expect(panel.querySelector('[data-leg="1"] dl')).toBeNull();
    const amiLine = await waitFor(() => {
      const line = panel.querySelector<HTMLElement>('[data-leg="1"] button[aria-expanded]');
      expect(line).toBeTruthy();
      return line!;
    });
    await user.click(amiLine);
    expect(amiLine.getAttribute('aria-expanded')).toBe('true');
    // Where one can dock: Ami's card counts its public Astrahus and names it on hover.
    const ami = await within(panel).findByTitle('Haulers Rest', undefined, { timeout: 3000 });
    expect(ami.textContent).toBe('Docks1');
    expect(requests[0]).toMatchObject({
      shipTypeId: ARK.typeId,
      origin: 30002647,
      destination: 30005035,
      skills: { jdc: 5, jfc: 4, jf: 4 },
      gates: 'never',
    });
    await waitFor(() => expect(window.location.search).toBe('?from=Ignoitton&to=Ami&ship=Ark'));
  });

  it('suggests where my characters are and the chain as search results, on focus', async () => {
    const user = userEvent.setup();
    renderPage(CHAIN);
    const panel = await screen.findByRole('complementary', { name: 'Planner' });
    const [start, destination] = within(panel).getAllByRole('combobox').slice(2);

    await user.click(start!);
    await waitFor(() => expect(optionNames()[0]).toMatch(/Ignoitton.*Ayla Vex/));
    expect(optionNames()).toEqual([
      expect.stringMatching(/Ignoitton.*Ayla Vex/),
      expect.stringMatching(/Ahbazon.*Chain exit/),
      expect.stringMatching(/Ami.*On the map/),
    ]);
    await user.click(screen.getByRole('option', { name: /Ignoitton/ }));

    // The destination offers the map first (the start left out), and typing keeps it first.
    await user.click(destination!);
    await waitFor(() =>
      expect(optionNames()).toEqual([
        expect.stringMatching(/Ahbazon.*Chain exit/),
        expect.stringMatching(/Ami.*On the map/),
      ]),
    );
    await user.type(destination!, 'a');
    // The suggestions stay listed until the answer for "a" replaces them.
    await waitFor(() =>
      expect(optionNames()).toEqual([
        expect.stringMatching(/Ahbazon.*Chain exit/),
        expect.stringMatching(/Ami.*On the map/),
        expect.stringMatching(/Jita/),
      ]),
    );
  });

  it('marks systems held by someone neither mine nor blue', async () => {
    const held = (solarSystemId: number, id: number, ticker: string): SystemIntelDto => ({
      solarSystemId,
      sovereignty: { kind: 'alliance', holder: { id, name: ticker, ticker }, corporation: null },
      regionHolder: null,
      kills1h: 0,
      npcKills1h: null,
      jumps1h: null,
      lastKillAt: null,
    });
    server.use(
      // Ahbazon (between) is held by a red alliance, Ami (the destination) by a blue one.
      http.get(routes.intel.systems.path, () =>
        HttpResponse.json({
          systems: [held(30005196, 99_000_001, 'RED'), held(30005035, 99_000_002, 'BLUE')],
          live: false,
        } satisfies MapIntelDto),
      ),
      http.get(routes.intel.standings.path, () =>
        HttpResponse.json({
          standings: [
            { id: 99_000_001, standing: -10 },
            { id: 99_000_002, standing: 10 },
          ],
          missingScopes: false,
          overrides: [],
        } satisfies StandingsDto),
      ),
    );
    window.history.replaceState(null, '', '/jump?from=Ignoitton&to=Ami&ship=Ark');
    renderPage();
    const panel = await screen.findByRole('complementary', { name: 'Planner' });
    // Who holds Ahbazon is among its numbers, folded under its line until it is clicked.
    const line = await waitFor(() => {
      const button = panel.querySelector<HTMLElement>('[data-leg="0"] button[aria-expanded]');
      expect(button).toBeTruthy();
      return button!;
    });
    await userEvent.setup().click(line);
    const red = await within(panel).findByText('RED');
    expect(red.getAttribute('data-tone')).toBe('terrible');
    expect(within(panel).queryByText('BLUE')).toBeNull();
  });

  it('takes stargates only into high-sec, where no cyno can be lit', async () => {
    // Old saves that asked for gates do not matter any more.
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify({ gates: 'shortcut' }));
    window.history.replaceState(null, '', '/jump?from=Ignoitton&to=Ami&ship=Ark');
    const { unmount } = renderPage();
    await screen.findByRole('region', { name: 'Route' });
    expect(requests.at(-1)).toMatchObject({ gates: 'never' });
    unmount();

    window.history.replaceState(null, '', '/jump?from=Ignoitton&to=Jita&ship=Ark');
    renderPage();
    await waitFor(() => expect(requests.at(-1)).toMatchObject({ destination: 30000142, gates: 'finish' }));
  });

  it('takes no Ansiblex bridges unless the pilot turns them on', async () => {
    const end = (solarSystemId: number, name: string) => ({
      solarSystemId,
      name,
      security: -0.2,
      regionName: 'Delve',
    });
    const bridge: BridgeDto = {
      id: 'b1',
      a: end(30004759, '1DQ1-A'),
      b: end(30004760, 'T5ZI-S'),
      dangerous: false,
      source: 'esi',
      structureName: null,
      structureId: null,
      ownerCorporationId: null,
      ownerAllianceId: null,
      createdAt: 0,
    };
    server.use(
      http.get(routes.maps.list.path, () =>
        HttpResponse.json([{ id: 'm-home', slug: 'home', name: 'Home chain', role: 'admin' }]),
      ),
      http.get(routes.bridges.list.path, () => HttpResponse.json([bridge])),
    );
    const user = userEvent.setup();
    window.history.replaceState(null, '', '/jump?from=Ignoitton&to=Ami&ship=Ark');
    renderPage();
    await screen.findByRole('region', { name: 'Route' });
    expect(requests.at(-1)).toMatchObject({ ansiblex: [] });

    await user.click(screen.getByRole('button', { name: 'Route options' }));
    const use = screen.getByRole('switch', { name: 'Use Ansiblex bridges' });
    expect(use.getAttribute('aria-checked')).toBe('false');
    await user.click(use);
    await waitFor(() =>
      expect(requests.at(-1)).toMatchObject({ ansiblex: [{ from: 30004759, to: 30004760 }] }),
    );
  });

  describe('where to land', () => {
    const AHBAZON = 30005196;
    const AMI = 30005035;
    /** The plan as the server answers it: each leg docked or not, as the request asks. */
    const answerDocks = async ({ request }: { request: Request }) => {
      const body = (await request.json()) as JumpPlanRequest;
      requests.push(body);
      const asked = body.preferStations !== false || (body.docks ?? []).length > 0;
      const dockOf = (to: { id: number; station: boolean }) =>
        asked ? (body.docks ?? []).includes(to.id) || (body.preferStations !== false && to.station) : null;
      return HttpResponse.json({
        ...plan,
        route: {
          ...plan.route!,
          legs: plan.route!.legs.map((leg) => ({ ...leg, to: { ...leg.to, dock: dockOf(leg.to) } })),
        },
      } satisfies JumpPlanDto);
    };
    const leg = (n: number) => document.querySelector<HTMLElement>(`[data-leg="${n}"]`)!;
    const typesAsked: string[] = [];

    beforeEach(() => {
      typesAsked.length = 0;
      server.use(
        http.post(routes.jumps.plan.path, answerDocks),
        // A public Keepstar in Ahbazon; the map's own notes have a Fortizar typed by hand in Ami.
        http.get(routes.routing.structureSystems.path, ({ request }) => {
          typesAsked.push(new URL(request.url).searchParams.get('types') ?? '');
          return HttpResponse.json({
            systems: [{ solarSystemId: AHBAZON, typeIds: [35834] }],
            access: null,
          } satisfies StructureSystemsDto);
        }),
        http.get(routes.structures.listMap.path, () =>
          HttpResponse.json([
            {
              id: 's1',
              mapId: 'm-home',
              solarSystemId: AMI,
              typeId: null,
              typeName: 'Fortizar',
              name: 'Staging',
              owner: null,
              status: 'powered',
              endsAt: null,
              notes: '',
              createdBy: null,
              updatedBy: null,
              createdAt: 0,
              updatedAt: 0,
            },
          ] satisfies StructureDto[]),
        ),
      );
    });

    it('filters the systems: jumps land only where a structure of a kind picked stands', async () => {
      const user = userEvent.setup();
      window.history.replaceState(null, '', '/jump?from=Ignoitton&to=Ami&ship=Ark');
      renderPage(CHAIN);
      await screen.findByRole('region', { name: 'Route' });
      // No filter: NPC stations preferred where they cost no jump, landing anywhere.
      expect(requests.at(-1)).toMatchObject({ preferStations: true, docks: [], landOnly: null });
      expect(typesAsked).toEqual([]);
      // The filter is a list opened beside the map's search, not in the planner's panel.
      expect(screen.queryByRole('group', { name: 'Land at' })).toBeNull();
      await user.click(screen.getByRole('button', { name: 'Filter systems' }));
      const filter = await screen.findByRole('menu');
      const kind = (name: string) => within(filter).getByRole('menuitemcheckbox', { name });
      expect(within(kind('Keepstar')).getByText('Keepstar').getAttribute('title')).toMatch(
        /supercarriers and titans/,
      );
      await user.click(kind('Keepstar'));
      await waitFor(() =>
        expect(requests.at(-1)).toMatchObject({ preferStations: false, landOnly: [AHBAZON] }),
      );
      expect(typesAsked).toContain('35834,40340');
      // Ahbazon's Keepstar is where the first jump lands, and its line says so, never that it has
      // none (the plan is asked without docks: its `dock` is null).
      await waitFor(() => expect(leg(0).textContent).toContain('lands at Keepstar'));
      expect(leg(0).textContent).not.toMatch(/no Keepstar/);
      expect(within(filter).getByText(/jumps land only there/)).toBeTruthy();

      // Fortizars too: the map's own Fortizar in Ami counts, by the type name it was given.
      await user.click(kind('Fortizar'));
      await waitFor(() => expect(requests.at(-1)).toMatchObject({ landOnly: [AMI, AHBAZON] }));
      expect(JSON.parse(window.localStorage.getItem(SETTINGS_KEY)!)).toMatchObject({
        version: 6,
        filter: ['keepstar', 'fortizar'],
      });
      // Cleared: back to the first plan (already answered), and nothing filtered any more.
      await user.click(within(filter).getByRole('menuitem', { name: 'Clear filter' }));
      await waitFor(() =>
        expect(JSON.parse(window.localStorage.getItem(SETTINGS_KEY)!)).toMatchObject({ filter: [] }),
      );
      expect(within(filter).queryByText(/jumps land only there/)).toBeNull();
    });

    it('shows the jump range from a route system clicked in the panel, until clicked again', async () => {
      const user = userEvent.setup();
      window.history.replaceState(null, '', '/jump?from=Ignoitton&to=Ami&ship=Ark');
      renderPage();
      await screen.findByRole('region', { name: 'Route' });
      const show = () => within(leg(0)).getByRole('button', { name: /range from here/ });
      // Folded: the system's line opens its numbers.
      await waitFor(() => expect(leg(0).querySelector('button[aria-expanded="false"]')).toBeTruthy());
      await user.click(leg(0).querySelector<HTMLElement>('button[aria-expanded]')!);
      await waitFor(() => expect(show()).toBeTruthy());
      expect(leg(0).hasAttribute('data-range')).toBe(false);
      await user.click(show());
      expect(leg(0).hasAttribute('data-range')).toBe(true);
      expect(leg(0).textContent).toContain('jump range shown');
      await user.click(show());
      expect(leg(0).hasAttribute('data-range')).toBe(false);
    });

    it('says when no structure is known for want of Citadels access', async () => {
      server.use(
        http.get(routes.routing.structureSystems.path, () =>
          HttpResponse.json({ systems: [], access: 'scope' } satisfies StructureSystemsDto),
        ),
      );
      window.localStorage.setItem(SETTINGS_KEY, JSON.stringify({ version: 6, filter: ['keepstar'] }));
      window.history.replaceState(null, '', '/jump?from=Ignoitton&to=Ami&ship=Ark');
      const user = userEvent.setup();
      renderPage();
      // Once the route is there (the filter's systems are known), the filter's menu is opened.
      await screen.findByRole('region', { name: 'Route' });
      await user.click(screen.getByRole('button', { name: 'Filter: Keepstar' }));
      const filter = await screen.findByRole('menu');
      // EVE's sign-in for the main at once, asking for every access.
      const grant = catchGrant();
      await user.click(
        await within(filter).findByRole('menuitem', { name: /Grant access to your alliance/ }),
      );
      expect(grant.signIn()).toMatchObject({
        path: '/api/auth/eve/login',
        extras: 'assets,wallet,structures,jumps,fatigue,notifications',
      });
      expect(grant.chain()).toMatchObject({ left: [], of: 1 });
      // Nothing passes: the route cannot land anywhere between its points.
      await waitFor(() => expect(requests.at(-1)).toMatchObject({ landOnly: [] }));
    });
  });

  it('finds a system from the search above the map and opens its panel at the right', async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, '', '/jump?ship=Ark');
    renderPage();
    const search = await screen.findByRole('combobox', { name: 'Find a system on the map' });
    await user.type(search, 'Ahba');
    await user.click(await screen.findByRole('option', { name: /Ahbazon/ }));
    const panel = await screen.findByRole('dialog', { name: 'Ahbazon' });
    expect(within(panel).getByRole('button', { name: 'Start here' })).toBeTruthy();
  });

  it('adds a stop before the destination, and may end where it started', async () => {
    window.history.replaceState(null, '', '/jump?from=Ignoitton&to=Ami&ship=Ark');
    const user = userEvent.setup();
    renderPage();
    const panel = await screen.findByRole('complementary', { name: 'Planner' });
    await screen.findByRole('region', { name: 'Route' });
    const asked = requests.length;
    // An empty stop waits above Ami, which stays the destination: the route stays as it was.
    await user.click(within(panel).getByRole('button', { name: 'Add stop' }));
    const stop = panel.querySelector<HTMLInputElement>('[data-picker="stop"] input')!;
    expect(stop.value).toBe('');
    await waitFor(() => expect(document.activeElement).toBe(stop));
    expect(panel.querySelector('[data-picker="destination"]')!.textContent).toMatch(/Ami/);
    expect(screen.getByRole('region', { name: 'Route' })).toBeTruthy();
    expect(requests.length).toBe(asked);
    // Back to the start: the stop picked, then moved below Ami, ends the trip.
    await user.type(stop, 'Ignoi');
    await user.click(await screen.findByRole('option', { name: /Ignoitton/ }));
    within(panel)
      .getByRole('button', { name: /Move stop 1/ })
      .focus();
    await user.keyboard('{ArrowDown}');
    await waitFor(() =>
      expect(requests.at(-1)).toMatchObject({ origin: 30002647, via: [30005035], destination: 30002647 }),
    );
    expect(panel.querySelector('[data-picker="destination"]')!.textContent).toMatch(/Ignoitton/);
  });

  it('removing the destination makes the last stop the destination; with only the start, no route', async () => {
    window.history.replaceState(null, '', '/jump?from=Ignoitton&to=Ami&via=Jita&ship=Ark');
    const user = userEvent.setup();
    renderPage();
    const panel = await screen.findByRole('complementary', { name: 'Planner' });
    await screen.findByRole('region', { name: 'Route' });
    await user.click(within(panel).getByRole('button', { name: 'Remove destination' }));
    await waitFor(() =>
      expect(requests.at(-1)).toMatchObject({ origin: 30002647, via: [], destination: 30000142 }),
    );
    expect(panel.querySelector('[data-picker="stop"]')).toBeNull();
    expect(panel.querySelector('[data-picker="destination"]')!.textContent).toMatch(/Jita/);
    await waitFor(() => expect(window.location.search).toBe('?from=Ignoitton&to=Jita&ship=Ark'));
    // No stop left: the destination's button empties it; with only the start, no route.
    const destination = panel.querySelector<HTMLElement>('[data-picker="destination"]')!;
    await user.click(within(destination).getByRole('button', { name: 'Choose another' }));
    expect(screen.queryByRole('region', { name: 'Route' })).toBeNull();
    expect(panel.querySelector('[data-picker="origin"]')!.textContent).toMatch(/Ignoitton/);
  });

  it('reverses the route by moving the start below the destination; no swap button', async () => {
    window.history.replaceState(null, '', '/jump?from=Ignoitton&to=Ami&ship=Ark');
    const user = userEvent.setup();
    renderPage();
    const panel = await screen.findByRole('complementary', { name: 'Planner' });
    await screen.findByRole('region', { name: 'Route' });
    expect(within(panel).queryByRole('button', { name: /Swap/ })).toBeNull();
    // "Add stop" sits under the trip (its stop goes before the destination).
    const rows = [...panel.querySelectorAll('[data-picker], button')];
    const add = within(panel).getByRole('button', { name: 'Add stop' });
    expect(rows.indexOf(panel.querySelector('[data-picker="destination"]')!)).toBeLessThan(rows.indexOf(add));
    within(panel)
      .getByRole('button', { name: /Move start/ })
      .focus();
    await user.keyboard('{ArrowDown}');
    const start = panel.querySelector('[data-picker="origin"]')!;
    const destination = panel.querySelector('[data-picker="destination"]')!;
    expect(start.textContent).toMatch(/Ami/);
    expect(destination.textContent).toMatch(/Ignoitton/);
    await waitFor(() => expect(window.location.search).toBe('?from=Ami&to=Ignoitton&ship=Ark'));
    await waitFor(() => expect(requests.at(-1)).toMatchObject({ origin: 30005035, destination: 30002647 }));
  });

  it('fills skills and fatigue from ESI for my main; a manual edit wins until refresh', async () => {
    let asked = 0;
    server.use(
      http.get(routes.jumps.pilot.path, ({ params }) => {
        asked++;
        return HttpResponse.json({
          characterId: Number(params.characterId),
          skills: { jdc: 4, jfc: 5, jf: 2 },
          fatigueMinutes: 42,
          fatigueExpiresAt: Date.now() + 42 * 60_000,
          missingScopes: [],
          problem: null,
          checkedAt: Date.now(),
        } satisfies JumpPilotDto);
      }),
    );
    window.history.replaceState(null, '', '/jump?from=Ignoitton&to=Ami&ship=Ark');
    const user = userEvent.setup();
    renderPage();
    const panel = await screen.findByRole('complementary', { name: 'Planner' });
    // Folded away under its name; open, the range and where the levels come from.
    const skills = await within(panel).findByRole('button', { name: 'Skills' });
    await user.click(skills);
    expect(await within(panel).findByText('9 ly range, from ESI (Ayla Vex)')).toBeTruthy();
    await waitFor(() =>
      expect(requests.at(-1)).toMatchObject({
        skills: { jdc: 4, jfc: 5, jf: 2 },
        fatigueNowMinutes: 42,
      }),
    );

    await user.click(within(panel).getByRole('button', { name: /Route options/ }));
    expect(within(panel).getByText('From ESI (Ayla Vex)')).toBeTruthy();
    const fatigue = within(panel).getByLabelText('Fatigue now (min)');
    await user.clear(fatigue);
    await user.type(fatigue, '10');
    expect(within(panel).queryByText('From ESI (Ayla Vex)')).toBeNull();
    await waitFor(() => expect(requests.at(-1)).toMatchObject({ fatigueNowMinutes: 10 }));
    // The skills still come from ESI: only the fatigue was edited.
    expect(requests.at(-1)).toMatchObject({ skills: { jdc: 4, jfc: 5, jf: 2 } });

    await user.click(within(panel).getByRole('button', { name: 'Read skills and fatigue from ESI again' }));
    await waitFor(() => expect(asked).toBe(2));
    expect(await within(panel).findByText('From ESI (Ayla Vex)')).toBeTruthy();
    // The route for 42 minutes was planned before, so it comes from the cache.
    expect((within(panel).getByLabelText('Fatigue now (min)') as HTMLInputElement).value).toBe('42');
  });

  it('offers granting skills to the pilot when the grant lacks them', async () => {
    const user = userEvent.setup();
    renderPage();
    const panel = await screen.findByRole('complementary', { name: 'Planner' });
    // The folded card warns that the levels are only assumed.
    const skills = await within(panel).findByRole('button', { name: 'Skills' });
    expect(skills.hasAttribute('data-warn')).toBe(true);
    await user.click(skills);
    expect(await within(panel).findByText(/Ayla Vex's skills can fill these from EVE/)).toBeTruthy();
    // EVE's sign-in for the pilot at once, asking for every access, back on the planner.
    const grant = catchGrant();
    await user.click(within(panel).getByRole('button', { name: 'Grant access' }));
    expect(grant.signIn()).toMatchObject({
      path: '/api/auth/eve/login',
      extras: 'assets,wallet,structures,jumps,fatigue,notifications',
    });
    expect(grant.signIn()!.returnTo).toMatch(/^\/jump/);
    // Nothing from ESI: the remembered levels stay, and the card says they are assumed.
    expect(within(panel).getByText('10 ly range, assumed, not read from EVE')).toBeTruthy();
  });

  it('reads the skills when only jump fatigue is missing, and offers fatigue as a quiet extra', async () => {
    server.use(
      http.get(routes.jumps.pilot.path, ({ params }) =>
        HttpResponse.json({
          characterId: Number(params.characterId),
          skills: { jdc: 4, jfc: 5, jf: 2 },
          fatigueMinutes: null,
          fatigueExpiresAt: null,
          missingScopes: ['esi-characters.read_fatigue.v1'],
          problem: null,
          checkedAt: Date.now(),
        } satisfies JumpPilotDto),
      ),
    );
    window.history.replaceState(null, '', '/jump?from=Ignoitton&to=Ami&ship=Ark');
    const user = userEvent.setup();
    renderPage();
    const panel = await screen.findByRole('complementary', { name: 'Planner' });
    // No warning: the levels come from EVE.
    const skills = await within(panel).findByRole('button', { name: 'Skills' });
    await waitFor(() => expect(skills.hasAttribute('data-warn')).toBe(false));
    await user.click(skills);
    expect(within(panel).getByText(/from ESI \(Ayla Vex\)/)).toBeTruthy();
    expect(within(panel).getByText(/jump fatigue can come from EVE too/)).toBeTruthy();
    // One prompt: fatigue, not skills.
    const [fatigue, ...others] = within(panel).getAllByRole('button', { name: 'Grant access' });
    expect(others).toEqual([]);
    const grant = catchGrant();
    await user.click(fatigue!);
    expect(grant.signIn()).toMatchObject({ extras: 'assets,wallet,structures,jumps,fatigue,notifications' });
  });

  it('keeps levels picked by hand without warning that they are assumed', async () => {
    window.localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ skills: { jdc: 4, jfc: 3, jf: 2 }, skillsByHand: true }),
    );
    renderPage();
    const panel = await screen.findByRole('complementary', { name: 'Planner' });
    const skills = await within(panel).findByRole('button', { name: 'Skills' });
    expect(skills.hasAttribute('data-warn')).toBe(false);
    await userEvent.setup().click(skills);
    expect(within(panel).getByText(/set by hand/)).toBeTruthy();
  });

  it('plans with a level set by hand over the one ESI reads, until ESI is asked again', async () => {
    server.use(
      http.get(routes.jumps.pilot.path, ({ params }) =>
        HttpResponse.json({
          characterId: Number(params.characterId),
          skills: { jdc: 4, jfc: 3, jf: 3 },
          fatigueMinutes: null,
          fatigueExpiresAt: null,
          missingScopes: [],
          problem: null,
          checkedAt: Date.now(),
        } satisfies JumpPilotDto),
      ),
    );
    // Calibration V set by hand while it still trains: ESI answers IV, the planner keeps V.
    window.localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ skills: { jdc: 5, jfc: 3, jf: 3 }, skillsByHand: true }),
    );
    window.history.replaceState(null, '', '/jump?from=Ignoitton&to=Ami&ship=Ark');
    const user = userEvent.setup();
    renderPage();
    const panel = await screen.findByRole('complementary', { name: 'Planner' });
    const skills = await within(panel).findByRole('button', { name: 'Skills' });
    await waitFor(() => expect(requests.at(-1)).toMatchObject({ skills: { jdc: 5, jfc: 3, jf: 3 } }));

    await user.click(skills);
    await user.click(within(panel).getByRole('button', { name: 'Read skills and fatigue from ESI again' }));
    expect(await within(panel).findByText(/from ESI \(Ayla Vex\)/)).toBeTruthy();
    await waitFor(() => expect(requests.at(-1)).toMatchObject({ skills: { jdc: 4, jfc: 3, jf: 3 } }));
  });

  it('plans through stops from the address and prices the fuel', async () => {
    server.use(
      http.get(routes.jumps.fuelPrices.path, () =>
        HttpResponse.json({
          hub: 'jita',
          station: 'Jita IV - Moon 4 - Caldari Navy Assembly Plant',
          prices: { helium: 700, hydrogen: 616, nitrogen: 650, oxygen: 690 },
          fetchedAt: Date.now(),
        } satisfies JumpFuelPricesDto),
      ),
    );
    window.history.replaceState(null, '', '/jump?from=Ignoitton&to=Ami&via=Jita&ship=Ark');
    const user = userEvent.setup();
    renderPage();
    const panel = await screen.findByRole('complementary', { name: 'Planner' });
    await screen.findByRole('region', { name: 'Route' });
    expect(requests.at(-1)).toMatchObject({ via: [30000142] });
    expect(within(panel).getByText('Stop 1')).toBeTruthy();
    // 57,408 helium at 700 ISK.
    // The totals are in the bubble over the map, not in the panel.
    const totals = await screen.findByRole('region', { name: 'Route totals' });
    expect(await within(totals).findByText(/40.2M ISK/)).toBeTruthy();
    expect(within(panel).queryByRole('region', { name: 'Route summary' })).toBeNull();

    // A jump freighter gets a freight quote: the fuel with 20 % markup and 1 % of the collateral.
    // Its own card at the map's right, folded until opened.
    const freight = screen.getByRole('button', { name: /Freight quote/ });
    expect(freight.getAttribute('aria-expanded')).toBe('false');
    await user.click(freight);
    await user.type(screen.getByLabelText('Collateral'), '1b');
    expect(await screen.findByText('58.2M ISK')).toBeTruthy();
    expect(JSON.parse(window.localStorage.getItem(SETTINGS_KEY)!).freight).toMatchObject({ collateral: 1e9 });

    await user.click(within(panel).getByRole('button', { name: 'Remove stop 1' }));
    await waitFor(() => expect(requests.at(-1)).toMatchObject({ via: [] }));
    expect(window.location.search).not.toMatch(/via=/);
  });

  it('reorders the trip like a maps app: a stop dragged or moved with the keys changes the route', async () => {
    window.history.replaceState(null, '', '/jump?from=Ignoitton&to=Ami&via=Jita&ship=Ark');
    const user = userEvent.setup();
    renderPage();
    const panel = await screen.findByRole('complementary', { name: 'Planner' });
    await screen.findByRole('region', { name: 'Route' });
    expect(requests.at(-1)).toMatchObject({ origin: 30002647, via: [30000142], destination: 30005035 });
    // The stop moves up past the start with the arrow key on its grip: Jita becomes the start.
    within(panel)
      .getByRole('button', { name: /Move stop 1/ })
      .focus();
    await user.keyboard('{ArrowUp}');
    await waitFor(() =>
      expect(requests.at(-1)).toMatchObject({ origin: 30000142, via: [30002647], destination: 30005035 }),
    );
    expect(window.location.search).toMatch(/from=Jita&to=Ami&via=Ignoitton/);
    // The grip of the moved point keeps the focus, so it can move on.
    expect(document.activeElement?.getAttribute('aria-label')).toMatch(/Move start/);
    await user.keyboard('{ArrowDown}{ArrowDown}');
    await waitFor(() =>
      expect(requests.at(-1)).toMatchObject({ origin: 30002647, via: [30005035], destination: 30000142 }),
    );
  });

  it('shares the route on screen as a link and copies it', async () => {
    const shared: unknown[] = [];
    server.use(
      http.post(routes.jumps.share.path, async ({ request }) => {
        shared.push(await request.json());
        return HttpResponse.json({ token: 'AbCdEfGhIjKlMnOpQrStUv' });
      }),
    );
    window.history.replaceState(null, '', '/jump?from=Ignoitton&to=Ami&ship=Ark');
    const user = userEvent.setup();
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    renderPage();
    const panel = await screen.findByRole('complementary', { name: 'Planner' });
    await screen.findByRole('region', { name: 'Route' });
    // A jump freighter's route goes to pilots, or to a client as a freight quote.
    await user.click(within(panel).getByRole('button', { name: 'Share' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Route for pilots' }));
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/j/AbCdEfGhIjKlMnOpQrStUv`),
    );
    expect(shared[0]).toMatchObject({
      plan: { origin: 30002647, destination: 30005035 },
      fuelHub: 'jita',
      route: 'jump:30005196,jump:30005035',
      freight: null,
    });
    expect(await screen.findByText('Share link copied')).toBeTruthy();

    // The client's quote: the price set by hand over the planner's.
    await user.click(within(panel).getByRole('button', { name: 'Share' }));
    await user.click(await screen.findByRole('menuitem', { name: /Freight quote for a client/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Freight quote for a client' });
    const price = within(dialog).getByLabelText('Price (ISK)');
    await user.clear(price);
    await user.type(price, '150m');
    await user.click(within(dialog).getByRole('button', { name: 'Copy link' }));
    await waitFor(() => expect(shared).toHaveLength(2));
    expect(shared[1]).toMatchObject({ freight: { price: 150_000_000 } });
    expect(await screen.findByText('Freight quote link copied')).toBeTruthy();
  });

  describe('the route kept for me', () => {
    const KEPT: JumpPlannerRouteDto = {
      mode: 'jump',
      origin: 30002647,
      destination: 30005035,
      stops: [],
      ship: 'Ark',
      pilot: null,
      skills: { jdc: 5, jfc: 4, jf: 4 },
      skillsByHand: false,
      avoidSystems: [],
      avoidRegions: [],
      filter: [],
      ansiblex: false,
      outlaw: false,
      maxFatigue: null,
      bridgeTonnes: null,
      route: null,
    };
    const picked = (panel: HTMLElement, which: string) =>
      panel.querySelector(`[data-picker="${which}"]`)?.textContent ?? '';

    it('saves the route after a change and draws it again at once on a reload', async () => {
      window.history.replaceState(null, '', '/jump?from=Ignoitton&to=Ami&ship=Ark');
      const first = renderPage();
      await screen.findByRole('region', { name: 'Route' });
      await waitFor(() => expect(kept.saved.route).toEqual(KEPT), { timeout: 3000 });
      first.unmount();

      // The planner opened again from the menu (no address), the server slow to answer: the route
      // and its plan come from this browser at once, without asking for a plan again.
      window.history.replaceState(null, '', '/jump');
      kept.slow = true;
      const planned = requests.length;
      renderPage();
      const panel = await screen.findByRole('complementary', { name: 'Planner' });
      expect(picked(panel, 'origin')).toMatch(/Ignoitton/);
      expect(picked(panel, 'destination')).toMatch(/Ami/);
      await screen.findByRole('region', { name: 'Route' });
      expect(panel.querySelectorAll('[data-leg]')).toHaveLength(2);
      expect(requests).toHaveLength(planned);
      await waitFor(() => expect(window.location.search).toBe('?from=Ignoitton&to=Ami&ship=Ark'));
    });

    it('opens the route kept on another device, and plans it', async () => {
      kept.saved = {
        route: { ...KEPT, origin: 30000142, stops: [30005196], ship: 'Avatar' },
        updatedAt: 1,
      };
      renderPage();
      const panel = await screen.findByRole('complementary', { name: 'Planner' });
      await waitFor(() => expect(picked(panel, 'origin')).toMatch(/Jita/));
      expect(picked(panel, 'stop')).toMatch(/Ahbazon/);
      expect(picked(panel, 'destination')).toMatch(/Ami/);
      await waitFor(() =>
        expect(requests.at(-1)).toMatchObject({
          shipTypeId: 11567,
          origin: 30000142,
          via: [30005196],
          destination: 30005035,
        }),
      );
      // Opened as it was kept: nothing to save back.
      expect(kept.calls).toEqual(['GET']);
    });

    it('opens a kept route whose system is gone, without it, and plans the rest', async () => {
      kept.saved = { route: { ...KEPT, stops: [30999999] }, updatedAt: 1 };
      renderPage();
      const panel = await screen.findByRole('complementary', { name: 'Planner' });
      await waitFor(() => expect(picked(panel, 'origin')).toMatch(/Ignoitton/));
      expect(panel.querySelector('[data-picker="stop"]')).toBeNull();
      await waitFor(() => expect(requests.at(-1)).toMatchObject({ origin: 30002647, via: [] }));
      // What is left is kept.
      await waitFor(() => expect(kept.saved.route?.stops).toEqual([]), { timeout: 3000 });
    });

    it("lets a link win over the kept route, and keeps the link's route instead", async () => {
      kept.saved = { route: { ...KEPT, origin: 30000142 }, updatedAt: 1 };
      window.history.replaceState(null, '', '/jump?from=Ignoitton&to=Ami&ship=Ark');
      renderPage();
      const panel = await screen.findByRole('complementary', { name: 'Planner' });
      expect(picked(panel, 'origin')).toMatch(/Ignoitton/);
      await waitFor(() => expect(kept.saved.route).toEqual(KEPT), { timeout: 3000 });
      expect(picked(panel, 'origin')).toMatch(/Ignoitton/);
    });

    it('clears the route in one tap, and the kept one with it; Undo brings it back', async () => {
      window.history.replaceState(null, '', '/jump?from=Ignoitton&to=Ami&ship=Ark');
      const user = userEvent.setup();
      renderPage();
      const panel = await screen.findByRole('complementary', { name: 'Planner' });
      await waitFor(() => expect(kept.saved.route).toEqual(KEPT), { timeout: 3000 });
      await user.click(within(panel).getByRole('button', { name: 'Clear route' }));
      expect(picked(panel, 'origin')).not.toMatch(/Ignoitton/);
      expect(picked(panel, 'destination')).not.toMatch(/Ami/);
      expect(within(panel).queryByRole('button', { name: 'Clear route' })).toBeNull();
      await waitFor(() => expect(kept.calls).toContain('DELETE'), { timeout: 3000 });
      expect(kept.saved.route).toBeNull();

      await user.click(await screen.findByRole('button', { name: 'Undo' }));
      expect(picked(panel, 'origin')).toMatch(/Ignoitton/);
      await waitFor(() => expect(kept.saved.route).toEqual(KEPT), { timeout: 3000 });

      // Escape clears it too.
      await user.click(document.body);
      await user.keyboard('{Escape}');
      await waitFor(() => expect(kept.saved.route).toBeNull(), { timeout: 3000 });
    });
  });

  it('starts from the address and clears with Escape', async () => {
    window.history.replaceState(null, '', '/jump?from=Jita&to=Ami&ship=Avatar');
    const user = userEvent.setup();
    renderPage();
    const panel = await screen.findByRole('complementary', { name: 'Planner' });
    await user.click(within(panel).getByRole('button', { name: 'Skills' }));
    expect(within(panel).getByText(/^6 ly range/)).toBeTruthy();
    await screen.findByRole('region', { name: 'Route' });
    expect(requests[0]).toMatchObject({ shipTypeId: 11567, origin: 30000142, destination: 30005035 });
    await user.keyboard('{Escape}');
    await waitFor(() => expect(within(panel).queryByRole('region', { name: 'Route' })).toBeNull());
  });

  describe('waypoints', () => {
    const sent: Array<{ characterId: number } & WaypointRequest> = [];
    const pilot = (id: number, name: string): CharacterDto => ({
      ...meFixture().characters[0]!,
      id,
      name,
      canSetWaypoints: true,
    });
    const withPilots = (...characters: CharacterDto[]) =>
      server.use(
        http.get(routes.accounts.me.path, () => HttpResponse.json({ ...meFixture(), characters })),
        http.post(routes.routing.waypoint.path, async ({ request, params }) => {
          sent.push({
            characterId: Number(params.characterId),
            ...((await request.json()) as WaypointRequest),
          });
          return new HttpResponse(null, { status: 204 });
        }),
      );
    beforeEach(() => {
      sent.length = 0;
    });

    it('sends the jump route to my one character in one click', async () => {
      withPilots(pilot(AYLA, 'Ayla Vex'));
      window.history.replaceState(null, '', '/jump?from=Ignoitton&to=Ami&ship=Ark');
      const user = userEvent.setup();
      renderPage();
      const panel = await screen.findByRole('complementary', { name: 'Planner' });
      await screen.findByRole('region', { name: 'Route' });
      await user.click(await within(panel).findByRole('button', { name: 'Send waypoints to Ayla Vex' }));
      await waitFor(() => expect(sent).toHaveLength(2));
      expect(sent).toEqual([
        { characterId: AYLA, solarSystemId: 30005196, mode: 'destination' },
        { characterId: AYLA, solarSystemId: 30005035, mode: 'waypoint' },
      ]);
      expect(await screen.findByText('Waypoints set for Ayla Vex')).toBeTruthy();
    });

    it('offers all my characters first, then each by name, and sends at once', async () => {
      const ALT = 3_900_000_002;
      withPilots(pilot(AYLA, 'Ayla Vex'), pilot(ALT, 'Bram Holt'));
      window.history.replaceState(null, '', '/jump?from=Ignoitton&to=Ami&ship=Ark');
      const user = userEvent.setup();
      renderPage();
      const panel = await screen.findByRole('complementary', { name: 'Planner' });
      await screen.findByRole('region', { name: 'Route' });
      await user.click(await within(panel).findByRole('button', { name: 'Set in-game waypoints' }));
      expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
        'All characters',
        'Ayla Vex',
        'Bram Holt',
      ]);
      await user.click(screen.getByRole('menuitem', { name: 'All characters' }));
      await waitFor(() => expect(sent).toHaveLength(4));
      // Each character's route in order; the characters side by side.
      for (const characterId of [AYLA, ALT])
        expect(sent.filter((w) => w.characterId === characterId)).toEqual([
          { characterId, solarSystemId: 30005196, mode: 'destination' },
          { characterId, solarSystemId: 30005035, mode: 'waypoint' },
        ]);
      expect(await screen.findByText('Waypoints set for 2 characters')).toBeTruthy();

      await user.click(within(panel).getByRole('button', { name: 'Set in-game waypoints' }));
      await user.click(await screen.findByRole('menuitem', { name: 'Bram Holt' }));
      await waitFor(() => expect(sent).toHaveLength(6));
      expect(sent.slice(4).every((w) => w.characterId === ALT)).toBe(true);
    });
  });

  describe('the right-click menu of a system', () => {
    const ALT = 3_900_000_002;
    const sent: Array<{ characterId: number } & WaypointRequest> = [];
    const character = (id: number, name: string, canSetWaypoints = true): CharacterDto => ({
      ...meFixture().characters[0]!,
      id,
      name,
      canSetWaypoints,
    });
    /** The planner with Ami in the middle of the map's free part, where a right click finds it. */
    const openMenu = async (...characters: CharacterDto[]) => {
      sent.length = 0;
      vi.stubGlobal('matchMedia', (media: string) => ({
        matches: media.includes('reduced-motion'),
        media,
        addEventListener: () => {},
        removeEventListener: () => {},
      }));
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1200, 800));
      server.use(
        http.get(routes.accounts.me.path, () => HttpResponse.json({ ...meFixture(), characters })),
        http.get(routes.routing.stations.path, () => HttpResponse.json([])),
        http.get(routes.characters.myTracking.path, () =>
          HttpResponse.json({
            characters: characters.map((c) => ({
              characterId: c.id,
              solarSystemId: 30002647,
              shipTypeId: null,
              shipName: null,
              online: true,
              docked: false,
              updatedAt: 0,
              trackedOn: [],
            })),
            maps: [],
          } satisfies MyTrackingDto),
        ),
        http.post(routes.routing.waypoint.path, async ({ request, params }) => {
          sent.push({
            characterId: Number(params.characterId),
            ...((await request.json()) as WaypointRequest),
          });
          return new HttpResponse(null, { status: 204 });
        }),
      );
      const user = userEvent.setup();
      renderPage();
      const map = await screen.findByRole('img', { name: /^Star map/ });
      await user.type(screen.getByRole('combobox', { name: 'Find a system on the map' }), 'Ami');
      await user.click(await screen.findByRole('option', { name: /Ami/ }));
      // The map moves there on the next frame (at once: reduced motion).
      await new Promise((resolve) => setTimeout(resolve, 60));
      fireEvent.contextMenu(map, { clientX: 600, clientY: 400 });
      return { user, menu: await screen.findByRole('menu', { name: 'Ami' }) };
    };

    afterEach(() => {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    it('sets the in-game destination for the character picked', async () => {
      const { user, menu } = await openMenu(character(AYLA, 'Ayla Vex'), character(ALT, 'Bram Holt'));
      await user.click(within(menu).getByRole('menuitem', { name: 'Set destination' }));
      await user.click(await screen.findByRole('menuitem', { name: 'Bram Holt' }));
      await waitFor(() =>
        expect(sent).toEqual([{ characterId: ALT, solarSystemId: 30005035, mode: 'destination' }]),
      );
      expect(await screen.findByText('Destination set to Ami')).toBeTruthy();
      expect(screen.queryByRole('menu')).toBeNull();
    });

    it('says so when no character may have a route set', async () => {
      const { menu } = await openMenu(character(AYLA, 'Ayla Vex', false));
      expect(within(menu).getByText('No character may have a route set')).toBeTruthy();
      expect(within(menu).queryByRole('menuitem')).toBeNull();
    });
  });

  describe('gates and wormholes', () => {
    const THERA = 31000005;
    const J_SYSTEM = 31002531;
    const step = (
      solarSystemId: number,
      name: string,
      via: RouteStepDto['via'],
      extra: Partial<RouteStepDto> = {},
    ): RouteStepDto => ({
      solarSystemId,
      name,
      security: 0.4,
      whClass: null,
      classLabel: null,
      via,
      connectionId: null,
      regionName: 'Domain',
      ...extra,
    });
    const hole = (id: string, solarSystemId: number, signature: string): RouteHoleDto => ({
      id,
      hubSystemId: THERA,
      solarSystemId,
      hubSignature: 'QHM-106',
      signature,
      whType: 'E587',
      maxShipSize: 'xlarge',
      remainingHours: 14,
      expiresAt: null,
      updatedAt: null,
    });
    const JITA_HOLE = hole('78659', 30000142, 'KSE-870');
    const AHBAZON_HOLE = hole('78660', 30005196, 'ABC-123');
    /** What EVE-Scout lists when the waypoints go out. */
    let listed: string[] = [];
    /** Ignoitton > Jita by gate > Thera > Ahbazon (EVE-Scout) > a C3 of the chain > Ami. */
    const throughThera: RouteDto = {
      from: 30002647,
      to: 30005035,
      mode: 'shortest',
      jumps: 5,
      steps: [
        step(30002647, 'Ignoitton', 'start'),
        step(30000142, 'Jita', 'gate'),
        step(THERA, 'Thera', 'wormhole', {
          edge: 'eve-scout',
          whClass: 12,
          classLabel: 'Thera',
          security: -0.99,
          regionName: 'G-R00031',
          hole: JITA_HOLE,
        }),
        step(30005196, 'Ahbazon', 'wormhole', { edge: 'eve-scout', hole: AHBAZON_HOLE }),
        step(J_SYSTEM, 'J123456', 'wormhole', {
          connectionId: 'c1',
          whClass: 3,
          classLabel: 'C3',
          security: -0.99,
          regionName: 'C-R00012',
        }),
        step(30005035, 'Ami', 'wormhole', { connectionId: 'c2' }),
      ],
      securityStatus: null,
    };
    const asked: URL[] = [];
    const sent: WaypointRequest[] = [];
    beforeEach(() => {
      asked.length = 0;
      sent.length = 0;
      listed = [JITA_HOLE.id, AHBAZON_HOLE.id];
      server.use(
        http.get(routes.routing.eveScout.path, () =>
          HttpResponse.json({
            fetchedAt: 0,
            connections: listed.map((id) => ({
              id,
              hub: 'thera',
              hubSystemId: THERA,
              solarSystemId: 30000142,
              name: 'Jita',
              security: 0.9,
              regionName: 'The Forge',
              whType: null,
              maxShipSize: null,
              hubSignature: null,
              signature: null,
              remainingHours: null,
              expiresAt: null,
            })),
          }),
        ),
        http.get(routes.routing.preferences.path, () => HttpResponse.json(DEFAULT_ROUTE_PREFERENCES)),
        http.get(routes.routing.route.path, ({ request, params }) => {
          expect(params.mapId).toBe('m-home');
          const url = new URL(request.url);
          asked.push(url);
          return HttpResponse.json(throughThera);
        }),
        http.get(routes.accounts.me.path, () =>
          HttpResponse.json({
            ...meFixture(),
            characters: [{ ...meFixture().characters[0]!, canSetWaypoints: true }],
          }),
        ),
        http.post(routes.routing.waypoint.path, async ({ request }) => {
          sent.push((await request.json()) as WaypointRequest);
          return new HttpResponse(null, { status: 204 });
        }),
      );
    });

    it("plans any ship over gates, the map's holes and Thera, without the jump planner", async () => {
      window.history.replaceState(null, '', '/jump?from=Ignoitton&to=Ami&mode=travel');
      renderPage(CHAIN);
      const panel = await screen.findByRole('complementary', { name: 'Planner' });
      await screen.findByRole('region', { name: 'Route' });
      expect(asked).toHaveLength(1);
      expect(asked[0]!.searchParams.get('from')).toBe('30002647');
      expect(asked[0]!.searchParams.get('to')).toBe('30005035');
      // The jump planner is not asked, and its ship, range, fuel and skills are not offered.
      expect(requests).toHaveLength(0);
      expect(within(panel).getByRole('radio', { name: 'Route' }).getAttribute('aria-checked')).toBe('true');
      expect(within(panel).queryByText('Hull')).toBeNull();
      expect(within(panel).queryByRole('button', { name: 'Skills' })).toBeNull();
      expect(within(panel).queryByRole('button', { name: 'Route options' })).toBeNull();
      expect(within(panel).queryByRole('button', { name: 'Share' })).toBeNull();
      expect(screen.queryByRole('button', { name: /Freight quote/ })).toBeNull();

      // Every system the trip passes, tagged by how it is reached; wormhole space by its class.
      const legs = [...panel.querySelectorAll('[data-kind]')];
      expect(legs.map((l) => l.getAttribute('data-kind'))).toEqual(['gate', 'thera', 'thera', 'wormhole']);
      expect(legs.map((l) => l.querySelector('em')?.textContent)).toEqual([
        'gate',
        'Thera',
        'Thera',
        'wormhole',
      ]);
      expect(legs[1]!.textContent).toMatch(/^TheraThera/);
      expect(legs[3]!.textContent).toMatch(/^C3J123456/);
      expect(
        panel.querySelector('[data-picker="destination"]')!.closest('[data-point]')!.textContent,
      ).toMatch(/Ami/);
      const totals = screen.getByRole('region', { name: 'Route totals' });
      expect(totals.textContent).toBe('5 jumpsGates1Wormholes2Thera2');
      await waitFor(() => expect(window.location.search).toBe('?from=Ignoitton&to=Ami&mode=travel'));
    });

    it('keeps a pinned way on the map, through the holes, and plans it on a click', async () => {
      server.use(
        http.get(routes.characters.preferences.path, () =>
          HttpResponse.json({
            preferences: { systems: { favourites: [], notes: {}, routes: [30005035] } },
            updatedAt: 0,
          }),
        ),
      );
      const user = userEvent.setup();
      renderPage(CHAIN);
      // The holes EVE-Scout lists are on the map unless turned off.
      expect(
        await screen.findByRole('button', { name: 'Hide Thera and Turnur holes, 2 listed by EVE-Scout' }),
      ).toBeTruthy();
      const pinned = await screen.findByRole('list', { name: 'Pinned routes' });
      // From where Ayla Vex (online) is, as the jump mode has no start yet.
      const open = await within(pinned).findByRole('button', {
        name: /^Plan the way to Ami: From Ignoitton/,
      });
      await waitFor(() => expect(open.textContent).toBe('Ami5 jThera'));
      expect(asked[0]!.searchParams.get('from')).toBe('30002647');
      expect(asked[0]!.searchParams.get('to')).toBe('30005035');
      await user.click(open);
      await screen.findByRole('region', { name: 'Route' });
      await waitFor(() => expect(window.location.search).toBe('?from=Ignoitton&to=Ami&mode=travel'));
    });

    it('folds every run of stargates into one row that opens to its systems', async () => {
      // Ignoitton > three gates > Jita > Thera > Ahbazon > two gates > Ami.
      const long: RouteDto = {
        ...throughThera,
        jumps: 8,
        steps: [
          step(30002647, 'Ignoitton', 'start'),
          step(30000001, 'Tanoo', 'gate', { regionName: 'Derelik' }),
          step(30000002, 'Lashesih', 'gate', { regionName: 'Derelik' }),
          step(30000003, 'Akpivem', 'gate', { regionName: 'The Forge' }),
          step(30000142, 'Jita', 'gate', { regionName: 'The Forge' }),
          throughThera.steps[2]!,
          throughThera.steps[3]!,
          step(30000004, 'Jark', 'gate'),
          step(30005035, 'Ami', 'gate'),
        ],
      };
      server.use(http.get(routes.routing.route.path, () => HttpResponse.json(long)));
      window.history.replaceState(null, '', '/jump?from=Ignoitton&to=Ami&mode=travel');
      const user = userEvent.setup();
      renderPage(CHAIN);
      const panel = await screen.findByRole('complementary', { name: 'Planner' });
      const runs = await within(panel).findAllByRole('button', { name: /by gate/ });
      // Tanoo, Lashesih, Akpivem folded; Jita (where Thera is taken), Thera, Ahbazon shown; Jark folded.
      expect(runs.map((r) => r.textContent)).toEqual([
        '3 jumps by gateDerelik → The Forge',
        '1 jump by gateDomain',
      ]);
      expect(
        [...panel.querySelectorAll('[data-kind]')].map((l) => l.textContent?.match(/[A-Z][a-z]+/)?.[0]),
      ).toEqual(['Jita', 'Thera', 'Ahbazon']);
      await user.click(runs[0]!);
      expect(runs[0]!.getAttribute('aria-expanded')).toBe('true');
      // The systems it opens to are small rows, not cards that each say "gate".
      const passed = panel.querySelectorAll('[data-passed]');
      expect(passed).toHaveLength(3);
      expect([...passed].map((l) => l.textContent)).not.toContainEqual(expect.stringContaining('gate'));
    });

    it('warns of a gate camp and a battle on the way, in a folded run too', async () => {
      const threat = { since: Date.now() - 900_000, kills: 6, structures: 0, value: 6e8, groups: [] };
      server.use(
        http.get(routes.routing.route.path, () =>
          HttpResponse.json({
            ...throughThera,
            jumps: 3,
            steps: [
              step(30002647, 'Ignoitton', 'start'),
              step(30000001, 'Tanoo', 'gate'),
              step(30000002, 'Lashesih', 'gate'),
              step(30005035, 'Ami', 'gate'),
            ],
          } satisfies RouteDto),
        ),
        http.get(routes.intel.threats.path, () =>
          HttpResponse.json({
            threats: [
              {
                ...threat,
                kind: 'gate-camp',
                solarSystemId: 30000002,
                lastAt: Date.now() - 60_000,
                pilots: 5,
                gate: { id: 50000002, name: 'Tanoo' },
              },
              {
                ...threat,
                kind: 'battle',
                solarSystemId: 30005035,
                lastAt: Date.now() - 60_000,
                pilots: 60,
                gate: null,
              },
            ],
            live: true,
          } satisfies ThreatsDto),
        ),
      );
      window.history.replaceState(null, '', '/jump?from=Ignoitton&to=Ami&mode=travel');
      const user = userEvent.setup();
      renderPage(CHAIN);
      const panel = await screen.findByRole('complementary', { name: 'Planner' });
      const run = await within(panel).findByRole('button', { name: /by gate/ });
      await waitFor(() => expect(run.textContent).toContain('Gate camp'));
      expect(within(panel).getByText('Battle')).toBeTruthy();
      await user.click(run);
      const rows = [...panel.querySelectorAll('[data-passed]')].map((r) => r.textContent);
      expect(rows.filter((r) => r?.includes('Gate camp'))).toEqual([expect.stringContaining('Lashesih')]);
    });

    it('sends the waypoints only as far as the first hole, where the autopilot stops', async () => {
      window.history.replaceState(null, '', '/jump?from=Ignoitton&to=Ami&mode=travel');
      const user = userEvent.setup();
      renderPage(CHAIN);
      const panel = await screen.findByRole('complementary', { name: 'Planner' });
      await screen.findByRole('region', { name: 'Route' });
      await user.click(await within(panel).findByRole('button', { name: 'Send waypoints to Ayla Vex' }));
      await waitFor(() => expect(sent).toHaveLength(1));
      // Only Jita: past it the autopilot would fly on over gates, and back if the hole is gone.
      // From Thera on every leg is a hole, so there is nothing more to send.
      expect(sent).toEqual([{ solarSystemId: 30000142, mode: 'destination' }]);
      // What to scan for, on the hole's card and in the toast that confirms the waypoints.
      expect(
        await screen.findAllByText(/Take the Thera hole in Jita: signature KSE-870 \(E587, xlarge\)/),
      ).toHaveLength(2);
    });

    it('sends nothing when a hole of the route has closed since', async () => {
      listed = [AHBAZON_HOLE.id];
      window.history.replaceState(null, '', '/jump?from=Ignoitton&to=Ami&mode=travel');
      const user = userEvent.setup();
      renderPage(CHAIN);
      const panel = await screen.findByRole('complementary', { name: 'Planner' });
      await screen.findByRole('region', { name: 'Route' });
      await user.click(await within(panel).findByRole('button', { name: 'Send waypoints to Ayla Vex' }));
      expect(await screen.findByText('The route goes through a hole that is gone')).toBeTruthy();
      expect(screen.getByText(/no longer lists the Thera hole of Jita/)).toBeTruthy();
      expect(sent).toEqual([]);
    });

    it('routes each stretch between stops and says which one has no route', async () => {
      server.use(
        http.get(routes.routing.route.path, ({ request }) => {
          const url = new URL(request.url);
          asked.push(url);
          const from = Number(url.searchParams.get('from'));
          const to = Number(url.searchParams.get('to'));
          return HttpResponse.json(
            from === 30002647
              ? {
                  ...throughThera,
                  to,
                  steps: [step(30002647, 'Ignoitton', 'start'), step(30000142, 'Jita', 'gate')],
                  jumps: 1,
                }
              : { ...throughThera, from, to, steps: [], jumps: null },
          );
        }),
      );
      window.history.replaceState(null, '', '/jump?from=Ignoitton&to=Ami&via=Jita&mode=travel');
      renderPage(CHAIN);
      const panel = await screen.findByRole('complementary', { name: 'Planner' });
      expect(await within(panel).findByText('No route')).toBeTruthy();
      // One request per stretch, asked at once (in any order).
      expect(asked.map((u) => [u.searchParams.get('from'), u.searchParams.get('to')]).sort()).toEqual([
        ['30000142', '30005035'],
        ['30002647', '30000142'],
      ]);
      // Jita arrives as the stop; nothing is offered for a trip without its whole way.
      expect(panel.querySelector('[data-picker="stop"]')!.textContent).toMatch(/Jita/);
      expect(within(panel).queryByRole('button', { name: /Send waypoints/ })).toBeNull();
      expect(screen.queryByRole('region', { name: 'Route totals' })).toBeNull();
      expect(requests).toHaveLength(0);
    });

    it('needs a map to route through, and remembers the mode', async () => {
      window.history.replaceState(null, '', '/jump?from=Ignoitton&to=Ami&mode=travel');
      renderPage(null);
      const panel = await screen.findByRole('complementary', { name: 'Planner' });
      expect(await within(panel).findByText('No map to route through')).toBeTruthy();
      expect(asked).toHaveLength(0);
      expect(requests).toHaveLength(0);
      await waitFor(() =>
        expect(JSON.parse(window.localStorage.getItem(SETTINGS_KEY)!)).toMatchObject({
          version: 6,
          mode: 'travel',
        }),
      );
    });

    it('switches between a route and cyno jumps at the top of the planner', async () => {
      window.history.replaceState(null, '', '/jump?from=Ignoitton&to=Ami&ship=Ark');
      const user = userEvent.setup();
      renderPage(CHAIN);
      const panel = await screen.findByRole('complementary', { name: 'Planner' });
      await screen.findByRole('region', { name: 'Route' });
      expect(requests).toHaveLength(1);
      expect(within(panel).getByRole('radio', { name: 'Cyno jumps' }).getAttribute('aria-checked')).toBe(
        'true',
      );
      expect(within(panel).getByText('Hull')).toBeTruthy();
      await user.click(within(panel).getByRole('radio', { name: 'Route' }));
      await waitFor(() => expect(asked).toHaveLength(1));
      await waitFor(() => expect(window.location.search).toBe('?from=Ignoitton&to=Ami&mode=travel'));
      expect(requests).toHaveLength(1);
      expect(within(panel).queryByText('Hull')).toBeNull();

      await user.click(within(panel).getByRole('radio', { name: 'Cyno jumps' }));
      await waitFor(() => expect(window.location.search).toBe('?from=Ignoitton&to=Ami&ship=Ark'));
      expect(within(panel).getByRole('button', { name: 'Skills' })).toBeTruthy();
    });
  });

  describe('a route flown live', () => {
    const J_SYSTEM = 31002531;
    const AHBAZON = 30005196;
    const AMI = 30005035;
    const JITA = 30000142;
    const LOKI = 29990;
    const step = (
      solarSystemId: number,
      name: string,
      via: RouteStepDto['via'],
      extra: Partial<RouteStepDto> = {},
    ): RouteStepDto => ({
      solarSystemId,
      name,
      security: solarSystemId === J_SYSTEM ? -0.99 : 0.4,
      whClass: solarSystemId === J_SYSTEM ? 3 : null,
      classLabel: solarSystemId === J_SYSTEM ? 'C3' : null,
      via,
      connectionId: null,
      regionName: 'Domain',
      ...extra,
    });
    /** The way from each system to Ami: J123456 > its hole > Ahbazon > a gate > Ami. */
    const ways: Record<number, RouteStepDto[]> = {
      [J_SYSTEM]: [
        step(J_SYSTEM, 'J014348', 'start'),
        step(AHBAZON, 'Ahbazon', 'wormhole', { connectionId: 'c1' }),
        step(AMI, 'Ami', 'gate'),
      ],
      [AHBAZON]: [step(AHBAZON, 'Ahbazon', 'start'), step(AMI, 'Ami', 'gate')],
      [JITA]: [step(JITA, 'Jita', 'start'), step(AHBAZON, 'Ahbazon', 'gate'), step(AMI, 'Ami', 'gate')],
    };
    let at = J_SYSTEM;
    let connections = [
      { id: 'c1', source: J_SYSTEM, target: AHBAZON, timeStatus: 'normal', massStatus: 'fresh' },
    ];
    const asked: URL[] = [];
    beforeEach(() => {
      at = J_SYSTEM;
      connections = [
        { id: 'c1', source: J_SYSTEM, target: AHBAZON, timeStatus: 'normal', massStatus: 'fresh' },
      ];
      asked.length = 0;
      server.use(
        http.get(routes.routing.preferences.path, () => HttpResponse.json(DEFAULT_ROUTE_PREFERENCES)),
        http.get(routes.routing.route.path, ({ request }) => {
          const url = new URL(request.url);
          asked.push(url);
          const steps = ways[Number(url.searchParams.get('from'))] ?? [];
          return HttpResponse.json({
            from: Number(url.searchParams.get('from')),
            to: AMI,
            mode: 'shortest',
            jumps: steps.length - 1,
            steps,
            securityStatus: null,
          } satisfies RouteDto);
        }),
        // Ayla Vex flies a Loki, tracked on the chain.
        http.get(routes.characters.myTracking.path, () =>
          HttpResponse.json({
            characters: [
              {
                characterId: AYLA,
                solarSystemId: at,
                shipTypeId: LOKI,
                shipName: 'Quiet Hours',
                online: true,
                docked: false,
                updatedAt: 0,
                trackedOn: ['m-home'],
              },
            ],
            maps: [],
          } satisfies MyTrackingDto),
        ),
        http.get(routes.characters.mapSettings.path, () =>
          HttpResponse.json({ mainCharacterId: null, followCharacterId: null }),
        ),
        // Where she is before the route answers: the system's static data.
        http.get(routes.universe.getSystem.path, ({ params }) => {
          const id = Number(params.solarSystemId);
          return HttpResponse.json({
            id,
            name: id === J_SYSTEM ? 'J014348' : 'Jita',
            regionName: 'Domain',
            constellationName: 'Somewhere',
            security: id === J_SYSTEM ? -0.99 : 0.9,
            whClass: id === J_SYSTEM ? 3 : null,
            statics: [],
            effect: null,
          });
        }),
        // The chain: home is J014348, Ahbazon its exit WH1; the hole's signature in home.
        http.get(routes.realtime.snapshot.path, () =>
          HttpResponse.json({
            stream: 'map:m-home',
            seq: 1,
            data: {
              map: { systemLabels: [{ id: 'l1', name: 'WH1' }] },
              systems: [
                {
                  solarSystemId: J_SYSTEM,
                  visible: true,
                  status: 'home',
                  systemLabelIds: [],
                  customName: null,
                },
                { solarSystemId: AHBAZON, visible: true, status: 'unknown', systemLabelIds: ['l1'] },
              ],
              connections,
              signatures: [
                { solarSystemId: J_SYSTEM, eveId: 'DKR-845', type: 'D845', connectionId: 'c1' },
                { solarSystemId: AHBAZON, eveId: 'KAE-162', type: null, connectionId: 'c1' },
              ],
            },
          }),
        ),
      );
    });

    it('follows my character from wormhole space, marks the hops flown and plans again off the route', async () => {
      window.history.replaceState(null, '', '/jump?to=Ami&mode=travel');
      const { queryClient } = renderPage(CHAIN);
      const live = await screen.findByRole('complementary', { name: 'Live route' });
      // From where Ayla is, not from a start picked in the planner.
      await waitFor(() => expect(asked[0]?.searchParams.get('from')).toBe(String(J_SYSTEM)));
      const next = within(live).getByRole('region', { name: 'Next step' });
      await waitFor(() =>
        expect(next.textContent).toMatch(/^Warp to DKR-845, D845Ayla Vex in J014348 \(Home\)/),
      );
      const path = within(live).getByRole('list', { name: 'Systems on the route' });
      const rows = () => within(path).getAllByRole('listitem');
      expect(rows().map((r) => r.getAttribute('data-state'))).toEqual(['here', 'ahead', 'end']);
      expect(rows()[1]!.textContent).toMatch(/Ahbazon \(WH1\)Gate to Ami/);
      expect(within(live).getByText('2 jumps left')).toBeTruthy();
      // The planner's start is Ayla herself; a click on it picks another start.
      const panel = screen.getByRole('complementary', { name: 'Planner' });
      expect(
        within(panel).getByRole('button', { name: /^Start: Ayla Vex in J014348 \(Home\)/ }),
      ).toBeTruthy();
      await waitFor(() => expect(window.location.search).toBe('?to=Ami&mode=travel'));

      // She jumps the hole: the hop is flown, what is left is planned from Ahbazon.
      at = AHBAZON;
      await queryClient.invalidateQueries({ queryKey: ['my-tracking'] });
      await waitFor(() =>
        expect(rows().map((r) => r.getAttribute('data-state'))).toEqual(['done', 'here', 'end']),
      );
      await waitFor(() => expect(next.textContent).toMatch(/^Take the gate to Ami/));
      expect(within(live).getByText('1 jump left')).toBeTruthy();
      expect(asked.at(-1)!.searchParams.get('from')).toBe(String(AHBAZON));

      // She lands in Jita instead: planned again from there, and one toast says so.
      at = JITA;
      await queryClient.invalidateQueries({ queryKey: ['my-tracking'] });
      expect(await screen.findByText('Off the route. Planned again from Jita.')).toBeTruthy();
      await waitFor(() => expect(asked.at(-1)!.searchParams.get('from')).toBe(String(JITA)));
      await waitFor(() => expect(within(live).getByText('2 jumps left')).toBeTruthy());
    });

    it('plans again and says so in one line when a hole ahead goes end of life', async () => {
      window.history.replaceState(null, '', '/jump?to=Ami&mode=travel');
      const { queryClient } = renderPage(CHAIN);
      const live = await screen.findByRole('complementary', { name: 'Live route' });
      await within(live).findByText('2 jumps left');
      const before = asked.length;
      connections = [{ ...connections[0]!, timeStatus: 'eol' }];
      await queryClient.invalidateQueries({ queryKey: ['jump-live-chain', 'm-home'] });
      expect(
        await screen.findByText('The hole to Ahbazon (WH1) is end of life. Route planned again.'),
      ).toBeTruthy();
      await waitFor(() => expect(asked.length).toBeGreaterThan(before));
      expect(within(live).getByText('EOL')).toBeTruthy();
    });

    it('shares the route without a start, so each pilot follows it from where they are', async () => {
      window.history.replaceState(null, '', '/jump?to=Ami&mode=travel&fleet=battleship');
      const user = userEvent.setup();
      const writeText = vi.fn(async () => {});
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
      renderPage(CHAIN);
      const live = await screen.findByRole('complementary', { name: 'Live route' });
      // A fleet of battleships keeps out of frigate and cruiser holes.
      await waitFor(() => expect(asked[0]?.searchParams.get('skip')).toBe('frigate,medium'));
      await user.click(within(live).getByRole('button', { name: 'Share' }));
      await waitFor(() =>
        expect(writeText).toHaveBeenCalledWith(
          `${window.location.origin}/jump?to=Ami&mode=travel&fleet=battleship`,
        ),
      );
      expect(await screen.findByText('Share link copied')).toBeTruthy();
    });
  });
});
