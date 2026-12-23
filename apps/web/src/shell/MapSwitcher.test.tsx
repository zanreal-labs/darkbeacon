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
import { Toaster, TooltipProvider } from '../ui';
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
  map('h2', 'Pochven', 'hub'),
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

function render(me: MeDto) {
  const view = renderWithProviders(
    <TooltipProvider>
      <MapSwitcher slug="home-chain" />
      <Toaster />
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
const rows = () =>
  within(screen.getByRole('listbox', { name: 'Maps' }))
    .getAllByRole('option')
    .map((o) => o.textContent);

describe('the map switcher', () => {
  it("shows the map's name as text and a chevrons button; no star in the bar", async () => {
    render(withAccount({ defaultMapId: 'm1' }));
    const name = await screen.findByRole('button', { name: 'Map: Home chain' });
    expect(name.textContent).toBe('Home chain');
    expect(screen.getByRole('button', { name: 'Switch map' })).toBeTruthy();
    expect(screen.queryByLabelText(/default map/i)).toBeNull();
  });

  it('opens on the name with the search focused: recent maps, hubs, then the actions', async () => {
    const user = userEvent.setup();
    render(withAccount({ recentMapIds: ['m2', 'm1'], defaultMapId: 'm2' }));
    await user.click(await screen.findByRole('button', { name: 'Map: Home chain' }));
    const search = await screen.findByRole('combobox', { name: 'Find a map' });
    expect(document.activeElement).toBe(search);
    expect(search.getAttribute('placeholder')).toBe('Maps');
    expect(screen.getByText('Esc')).toBeTruthy();
    expect(rows()).toEqual([
      'PvP roams',
      'Home chain',
      'Alliance chain',
      'TheraEVE-Scout',
      'Pochven',
      'Open this map first',
      'Map settings',
      'All maps',
      'New map',
    ]);
    // The current map is checked on the right.
    expect(
      within(screen.getByRole('option', { name: /Home chain/ })).getByLabelText('Open now'),
    ).toBeTruthy();
  });

  it('filters every map by what is typed and opens one with the arrows and Enter; Esc closes', async () => {
    const user = userEvent.setup();
    const router = useRouter();
    vi.mocked(router.push).mockClear();
    render(withAccount({ recentMapIds: [] }));
    await user.click(screen.getByRole('button', { name: 'Switch map' }));
    await user.keyboard('chain');
    expect(rows()).toEqual(['Alliance chain', 'Home chain']);
    await user.keyboard('{ArrowDown}{ArrowUp}{Enter}');
    expect(router.push).toHaveBeenCalledWith('/m/alliance-chain');
    expect(screen.queryByRole('listbox')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Switch map' }));
    await screen.findByRole('listbox');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
  });

  it('keeps the star as an action: Open this map first sets the default map', async () => {
    const user = userEvent.setup();
    defaults.length = 0;
    render(withAccount({ recentMapIds: [] }));
    await user.click(screen.getByRole('button', { name: 'Switch map' }));
    await user.click(await screen.findByRole('option', { name: 'Open this map first' }));
    await waitFor(() => expect(defaults).toEqual(['m1']));
  });
});
