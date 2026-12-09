// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';
import { routes, type JumpPlanDto, type JumpShareViewDto } from '@darkbeacon/shared';
import { installFlowMocks, renderWithProviders, setupMockServer } from '../test/setup';
import { Toaster, TooltipProvider } from '../ui';
import { ARK, UNIVERSE } from './fixtures.test-support';
import { SharedJumpView } from './SharedJumpView';

installFlowMocks({ width: 1200, height: 800 });
// jsdom has no canvas: the map draws nothing, the panel still shows.
HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext'];

const ref = (i: number) => ({
  id: UNIVERSE.systems.id[i]!,
  name: UNIVERSE.systems.name[i]!,
  security: UNIVERSE.systems.security[i]!,
  region: 'Domain',
  station: false,
  dock: null,
});
const leg = {
  kind: 'jump' as const,
  ly: 9,
  fuel: 30_000,
  bridgeFuel: null,
  waitMinutes: 0,
  activationMinutes: 2,
  fatigueMinutes: 20,
};
const plan: JumpPlanDto = {
  ship: { ...ARK, bridges: false, highSec: true, ansiblex: true, cyno: 'industrial' },
  rangeLy: 10,
  route: {
    legs: [
      { ...leg, from: ref(1), to: ref(2), stop: true },
      { ...leg, from: ref(2), to: ref(3), stop: false },
    ],
    jumps: 2,
    gates: 0,
    ansiblex: 0,
    ly: 18,
    fuel: 60_000,
    bridgeFuel: null,
    waitMinutes: 2,
    fatigueMinutes: 30,
    activationMinutes: 2,
    notes: [],
    best: [],
  },
  alternatives: [],
  problem: null,
  ignoredAnsiblex: [],
};
const view: JumpShareViewDto = {
  request: {
    shipTypeId: ARK.typeId,
    origin: 30002647,
    destination: 30005035,
    via: [30005196],
    roundTrip: false,
    skills: { jdc: 4, jfc: 3, jf: 2 },
    avoidSystems: [],
    avoidRegions: [],
    preferStations: false,
    docks: [],
    landOnly: null,
    gates: 'finish',
    outlaw: false,
    ansiblex: [],
    maxFatigueMinutes: null,
    fatigueNowMinutes: 0,
    bridgeTonnes: null,
  },
  plan,
  freight: null,
  fuelPrices: {
    hub: 'jita',
    station: 'Jita IV - Moon 4 - Caldari Navy Assembly Plant',
    prices: { helium: 700, hydrogen: 616, nitrogen: 650, oxygen: 690 },
    fetchedAt: 0,
  },
  universeVersion: UNIVERSE.version,
  sharedAt: 0,
};

setupMockServer(http.get(routes.public.jumpUniverse.path, () => HttpResponse.json(UNIVERSE)));

const render = (shared: JumpShareViewDto) =>
  renderWithProviders(
    <TooltipProvider>
      <SharedJumpView view={shared} />
      <Toaster />
    </TooltipProvider>,
  );

describe('SharedJumpView', () => {
  it('shows the shared route read-only as the planner does: systems, levels and the fuel at the hub', async () => {
    const user = userEvent.setup();
    render(view);
    expect(await screen.findByRole('heading', { name: 'Ignoitton > Ahbazon > Ami' })).toBeTruthy();
    const panel = screen.getByRole('complementary', { name: 'Shared jump route' });
    expect(within(panel).getByText('stop')).toBeTruthy();
    // Planned with a filter (the plan's `dock` null): it cannot tell which structure a jump lands
    // at, so it never says a system has none.
    expect(panel.textContent).not.toMatch(/no station|no dock/);
    // The totals sit in the bubble over the map, priced at the hub.
    const totals = screen.getByRole('region', { name: 'Route totals' });
    expect(within(totals).getByText(/42M ISK/)).toBeTruthy();
    // The levels fold away under the pilot.
    await user.click(within(panel).getByRole('button', { name: 'Pilot' }));
    expect(within(panel).getByText('IV')).toBeTruthy();
    // Nothing edits here; the planner is a link away (with the stops in the address).
    expect(within(panel).queryByRole('combobox')).toBeNull();
    const open = within(panel).getByRole('link', { name: 'Open in planner' });
    expect(open.getAttribute('href')).toBe('/jump?from=Ignoitton&to=Ami&ship=Ark&via=Ahbazon');
  });

  it('shows a client the route and the price, without fuel, fatigue or the pilot', async () => {
    render({
      ...view,
      freight: { price: 125_000_000, cargoM3: 300_000, collateral: 2_000_000_000 },
      fuelPrices: null,
    });
    const panel = await screen.findByRole('complementary', { name: 'Freight quote' });
    const price = screen.getByRole('region', { name: 'Price' });
    expect(within(price).getByText('125M ISK')).toBeTruthy();
    expect(within(price).getByText('300,000 m³')).toBeTruthy();
    expect(within(panel).queryByText('Fuel')).toBeNull();
    expect(within(panel).queryByText('Fatigue')).toBeNull();
    expect(within(panel).queryByRole('button', { name: 'Pilot' })).toBeNull();
    expect(within(panel).queryByRole('link', { name: 'Open in planner' })).toBeNull();
  });
});
