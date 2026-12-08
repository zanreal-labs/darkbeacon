// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';
import { DEFAULT_ROUTE_PREFERENCES, routes, type RouteDto, type RouteStepDto } from '@darkbeacon/shared';
import { MAP_ID, meFixture } from '../../test/fixtures';
import { installFlowMocks, renderWithProviders, setupMockServer } from '../../test/setup';
import { ToastProvider, TooltipProvider } from '../../ui';
import { noAnsiblex, PinnedSystemsBar } from './PinnedSystemsBar';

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
  // One exit, Hek, off J100001.
  http.get(routes.routing.exits.path, () =>
    HttpResponse.json({
      mode: 'shortest',
      exits: [
        {
          kind: 'connected',
          solarSystemId: 30002053,
          name: 'Hek',
          security: 0.5,
          whClass: 7,
          classLabel: null,
          connectionId: 'c1',
          chainSystemId: 31000001,
          statics: [],
          nearest: null,
          hubs: [],
        },
      ],
    }),
  ),
  http.get(routes.routing.route.path, ({ request }) => {
    const url = new URL(request.url);
    const gates = ['chain', 'thera', 'bridges'].every((k) => url.searchParams.get(k) === 'false');
    asked.push(`${url.searchParams.get('from')}>${url.searchParams.get('to')}${gates ? ' gates' : ''}`);
    return HttpResponse.json({
      from: 31000001,
      to: TURNUR,
      mode: 'shortest',
      // Longer without the bridges.
      jumps: url.searchParams.get('bridges') === 'false' ? 5 : 2,
      steps:
        url.searchParams.get('from') === '30002053'
          ? [step(30002053, 'Hek', { via: 'start' }), step(TURNUR, 'Turnur', { edge: 'eve-scout' })]
          : [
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
    await waitFor(() => expect(chip.textContent).toBe('Turnur2 j5'));
    expect(asked).toContain(`31000001>${TURNUR}`);
    await userEvent.click(chip);
    // Jumps from each exit as the autopilot flies: stargates only (no bridges, holes or chain).
    const exits = await screen.findByRole('region', { name: 'Jumps to Turnur from each exit' });
    await waitFor(() =>
      expect(
        within(exits)
          .getAllByRole('listitem')
          .map((r) => r.textContent),
      ).toEqual(['0.5 Hek5 j']),
    );
    expect(asked).toContain(`30002053>${TURNUR} gates`);
    expect(screen.getByRole('button', { name: 'Unpin Turnur' })).toBeTruthy();
    expect(within(bar).getByRole('button', { name: /^Pin a system/ })).toBeTruthy();
  });
});

describe('jumps without bridges', () => {
  it('says the jumps without bridges only when they differ', () => {
    expect(noAnsiblex(14, 9)).toBe('14');
    expect(noAnsiblex(9, 9)).toBeNull();
    expect(noAnsiblex(undefined, 9)).toBeNull();
    expect(noAnsiblex(null, 9)).toBe('–');
  });
});
