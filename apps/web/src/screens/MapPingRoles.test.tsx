// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';
import { buildPath, routes, type MapDto, type UpdateMapRequest } from '@darkbeacon/shared';
import { installFlowMocks, renderWithProviders, setupMockServer } from '../test/setup';
import { ToastProvider, TooltipProvider } from '../ui';
import { MapPingRoles } from './MapPingRoles';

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

setupMockServer(
  http.patch(buildPath(routes.maps.update.path, { mapId: MAP.id }), async ({ request }) => {
    const body = (await request.json()) as UpdateMapRequest;
    patches.push(body);
    return HttpResponse.json({ ...MAP, settings: { ...MAP.settings, ...body.settings } });
  }),
);

afterEach(() => {
  patches = [];
});

const show = (map: MapDto) =>
  renderWithProviders(
    <TooltipProvider>
      <ToastProvider>
        <MapPingRoles map={map} />
      </ToastProvider>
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
      'Admins only',
    ]);
    await user.click(screen.getByRole('option', { name: 'Same as pings' }));
    await waitFor(() => expect(patches).toEqual([{ settings: { pings: { send: 'manager' } } }]));
  });
});
