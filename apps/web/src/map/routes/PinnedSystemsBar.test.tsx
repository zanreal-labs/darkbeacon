// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';
import { DEFAULT_ROUTE_PREFERENCES, routes, type RouteDto, type RouteStepDto } from '@darkbeacon/shared';
import { MAP_ID, meFixture } from '../../test/fixtures';
import { installFlowMocks, renderWithProviders, setupMockServer } from '../../test/setup';
import { ToastProvider, TooltipProvider } from '../../ui';
import { PinnedSystemsBar, wayParts } from './PinnedSystemsBar';

installFlowMocks();

const TURNUR = 30002086;
const step = (solarSystemId: number, name: string, extra: Partial<RouteStepDto> = {}): RouteStepDto => ({
  solarSystemId,
  name,
  security: 0.4,
  whClass: 8,
  classLabel: null,
  via: 'gate',
  connectionId: null,
  regionName: 'Metropolis',
  ...extra,
});
const asked: string[] = [];

setupMockServer(
  http.get(routes.accounts.me.path, () => HttpResponse.json(meFixture())),
  http.get(routes.characters.preferences.path, () =>
    HttpResponse.json({
      preferences: { systems: { favourites: [], notes: {}, routes: [TURNUR] } },
      updatedAt: 0,
    }),
  ),
  http.get(routes.routing.preferences.path, () => HttpResponse.json(DEFAULT_ROUTE_PREFERENCES)),
  http.get(routes.universe.getSystem.path, ({ params }) =>
    HttpResponse.json({
      id: Number(params.solarSystemId),
      name: 'Turnur',
      regionName: 'Metropolis',
      constellationName: 'C',
      security: 0.39,
      whClass: 8,
      statics: [],
      effect: null,
    }),
  ),
  http.get(routes.routing.exits.path, () => HttpResponse.json({ mode: 'shortest', exits: [] })),
  http.get(routes.routing.route.path, ({ request }) => {
    const url = new URL(request.url);
    asked.push(`${url.searchParams.get('from')}>${url.searchParams.get('to')}`);
    return HttpResponse.json({
      from: 31000001,
      to: TURNUR,
      mode: 'shortest',
      jumps: 2,
      steps: [
        step(31000001, 'J100001', { via: 'start', whClass: 3, security: -1 }),
        step(30002053, 'Hek', { via: 'wormhole', connectionId: 'c1' }),
        step(TURNUR, 'Turnur', { edge: 'eve-scout' }),
      ],
      securityStatus: null,
    } satisfies RouteDto);
  }),
);

describe('pinned systems bar', () => {
  it('shows each pinned system with its jumps from the selected system, and the ways on a click', async () => {
    renderWithProviders(
      <TooltipProvider>
        <ToastProvider>
          <PinnedSystemsBar
            mapId={MAP_ID}
            fromId={31000001}
            onMap={new Set([31000001])}
            onSelectSystem={() => {}}
          />
        </ToastProvider>
      </TooltipProvider>,
    );
    const bar = await screen.findByRole('group', { name: 'Pinned systems' });
    const chip = await within(bar).findByRole('button', { name: /^Turnur: 2 j from J100001/ });
    await waitFor(() => expect(chip.textContent).toBe('Turnur2 j'));
    expect(asked).toContain(`31000001>${TURNUR}`);
    await userEvent.click(chip);
    const best = await screen.findByRole('region', { name: 'Best way to Turnur' });
    await waitFor(() => expect(best.textContent).toMatch(/^2 jumps from J100001/));
    // The way written out: every system named, the holes marked.
    expect(within(best).getByRole('list', { name: 'The way' }).textContent).toBe(
      'C3 J100001hole0.4 Hekhole0.4 Turnur',
    );
    expect(screen.getByRole('button', { name: 'Unpin Turnur' })).toBeTruthy();
    expect(within(bar).getByRole('button', { name: /^Pin a system/ })).toBeTruthy();
  });
});

describe('a way written out', () => {
  it('names the ends and both sides of every hole or bridge, and counts the gates between', () => {
    const steps = [
      step(1, 'A', { via: 'start' }),
      step(2, 'B'),
      step(3, 'C'),
      step(4, 'D'),
      step(5, 'E', { via: 'bridge', edge: 'ansiblex' }),
      step(6, 'F'),
      step(7, 'G'),
    ];
    expect(wayParts(steps).map((p) => ('gates' in p ? p.gates : p.name))).toEqual(['A', 2, 'D', 'E', 1, 'G']);
  });
});
