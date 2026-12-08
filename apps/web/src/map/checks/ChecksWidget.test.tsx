// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';
import { buildPath, routes, type MapPreferencesDto, type SiteCheckDto } from '@darkbeacon/shared';
import { MAP_ID } from '../../test/fixtures';
import { installFlowMocks, renderWithProviders, setupMockServer } from '../../test/setup';
import { ToastProvider, TooltipProvider } from '../../ui';
import { emptyMapState, type MapState } from '../mapState';
import {
  CHAIN_LABELS,
  chainConnections,
  chainSignatures,
  chainSystems,
  chainUniverse,
  STORED_CHECK,
} from './chainFixture';
import { ChecksWidget } from './ChecksWidget';
import { useSiteChecks } from './useSiteChecks';

installFlowMocks();
Element.prototype.scrollIntoView ??= () => {};
Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.releasePointerCapture ??= () => {};

let stored: SiteCheckDto[] = [];
const patches: Array<{ siteChecks?: SiteCheckDto[] }> = [];
const preferences = (): MapPreferencesDto => ({
  viewport: null,
  bookmarkTemplate: null,
  bookmarkOrder: null,
  homeSystemId: null,
  siteChecks: stored,
  updatedAt: 1,
});

setupMockServer(
  http.get(buildPath(routes.maps.getPreferences.path, { mapId: MAP_ID }), () =>
    HttpResponse.json(preferences()),
  ),
  http.patch(buildPath(routes.maps.updatePreferences.path, { mapId: MAP_ID }), async ({ request }) => {
    const body = (await request.json()) as { siteChecks?: SiteCheckDto[] };
    patches.push(body);
    // As the server on the old code would: stored as sent.
    if (body.siteChecks) stored = body.siteChecks;
    return HttpResponse.json(preferences());
  }),
);

beforeEach(() => {
  window.localStorage.clear();
  stored = [STORED_CHECK];
  patches.length = 0;
});

const state: MapState = {
  ...emptyMapState(),
  systems: new Map(chainSystems),
  connections: new Map(chainConnections.map((c) => [c.id, c])),
  signatures: new Map(chainSignatures.map((s) => [s.id, s])),
};

function Harness() {
  const checks = useSiteChecks({ mapId: MAP_ID, state, intel: [] });
  return (
    <ChecksWidget checks={checks} state={state} universe={chainUniverse} systemLabels={CHAIN_LABELS} loaded />
  );
}

const renderChecks = () =>
  renderWithProviders(
    <ToastProvider>
      <TooltipProvider>
        <Harness />
      </TooltipProvider>
    </ToastProvider>,
  );

describe('Site checks window on the reported chain', () => {
  it('counts the stored "Gas site" check as gas within 3 jumps: both sites one hole out', async () => {
    renderChecks();
    const block = await screen.findByRole('region', { name: 'Gas within 3 jumps' });
    expect(within(block).getByText('2 at 1 jump via WH3')).toBeTruthy();
    expect(within(block).getByRole('button', { name: /J154642/, pressed: false }).textContent).toContain(
      '1j via WH3',
    );
    expect(within(block).queryByText('None in reach on the map.')).toBeNull();
  });

  it('opens a new check with the category chosen and the name empty, and saves it with no name', async () => {
    const user = userEvent.setup();
    renderChecks();
    await screen.findByRole('region', { name: 'Gas within 3 jumps' });
    await user.click(screen.getByRole('button', { name: 'Add a check' }));
    const form = screen.getByRole('form', { name: 'New check' });
    const name = within(form).getByLabelText(/Only sites named/);
    expect((name as HTMLInputElement).value).toBe('');
    expect(name.getAttribute('placeholder')).toBe('Every gas site');
    expect(name.getAttribute('autocomplete')).toBe('off');
    await user.click(within(form).getByRole('button', { name: 'Add check' }));
    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]!.siteChecks!.at(-1)).toMatchObject({ group: 'gas', name: null, maxJumps: 1 });
  });

  it('says a category typed as the name is one, and saves it as no name', async () => {
    const user = userEvent.setup();
    renderChecks();
    await screen.findByRole('region', { name: 'Gas within 3 jumps' });
    await user.click(screen.getByRole('button', { name: 'Add a check' }));
    const form = screen.getByRole('form', { name: 'New check' });
    await user.type(within(form).getByLabelText(/Only sites named/), 'Gas site');
    expect(
      within(form).getByText('"Gas site" is a category, not a site\'s name: this counts every gas site.'),
    ).toBeTruthy();
    await user.click(within(form).getByRole('button', { name: 'Add check' }));
    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]!.siteChecks!.at(-1)).toMatchObject({ group: 'gas', name: null });
  });

  it('offers the names on the map, warns of one no site has, and says what the check misses', async () => {
    const user = userEvent.setup();
    renderChecks();
    await screen.findByRole('region', { name: 'Gas within 3 jumps' });
    await user.click(screen.getByRole('button', { name: 'Edit check' }));
    const form = screen.getByRole('form', { name: 'Edit check' });
    const name = within(form).getByLabelText(/Only sites named/) as HTMLInputElement;
    // The stored "Gas site" is no name: the field is empty.
    expect(name.value).toBe('');
    const list = document.getElementById(name.getAttribute('list')!)!;
    expect([...list.querySelectorAll('option')].map((o) => o.value)).toEqual([
      'Barren Perimeter Reservoir',
      'Sizeable Perimeter Reservoir',
    ]);
    await user.type(name, 'Vast');
    expect(within(form).getByText('No gas site on the map has "Vast" in its name yet.')).toBeTruthy();
    await user.click(within(form).getByRole('button', { name: 'Save' }));
    const block = await screen.findByRole('region', { name: 'Gas named "Vast" within 3 jumps' });
    expect(within(block).getByText('2 gas sites in reach, none named "Vast".')).toBeTruthy();
    expect(patches.at(-1)!.siteChecks).toEqual([{ ...STORED_CHECK, name: 'Vast' }]);
  });
});
