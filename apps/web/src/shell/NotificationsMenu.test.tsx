// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';
import {
  routes,
  type MapDto,
  type MapSummaryDto,
  type NotificationDto,
  type NotificationsDto,
} from '@darkbeacon/shared';
import { mapsKey } from '../lib/session-keys';
import { installFlowMocks, renderWithProviders, setupMockServer } from '../test/setup';
import { ToastProvider, TooltipProvider } from '../ui';
import { AlertButton } from '../map/alerts/AlertComposer';
import { OPEN_ALERT_EVENT } from '../map/alerts/api';
import { NotificationsMenu } from './NotificationsMenu';

const MAP: MapSummaryDto = { id: 'map-1', slug: 'home-chain', name: 'Home chain', role: 'member' };

const notice = (over: Partial<NotificationDto> = {}): NotificationDto => ({
  id: 'n1',
  mapId: MAP.id,
  mapName: MAP.name,
  kind: 'structure',
  severity: 'warning',
  title: 'Whatever Fab: Fuel for under 2 days',
  body: 'J164751: fuel runs out 2026.12.06 12:00 ET',
  url: '/m/home-chain',
  author: null,
  createdAt: Date.now(),
  unread: true,
  ...over,
});

// Radix measures controls with ResizeObserver, which jsdom lacks.
installFlowMocks();

let inbox: NotificationsDto = { notifications: [], unread: 0 };
let seen = 0;

setupMockServer(
  http.get(routes.notifications.list.path, () => HttpResponse.json(inbox)),
  http.post(routes.notifications.seen.path, () => {
    seen += 1;
    return new HttpResponse(null, { status: 204 });
  }),
  http.get(routes.notifications.presets.path, () => HttpResponse.json([])),
);

function open(
  path: string,
  role: MapSummaryDto['role'] = 'member',
  { pings, composer = false }: { pings?: MapDto['settings']['pings']; composer?: boolean } = {},
) {
  window.history.replaceState(null, '', path);
  const view = renderWithProviders(
    <TooltipProvider>
      <ToastProvider>
        <NotificationsMenu />
        {/* The map's top bar, with the composer the bell opens. */}
        {composer && <AlertButton mapId={MAP.id} mapName={MAP.name} systems={[]} selected={null} />}
      </ToastProvider>
    </TooltipProvider>,
  );
  act(() => {
    view.queryClient.setQueryData(mapsKey, [{ ...MAP, role }]);
    view.queryClient.setQueryData(['map', MAP.slug], {
      ...MAP,
      settings: { scopes: ['wormhole'], ...(pings ? { pings } : {}) },
    });
  });
  return view;
}

afterEach(() => {
  inbox = { notifications: [], unread: 0 };
  seen = 0;
  window.history.replaceState(null, '', '/');
});

describe('the notifications bell', () => {
  it('counts what is new, lists it, and marks it seen when the list closes', async () => {
    const user = userEvent.setup();
    inbox = { notifications: [notice()], unread: 1 };
    open('/');
    const bell = await screen.findByRole('button', { name: 'Notifications, 1 new' });
    await user.click(bell);
    expect(screen.getByText('Whatever Fab: Fuel for under 2 days')).toBeTruthy();
    expect(screen.getByText(/fuel runs out/)).toBeTruthy();
    expect(seen).toBe(0);

    await user.keyboard('{Escape}');
    await waitFor(() => expect(seen).toBe(1));
    await screen.findByRole('button', { name: 'Notifications' });
  });

  it('says so when there is nothing, and offers no alert off a map', async () => {
    const user = userEvent.setup();
    open('/');
    await user.click(await screen.findByRole('button', { name: 'Notifications' }));
    expect(await screen.findByText(/Nothing yet/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Alert everyone/ })).toBeNull();
  });

  it('lets a member open the map alert from a clear action, and closes the bell for it', async () => {
    const user = userEvent.setup();
    const opened: unknown[] = [];
    const listen = (e: Event) => opened.push((e as CustomEvent).detail);
    window.addEventListener(OPEN_ALERT_EVENT, listen);
    open('/m/home-chain');
    await user.click(await screen.findByRole('button', { name: 'Notifications' }));
    await user.click(await screen.findByRole('button', { name: 'Ping' }));
    expect(opened).toEqual([{ returnFocus: screen.getByRole('button', { name: 'Notifications' }) }]);
    await waitFor(() => expect(screen.queryByText(/Nothing yet/)).toBeNull());
    window.removeEventListener(OPEN_ALERT_EVENT, listen);
  });

  it('gives viewers the list but no alert', async () => {
    const user = userEvent.setup();
    open('/m/home-chain', 'viewer');
    await user.click(await screen.findByRole('button', { name: 'Notifications' }));
    await screen.findByText(/Nothing yet/);
    expect(screen.queryByRole('button', { name: /Alert everyone/ })).toBeNull();
  });

  it('opens the ping dialog from "Ping", keeps it open as the bell closes, and gives the focus back to the bell', async () => {
    const user = userEvent.setup();
    open('/m/home-chain', 'member', { composer: true });
    const bell = await screen.findByRole('button', { name: 'Notifications' });
    await user.click(bell);
    await user.click(await screen.findByRole('button', { name: 'Ping' }));
    const composer = await screen.findByRole('dialog', { name: 'Ping Home chain' });
    // The bell gave the focus back to nobody: the dialog keeps it, and stays.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(composer.isConnected).toBe(true);
    expect(screen.getByRole('dialog', { name: 'Ping Home chain' })).toBe(composer);
    expect(composer.contains(document.activeElement)).toBe(true);
    expect(screen.queryByRole('dialog', { name: 'Notifications' })).toBeNull();
    // Closed, the focus is back on the bell, which opened it.
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Ping Home chain' })).toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Notifications' })),
    );
  });

  it("opens the same dialog from the top bar's megaphone and gives the focus back to it", async () => {
    const user = userEvent.setup();
    open('/m/home-chain', 'member', { composer: true });
    const megaphone = await screen.findByRole('button', { name: 'Alert the map (A)' });
    await user.click(megaphone);
    expect(await screen.findByRole('dialog', { name: 'Ping Home chain' })).toBeTruthy();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Ping Home chain' })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(megaphone));
  });

  it('shares one filled look between the bell\'s "Ping" and the megaphone', async () => {
    const user = userEvent.setup();
    open('/m/home-chain', 'member', { composer: true });
    const megaphone = await screen.findByRole('button', { name: 'Alert the map (A)' });
    await user.click(screen.getByRole('button', { name: 'Notifications' }));
    const ping = await screen.findByRole('button', { name: 'Ping' });
    const inverse = [...megaphone.classList].filter((c) => /inverse/.test(c));
    expect(inverse).toHaveLength(1);
    expect(ping.classList.contains(inverse[0]!)).toBe(true);
  });

  it('offers no ping to a member when the map keeps pings for managers', async () => {
    const user = userEvent.setup();
    open('/m/home-chain', 'member', { pings: { send: 'manager' } });
    await user.click(await screen.findByRole('button', { name: 'Notifications' }));
    await screen.findByText(/Nothing yet/);
    expect(screen.queryByRole('button', { name: 'Ping' })).toBeNull();
  });

  it('shows a ping with details: the set ones in order, then who sent it and when, in EVE time', async () => {
    const user = userEvent.setup();
    const at = Date.UTC(2026, 11, 8, 13, 1);
    inbox = {
      notifications: [
        notice({
          kind: 'alert',
          severity: 'danger',
          level: 'strategic',
          title: 'Hostiles in C-J6MT',
          body: 'Cleanup crew needed.',
          author: 'conrad jacobi',
          fields: { fc: 'Sonreir', comms: 'Op 1 https://gnf.lt/dYehZh9.html', doctrine: 'Harpy fleet' },
          createdAt: at,
        }),
      ],
      unread: 1,
    };
    open('/');
    await user.click(await screen.findByRole('button', { name: 'Notifications, 1 new' }));
    const terms = await screen.findAllByRole('term');
    expect(terms.map((t) => t.textContent)).toEqual(['FC', 'Type', 'Comms', 'Doctrine']);
    expect(screen.getByRole('link', { name: 'https://gnf.lt/dYehZh9.html' }).getAttribute('href')).toBe(
      'https://gnf.lt/dYehZh9.html',
    );
    expect(screen.getByText(/Sent by conrad jacobi/).textContent).toMatch(
      /Sent by conrad jacobi · .*13:01 EVE/,
    );
    // The item still leads to its map.
    expect(screen.getByRole('link', { name: 'Hostiles in C-J6MT' }).getAttribute('href')).toBe(
      '/m/home-chain',
    );
  });
});
