// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';
import { buildPath, routes, type MapPreferencesDto, type SiteCheckDto } from '@darkbeacon/shared';
import { MAP_ID } from '../../test/fixtures';
import { installFlowMocks, renderWithProviders, setupMockServer } from '../../test/setup';
import { Toaster, TooltipProvider } from '../../ui';
import { emptyMapState, type MapState } from '../mapState';
import {
  chainConnections,
  chainSignatures,
  chainSystems,
  chainUniverse,
  HOME,
  J154642,
  STORED_CHECK,
} from './chainFixture';
import { ChecksDialog, parseJumps } from './ChecksDialog';
import { siteMarks, withSites } from './sitesTag';
import { openSiteChecks, useSiteChecks } from './useSiteChecks';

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

/** The dialog, opened as the map's menu or a signature's "Tracked" opens it; the Sites tags' text. */
function Harness({ map = state }: { map?: MapState }) {
  const checks = useSiteChecks({ mapId: MAP_ID, state: map, intel: [] });
  return (
    <>
      <button type="button" onClick={openSiteChecks}>
        Open site checks
      </button>
      <output data-testid="marks">{JSON.stringify([...siteMarks(checks.results)])}</output>
      <ChecksDialog checks={checks} state={map} universe={chainUniverse} loaded />
    </>
  );
}

const renderChecks = async (map?: MapState) => {
  const view = renderWithProviders(
    <>
      <TooltipProvider>
        <Harness map={map} />
      </TooltipProvider>
      <Toaster />
    </>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Open site checks' }));
  await screen.findByRole('dialog', { name: 'Site alerts' });
  return view;
};
const marks = () => new Map(JSON.parse(screen.getByTestId('marks').textContent!) as [number, string][]);

describe('Site checks dialog on the reported chain', () => {
  it('counts the stored "Gas site" check as gas within 3 jumps; the sites show as the Sites tag', async () => {
    await renderChecks();
    const block = await screen.findByRole('region', { name: 'Gas within 3 jumps' });
    // One line per check: what, how far, the count, the editor; the systems are on the map.
    const head = block.querySelector('header')!;
    expect(head.textContent).toBe('Gas within 3 jumps2');
    expect(within(head).getByRole('button', { name: 'Edit check' })).toBeTruthy();
    expect(within(block).queryByRole('listitem')).toBeNull();
    expect([...marks()]).toEqual([
      [J154642, 'Gas within 3 jumps: 2 sites (Sizeable Perimeter Reservoir, Barren Perimeter Reservoir)'],
    ]);
    // On the node: the map's Sites tag, its tooltip saying which check and which sites.
    const tags = withSites([], marks().get(J154642), []);
    expect(tags.map((t) => [t.name, t.description])).toEqual([['Sites', marks().get(J154642)]]);
    expect(withSites([], marks().get(HOME), [])).toEqual([]);
  });

  it('never counts or shows sites behind a closed connection', async () => {
    const closed: MapState = {
      ...state,
      connections: new Map(
        [...state.connections].map(([id, c]) => [
          id,
          id === 'home-wh3'
            ? { ...c, timeStatus: 'eol', lifetime: { mark: 'expired', at: Date.now() - 60_000 } }
            : c,
        ]),
      ),
    };
    await renderChecks(closed);
    const block = await screen.findByRole('region', { name: 'Gas within 3 jumps' });
    expect(block.querySelector('header')!.textContent).toBe('Gas within 3 jumps0');
    expect(within(block).getByText('None in reach on the map.')).toBeTruthy();
    expect(marks().size).toBe(0);
  });

  it('opens a new check with the category chosen and the name empty, and saves it with no name', async () => {
    const user = userEvent.setup();
    await renderChecks();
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

  it('takes the jumps typed in the editor, digits only, with the number pad', async () => {
    const user = userEvent.setup();
    await renderChecks();
    await screen.findByRole('region', { name: 'Gas within 3 jumps' });
    await user.click(screen.getByRole('button', { name: 'Add a check' }));
    const form = screen.getByRole('form', { name: 'New check' });
    const jumps = within(form).getByLabelText('Jumps') as HTMLInputElement;
    expect(jumps.getAttribute('inputmode')).toBe('numeric');
    expect(jumps.value).toBe('1');
    await user.clear(jumps);
    await user.type(jumps, '1x2');
    expect(jumps.value).toBe('12');
    await user.click(within(form).getByRole('button', { name: 'Add check' }));
    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]!.siteChecks!.at(-1)).toMatchObject({ group: 'gas', maxJumps: 12 });
  });

  it('says a category typed as the name is one, and saves it as no name', async () => {
    const user = userEvent.setup();
    await renderChecks();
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
    await renderChecks();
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

describe('Site checks in one tap', () => {
  it('adds gas within 3 jumps with one tap from the empty window, and offers it no more', async () => {
    const user = userEvent.setup();
    stored = [];
    await renderChecks();
    expect(await screen.findByText('Nothing you track yet.')).toBeTruthy();
    const quick = screen.getByRole('group', { name: 'Quick add' });
    expect(
      within(quick)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Gas', 'Relic', 'Data', 'Combat']);
    await user.click(within(quick).getByRole('button', { name: 'Track gas within 3 jumps' }));
    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]!.siteChecks).toEqual([
      { id: expect.any(String) as string, group: 'gas', name: null, maxJumps: 3 },
    ]);
    await screen.findByRole('region', { name: 'Gas within 3 jumps' });
    const row = screen.getByRole('group', { name: 'Quick add' });
    expect(within(row).queryByRole('button', { name: /gas/i })).toBeNull();
    expect(within(row).getByRole('button', { name: 'Track relic within 3 jumps' })).toBeTruthy();
  });

  it('does not offer a category already counted, and adds the others next to it', async () => {
    const user = userEvent.setup();
    await renderChecks();
    await screen.findByRole('region', { name: 'Gas within 3 jumps' });
    const row = screen.getByRole('group', { name: 'Quick add' });
    expect(within(row).queryByRole('button', { name: /gas/i })).toBeNull();
    await user.click(within(row).getByRole('button', { name: 'Track data within 3 jumps' }));
    await waitFor(() => expect(patches).toHaveLength(1));
    // The stored "Gas site" check goes back as meant: gas, no name.
    expect(patches[0]!.siteChecks).toEqual([
      { ...STORED_CHECK, name: null },
      { id: expect.any(String) as string, group: 'data', name: null, maxJumps: 3 },
    ]);
  });

  it('changes the jumps in the editor, where they are typed under "Jumps"', async () => {
    const user = userEvent.setup();
    await renderChecks();
    const block = await screen.findByRole('region', { name: 'Gas within 3 jumps' });
    expect(screen.queryByLabelText(/Jumps from home for/)).toBeNull();
    await user.click(within(block).getByRole('button', { name: 'Edit check' }));
    const form = screen.getByRole('form', { name: 'Edit check' });
    const jumps = within(form).getByLabelText('Jumps') as HTMLInputElement;
    expect(jumps.value).toBe('3');
    await user.clear(jumps);
    await user.type(jumps, '5');
    await user.click(within(form).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]!.siteChecks).toEqual([{ ...STORED_CHECK, name: null, maxJumps: 5 }]);
    await screen.findByRole('region', { name: 'Gas within 5 jumps' });
  });

  it('reads typed jumps as digits from 0 to 30', () => {
    expect(parseJumps('0')).toBe(0);
    expect(parseJumps(' 7 ')).toBe(7);
    expect(parseJumps('45')).toBe(30);
    expect(parseJumps('')).toBeNull();
    expect(parseJumps('-1')).toBeNull();
    expect(parseJumps('2.5')).toBeNull();
  });
});
