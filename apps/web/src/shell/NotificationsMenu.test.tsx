// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';
import { routes, type MapSummaryDto, type NotificationDto, type NotificationsDto } from '@darkbeacon/shared';
import { mapsKey } from '../lib/session-keys';
import { renderWithProviders, setupMockServer } from '../test/setup';
import { ToastProvider, TooltipProvider } from '../ui';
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

let inbox: NotificationsDto = { notifications: [], unread: 0 };
let seen = 0;
let sent: unknown[] = [];

setupMockServer(
  http.get(routes.notifications.list.path, () => HttpResponse.json(inbox)),
  http.post(routes.notifications.seen.path, () => {
    seen += 1;
    return new HttpResponse(null, { status: 204 });
  }),
  http.post(routes.notifications.send.path, async ({ request, params }) => {
    const json = (await request.json()) as { title: string; body: string; severity: string };
    sent.push({ mapId: params.mapId, ...json });
    return HttpResponse.json(notice({ id: 'n2', kind: 'alert', title: json.title, author: 'Ayla Vex' }));
  }),
);

function open(path: string, role: MapSummaryDto['role'] = 'member') {
  window.history.replaceState(null, '', path);
  const view = renderWithProviders(
    <TooltipProvider>
      <ToastProvider>
        <NotificationsMenu />
      </ToastProvider>
    </TooltipProvider>,
  );
  act(() => void view.queryClient.setQueryData(mapsKey, [{ ...MAP, role }]));
  return view;
}

afterEach(() => {
  inbox = { notifications: [], unread: 0 };
  seen = 0;
  sent = [];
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

  it('lets a member alert everyone on the open map', async () => {
    const user = userEvent.setup();
    open('/m/home-chain');
    await user.click(await screen.findByRole('button', { name: 'Notifications' }));
    await user.click(await screen.findByRole('button', { name: 'Alert everyone on Home chain' }));
    await user.type(screen.getByPlaceholderText('Hostiles in home, Loki fleet'), 'Lokis in home');
    await user.type(screen.getByRole('textbox', { name: /Details/ }), 'dock up');
    await user.click(screen.getByRole('button', { name: 'Send alert' }));
    await waitFor(() =>
      expect(sent).toEqual([{ mapId: MAP.id, title: 'Lokis in home', body: 'dock up', severity: 'danger' }]),
    );
    expect(await screen.findByText('Alert sent')).toBeTruthy();
  });

  it('gives viewers the list but no alert', async () => {
    const user = userEvent.setup();
    open('/m/home-chain', 'viewer');
    await user.click(await screen.findByRole('button', { name: 'Notifications' }));
    await screen.findByText(/Nothing yet/);
    expect(screen.queryByRole('button', { name: /Alert everyone/ })).toBeNull();
  });
});
