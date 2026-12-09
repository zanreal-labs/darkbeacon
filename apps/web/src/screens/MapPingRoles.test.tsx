// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';
import { buildPath, routes, type MapDto, type MapFcDto, type UpdateMapRequest } from '@darkbeacon/shared';
import { installFlowMocks, renderWithProviders, setupMockServer } from '../test/setup';
import { Toaster, TooltipProvider } from '../ui';
import { MapFcsRow, MapPingRoles } from './MapPingRoles';

// Radix measures, scrolls and captures the pointer in selects, which jsdom cannot.
installFlowMocks();
Element.prototype.scrollIntoView ??= () => {};
Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.releasePointerCapture ??= () => {};

const MAP = {
  id: 'map-1',
  slug: 'home-chain',
  name: 'Home chain',
  ownerAccountId: 'a1',
  settings: { scopes: ['wormhole'] },
  labels: [],
  systemLabels: [],
  createdAt: 1,
  updatedAt: 1,
} as MapDto;

let patches: UpdateMapRequest[] = [];
let fcs: MapFcDto[] = [];
let removedFcs: string[] = [];

setupMockServer(
  http.patch(buildPath(routes.maps.update.path, { mapId: MAP.id }), async ({ request }) => {
    const body = (await request.json()) as UpdateMapRequest;
    patches.push(body);
    return HttpResponse.json({ ...MAP, settings: { ...MAP.settings, ...body.settings } });
  }),
  http.get(routes.notifications.fcs.path, () => HttpResponse.json(fcs)),
  http.delete(routes.notifications.removeFc.path, ({ params }) => {
    removedFcs.push(`${String(params.subjectKind)}/${String(params.subjectId)}`);
    fcs = fcs.filter((f) => `${f.subjectKind}/${f.subjectId}` !== removedFcs.at(-1));
    return new HttpResponse(null, { status: 204 });
  }),
);

afterEach(() => {
  patches = [];
  fcs = [];
  removedFcs = [];
});

const show = (map: MapDto) =>
  renderWithProviders(
    <TooltipProvider>
      <ul>
        <MapPingRoles map={map} />
      </ul>
      <Toaster />
    </TooltipProvider>,
  );

describe('who can ping, in map settings', () => {
  it('shows every member by default and saves a stricter choice for the map', async () => {
    const user = userEvent.setup();
    show(MAP);
    const send = screen.getByRole('combobox', { name: 'Who can ping' });
    expect(send.textContent).toBe('Members and up');
    expect(screen.getByRole('combobox', { name: 'Who can send strategic pings' }).textContent).toBe(
      'Same as pings',
    );
    await user.click(send);
    await user.click(await screen.findByRole('option', { name: 'Managers and up' }));
    await waitFor(() => expect(patches).toEqual([{ settings: { pings: { send: 'manager' } } }]));
  });

  it('loads what the map has, and offers only stricter roles for strategic pings', async () => {
    const user = userEvent.setup();
    show({ ...MAP, settings: { ...MAP.settings, pings: { send: 'manager', strategic: 'admin' } } });
    expect(screen.getByRole('combobox', { name: 'Who can ping' }).textContent).toBe('Managers and up');
    const strategic = screen.getByRole('combobox', { name: 'Who can send strategic pings' });
    expect(strategic.textContent).toBe('Admins only');
    await user.click(strategic);
    expect((await screen.findAllByRole('option')).map((o) => o.textContent)).toEqual([
      'Same as pings',
      'FCs and admins',
      'Admins only',
    ]);
    await user.click(screen.getByRole('option', { name: 'Same as pings' }));
    await waitFor(() => expect(patches).toEqual([{ settings: { pings: { send: 'manager' } } }]));
  });

  it('offers "FCs and admins"', async () => {
    const user = userEvent.setup();
    show(MAP);
    await user.click(screen.getByRole('combobox', { name: 'Who can ping' }));
    await user.click(await screen.findByRole('option', { name: 'FCs and admins' }));
    await waitFor(() => expect(patches).toEqual([{ settings: { pings: { send: 'fc' } } }]));
  });
});

describe("the map's FCs, in map settings", () => {
  it('lists them and takes one off', async () => {
    const user = userEvent.setup();
    fcs = [
      { mapId: MAP.id, subjectKind: 'character', subjectId: '2112', name: 'Sonreir', addedAt: 1 },
      { mapId: MAP.id, subjectKind: 'account', subjectId: 'a9', name: 'Asha', addedAt: 1 },
    ];
    renderWithProviders(
      <TooltipProvider>
        <ul>
          <MapFcsRow map={MAP} />
        </ul>
        <Toaster />
      </TooltipProvider>,
    );
    const list = await screen.findByRole('list', { name: 'FCs' });
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual([expect.stringMatching(/Sonreir$/), expect.stringMatching(/Asha$/)]);
    // A character FC shows its CCP portrait; a person, their initials.
    expect(within(list).getAllByRole('listitem')[0]!.querySelector('img')?.getAttribute('src')).toBe(
      'https://images.evetech.net/characters/2112/portrait?size=64',
    );
    await user.click(screen.getByRole('button', { name: 'Remove Sonreir from the FCs' }));
    await waitFor(() => expect(removedFcs).toEqual(['character/2112']));
    // Adding one opens a dialog, whose button waits for someone to be picked.
    await user.click(screen.getByRole('button', { name: 'Add FC' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add an FC' });
    expect((within(dialog).getByRole('button', { name: 'Add FC' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
