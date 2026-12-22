// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { routes, type EvictionsDto, type UniverseSystemDto } from '@darkbeacon/shared';
import { installFlowMocks, renderWithProviders, setupMockServer } from '../../test/setup';
import { TooltipProvider } from '../../ui';
import { chainUniverse } from '../checks/chainFixture';
import { useShowPlaceMap } from '../alerts/pingPlaces';
import { systemFixture } from '../../test/fixtures';
import { EvictionsSheet } from './EvictionsSheet';

installFlowMocks();

const HOLE = 31000767;
const OURS = 31001924;
const HOUR = 3_600_000;
const eviction = (
  solarSystemId: number,
  hours: number,
  ongoing: boolean,
): EvictionsDto['evictions'][number] => ({
  kind: 'eviction',
  solarSystemId,
  since: Date.now() - (hours + 5) * HOUR,
  lastAt: Date.now() - hours * HOUR,
  kills: 5,
  pilots: 30,
  structures: 2,
  value: 6e9,
  gate: null,
  groups: [{ kind: 'alliance', entity: { id: 99000002, name: 'Hole Control', ticker: 'HOLE' }, pilots: 30 }],
  ongoing,
});

let evictions: EvictionsDto['evictions'] = [];
setupMockServer(
  http.get(routes.intel.evictions.path, () => HttpResponse.json({ evictions, live: true })),
  http.get('*/api/universe/systems/:id', ({ params }) =>
    HttpResponse.json({
      ...[...chainUniverse.values()][0]!,
      id: Number(params.id),
      name: `J${params.id}`,
      whClass: 5,
      security: -1,
    } satisfies UniverseSystemDto),
  ),
);

const placeMap = {
  systems: [systemFixture(OURS)],
  connections: [],
  systemLabels: [],
  nameOf: () => undefined,
  bookmarkOf: () => undefined,
};

function Sheet(props: { onOpenChange(open: boolean): void; onSelectSystem(id: number): void }) {
  useShowPlaceMap('m1', placeMap as never);
  return <EvictionsSheet mapId="m1" open {...props} />;
}

const show = () => {
  const onOpenChange = vi.fn();
  const onSelectSystem = vi.fn();
  renderWithProviders(
    <TooltipProvider>
      <Sheet onOpenChange={onOpenChange} onSelectSystem={onSelectSystem} />
    </TooltipProvider>,
  );
  return { onOpenChange, onSelectSystem };
};

beforeEach(() => {
  evictions = [];
});

it('lists the live evictions apart from the recent ones, and shows one on the map', async () => {
  evictions = [eviction(OURS, 1, true), eviction(HOLE, 30, false)];
  const { onOpenChange, onSelectSystem } = show();
  const live = await screen.findByRole('region', { name: 'Live' });
  expect(await within(live).findByText(`J${OURS}`)).toBeTruthy();
  expect(live.textContent).toContain('2 structures and 5 ships lost, 6.0b ISK');
  expect(live.textContent).toContain('[HOLE]');
  expect(live.textContent).toContain('1h ago');
  const recent = screen.getByRole('region', { name: 'Recent' });
  expect(within(recent).getByRole('link', { name: 'zKillboard' }).getAttribute('href')).toContain(
    String(HOLE),
  );
  await userEvent.setup().click(within(live).getByRole('button', { name: 'Show on the map' }));
  expect(onOpenChange).toHaveBeenCalledWith(false);
  expect(onSelectSystem).toHaveBeenCalledWith(OURS);
});

it('shows ten recent ones and the rest on request, or says there are none', async () => {
  evictions = Array.from({ length: 13 }, (_, i) => eviction(HOLE + i, 20 + i, false));
  show();
  const recent = await screen.findByRole('region', { name: 'Recent' });
  expect(within(recent).getAllByRole('listitem')).toHaveLength(10);
  await userEvent.setup().click(within(recent).getByRole('button', { name: 'Show more' }));
  expect(within(recent).getAllByRole('listitem')).toHaveLength(13);
});

it('says when there are none', async () => {
  show();
  expect(await screen.findByText('No evictions in the last two weeks')).toBeTruthy();
});
