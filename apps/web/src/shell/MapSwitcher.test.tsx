// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';
import { useRouter } from 'next/navigation';
import { routes, type MapSummaryDto, type MeDto } from '@darkbeacon/shared';
import { mapsKey, meKey } from '../lib/session-keys';
import { meFixture } from '../test/fixtures';
import { installFlowMocks, renderWithProviders, setupMockServer } from '../test/setup';
import { ToastProvider, TooltipProvider } from '../ui';
import { MapSwitcher } from './MapSwitcher';

installFlowMocks();

const map = (id: string, name: string, kind: MapSummaryDto['kind'] = 'standard'): MapSummaryDto => ({
  id,
  slug: name.toLowerCase().replaceAll(' ', '-'),
  name,
  description: '',
  kind,
  role: 'admin',
});
const MAPS = [
  map('m1', 'Home chain'),
  map('m2', 'PvP roams'),
  map('m3', 'Alliance chain'),
  map('h1', 'Thera', 'hub'),
];
const defaults: string[] = [];
setupMockServer(
  http.get(routes.maps.list.path, () => HttpResponse.json(MAPS)),
  http.put(routes.accounts.setDefaultMap.path, async ({ request }) => {
    const { mapId } = (await request.json()) as { mapId: string | null };
    defaults.push(String(mapId));
    return HttpResponse.json(meFixture());
  }),
);

function open(me: MeDto) {
  const view = renderWithProviders(
    <TooltipProvider>
      <ToastProvider>
        <MapSwitcher slug="home-chain" />
      </ToastProvider>
    </TooltipProvider>,
  );
  act(() => {
    view.queryClient.setQueryData(mapsKey, MAPS);
    view.queryClient.setQueryData(meKey, me);
  });
  return view;
}

const withAccount = (account: Partial<MeDto['account']>): MeDto => {
  const me = meFixture();
  return { ...me, account: { ...me.account, ...account } };
};

describe('the map switcher', () => {
  it('lists the maps opened recently, the hub maps and the actions, the current one checked', async () => {
    const user = userEvent.setup();
    open(withAccount({ recentMapIds: ['m2', 'm1'], defaultMapId: 'm2' }));
    const field = screen.getByRole('combobox', { name: 'Map: Home chain. Switch map' });
    expect(field.getAttribute('placeholder')).toBe('Home chain');
    await user.click(field);
    const list = await screen.findByRole('listbox');
    expect(
      within(list)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual([
      'PvP roams',
      'Home chain',
      'Alliance chain',
      'TheraEVE-Scout',
      'Open this map first',
      'Map settings',
      'All maps',
      'New map',
    ]);
  });

  it('filters every map by what is typed and opens one with the arrows and Enter', async () => {
    const user = userEvent.setup();
    const router = useRouter();
    vi.mocked(router.push).mockClear();
    open(withAccount({ recentMapIds: [] }));
    const field = screen.getByRole('combobox', { name: /Switch map/ });
    await user.click(field);
    await user.type(field, 'chain');
    const list = await screen.findByRole('listbox');
    await waitFor(() =>
      expect(
        within(list)
          .getAllByRole('option')
          .map((o) => o.textContent),
      ).toEqual(['Alliance chain', 'Home chain']),
    );
    await user.keyboard('{Enter}');
    expect(router.push).toHaveBeenCalledWith('/m/alliance-chain');
  });

  it('keeps the star: Open this map first sets the default map', async () => {
    const user = userEvent.setup();
    defaults.length = 0;
    open(withAccount({ recentMapIds: [] }));
    const field = screen.getByRole('combobox', { name: /Switch map/ });
    await user.click(field);
    await user.type(field, 'first');
    await user.click(await screen.findByRole('option', { name: 'Open this map first' }));
    await waitFor(() => expect(defaults).toEqual(['m1']));
  });
});
