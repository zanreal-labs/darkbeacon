// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';
import { toast } from 'sonner';
import {
  routes,
  type MapDto,
  type MapSummaryDto,
  type NotificationDto,
  type NotificationsDto,
} from '@darkbeacon/shared';
import { mapsKey, meKey } from '../lib/session-keys';
import { eventMessage } from '../test/fixtures';
import { FakeSocket, installFlowMocks, renderWithProviders, setupMockServer } from '../test/setup';
import { Toaster, TooltipProvider } from '../ui';
import { AlertButton } from '../map/alerts/AlertComposer';
import { PingBanners } from '../map/alerts/PingBanners';
import { rememberSent } from '../map/alerts/usePingNow';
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
// Toasts follow a swipe with pointer capture, which jsdom lacks.
Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.releasePointerCapture ??= () => {};

let inbox: NotificationsDto = { notifications: [], unread: 0 };
let seen = 0;
let dismissed: string[][] = [];
let restored: string[][] = [];
const retracted: string[] = [];

setupMockServer(
  // As the server: what this account acknowledged or cleared is left out, on every load.
  http.get(routes.notifications.list.path, () => {
    const gone = new Set(dismissed.flat());
    const notifications = inbox.notifications.filter((n) => !gone.has(n.id));
    return HttpResponse.json({ notifications, unread: notifications.filter((n) => n.unread).length });
  }),
  http.post(routes.notifications.seen.path, () => {
    seen += 1;
    return new HttpResponse(null, { status: 204 });
  }),
  http.get(routes.notifications.presets.path, () => HttpResponse.json([])),
  http.post(routes.notifications.dismiss.path, async ({ request }) => {
    dismissed.push(((await request.json()) as { ids: string[] }).ids);
    return new HttpResponse(null, { status: 204 });
  }),
  http.delete(routes.notifications.retract.path, ({ params }) => {
    retracted.push(String(params.notificationId));
    return new HttpResponse(null, { status: 204 });
  }),
  http.post(routes.notifications.restore.path, async ({ request }) => {
    restored.push(((await request.json()) as { ids: string[] }).ids);
    return new HttpResponse(null, { status: 204 });
  }),
);

/** The ping cards on the map: in the pings toaster (Sonner). */
const onMap = () => [...document.querySelectorAll<HTMLElement>('[data-sonner-toaster] article')];
const mapCard = async () => {
  await waitFor(() => expect(onMap()).toHaveLength(1));
  return onMap()[0]!;
};

/** The top bar's megaphone: "Ping", with A as its shortcut. */
const findMegaphone = async () =>
  (await screen.findAllByRole('button', { name: 'Ping' })).find(
    (b) => b.getAttribute('aria-keyshortcuts') === 'A',
  )!;
/** The bell's own "Ping", inside the open bell. */
const bellPing = async () =>
  within(await screen.findByRole('dialog', { name: 'Notifications' })).findByRole('button', { name: 'Ping' });

function open(
  path: string,
  role: MapSummaryDto['role'] = 'member',
  {
    pings,
    composer = false,
    banners = false,
  }: { pings?: MapDto['settings']['pings']; composer?: boolean; banners?: boolean } = {},
) {
  window.history.replaceState(null, '', path);
  const view = renderWithProviders(
    <TooltipProvider>
      <NotificationsMenu />
      {/* The map's top bar, with the composer the bell opens. */}
      {composer && <AlertButton mapId={MAP.id} mapName={MAP.name} systems={[]} selected={null} />}
      {banners && <PingBanners mapId={MAP.id} onSelectSystem={() => {}} />}
      <Toaster />
    </TooltipProvider>,
  );
  act(() => {
    view.queryClient.setQueryData(mapsKey, [{ ...MAP, role }]);
    view.queryClient.setQueryData(meKey, { account: { id: 'acc-1', mainCharacterId: 7 }, characters: [] });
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
  dismissed = [];
  restored = [];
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

  it('shows each structure of a structure notice as a section of its own', async () => {
    const user = userEvent.setup();
    const part = (structure: string, typeId: number, days: number) => ({
      solarSystemId: 31001269,
      structure,
      trouble: 'Refuelled',
      detail: 'Fuel for 50 days',
      typeId,
      perHour: 12,
      at: Date.now() + days * 86_400_000 + 60_000,
      lead: 'Fuel runs out',
      was: null,
      severity: 'info',
    });
    const fab = part('Whatever Fab', 35835, 50);
    inbox = {
      notifications: [
        notice({
          title: 'Whatever Fab, Whatever Bay: Refuelled',
          body: 'Whatever Fab, J164751: fuel for 50 days\nWhatever Bay, J164751: fuel for 76 days',
          data: { ...fab, structures: [fab, part('Whatever Bay', 35832, 76)] },
        }),
      ],
      unread: 1,
    };
    open('/');
    await user.click(await screen.findByRole('button', { name: 'Notifications, 1 new' }));
    expect(screen.getByText('Whatever Fab')).toBeTruthy();
    expect(screen.getByText('Whatever Bay')).toBeTruthy();
    expect(screen.getByText('Refuelled, fuel runs out in 50d 0h')).toBeTruthy();
    expect(screen.getByText('Refuelled, fuel runs out in 76d 0h')).toBeTruthy();
  });

  it('says so when there is nothing, and offers no alert off a map', async () => {
    const user = userEvent.setup();
    open('/');
    await user.click(await screen.findByRole('button', { name: 'Notifications' }));
    expect(await screen.findByText(/Nothing yet/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Ping' })).toBeNull();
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
    expect(screen.queryByRole('button', { name: 'Ping' })).toBeNull();
  });

  it('opens the ping dialog from "Ping", keeps it open as the bell closes, and gives the focus back to the bell', async () => {
    const user = userEvent.setup();
    open('/m/home-chain', 'member', { composer: true });
    const bell = await screen.findByRole('button', { name: 'Notifications' });
    await user.click(bell);
    await user.click(await bellPing());
    const composer = await screen.findByRole('dialog', { name: 'Ping' });
    // The bell gave the focus back to nobody: the dialog keeps it, and stays.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(composer.isConnected).toBe(true);
    expect(screen.getByRole('dialog', { name: 'Ping' })).toBe(composer);
    expect(composer.contains(document.activeElement)).toBe(true);
    expect(screen.queryByRole('dialog', { name: 'Notifications' })).toBeNull();
    // Closed, the focus is back on the bell, which opened it.
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Ping' })).toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Notifications' })),
    );
  });

  it("opens the same dialog from the top bar's megaphone and gives the focus back to it", async () => {
    const user = userEvent.setup();
    open('/m/home-chain', 'member', { composer: true });
    const megaphone = await findMegaphone();
    await user.click(megaphone);
    expect(await screen.findByRole('dialog', { name: 'Ping' })).toBeTruthy();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Ping' })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(megaphone));
  });

  it('shares one filled look between the bell\'s "Ping" and the megaphone', async () => {
    const user = userEvent.setup();
    open('/m/home-chain', 'member', { composer: true });
    const megaphone = await findMegaphone();
    await user.click(screen.getByRole('button', { name: 'Notifications' }));
    const ping = await bellPing();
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

  it('shows a ping simply: its title, its message, only what is set a piece to a line, and who sent it', async () => {
    const user = userEvent.setup();
    const at = Date.UTC(2026, 11, 8, 13, 1);
    inbox = {
      notifications: [
        notice({
          id: 'a1',
          kind: 'alert',
          severity: 'danger',
          level: 'strategic',
          title: 'Hostiles in C-J6MT',
          body: 'Cleanup crew needed.',
          author: 'conrad jacobi',
          fields: { fc: 'Sonreir', comms: 'Op 1 https://gnf.lt/dYehZh9.html', doctrine: 'Harpy fleet' },
          createdAt: at,
        }),
        notice({
          id: 'a2',
          kind: 'alert',
          severity: 'info',
          level: 'peacetime',
          title: 'Rolling the static',
          body: '',
          author: 'Asha Naskingar',
          createdAt: at - 60_000,
        }),
      ],
      unread: 2,
    };
    open('/');
    await user.click(await screen.findByRole('button', { name: 'Notifications, 2 new' }));
    const [first, second] = screen.getAllByRole('listitem');
    // The ping card: the level in words, where and when, the title, the message, what is set, who.
    expect(within(first!).queryAllByRole('term')).toEqual([]);
    expect(first!.textContent).not.toMatch(/Type|·/);
    expect(first!.textContent).toMatch(
      /^StrategicHome chain.*13:01Hostiles in C-J6MTCleanup crew needed\.Harpy fleetOp 1 https:\/\/gnf\.lt\/dYehZh9\.htmlFC Sonreir, sent by conrad jacobiAcknowledge$/,
    );
    expect(
      within(first!).getByRole('link', { name: 'https://gnf.lt/dYehZh9.html' }).getAttribute('href'),
    ).toBe('https://gnf.lt/dYehZh9.html');
    // Every ping says who sent it, and nothing it does not have.
    expect(second!.textContent).toMatch(
      /^PeacetimeHome chain.*13:00Rolling the staticSent by Asha NaskingarAcknowledge$/,
    );
    // The item still leads to its map.
    expect(screen.getByRole('link', { name: 'Hostiles in C-J6MT' }).getAttribute('href')).toBe(
      '/m/home-chain',
    );
  });

  it('takes one notification out with its X, in one tap, and the badge counts what is left unread', async () => {
    const user = userEvent.setup();
    inbox = {
      notifications: [
        notice({ id: 'n1', title: 'Fuel low' }),
        notice({ id: 'n2', title: 'Armor timer', createdAt: Date.now() - 1000 }),
      ],
      unread: 2,
    };
    open('/');
    await user.click(await screen.findByRole('button', { name: 'Notifications, 2 new' }));
    const row = screen.getByText('Fuel low').closest('li')!;
    await user.click(within(row).getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText('Fuel low')).toBeNull();
    await waitFor(() => expect(dismissed).toEqual([['n1']]));
    expect(screen.getByRole('button', { name: 'Notifications, 1 new' })).toBeTruthy();
  });

  it('clears the whole list in one tap, with Undo', async () => {
    const user = userEvent.setup();
    inbox = {
      notifications: [notice({ id: 'n1', title: 'Fuel low' }), notice({ id: 'n2', title: 'Armor timer' })],
      unread: 2,
    };
    open('/');
    await user.click(await screen.findByRole('button', { name: 'Notifications, 2 new' }));
    await user.click(screen.getByRole('button', { name: 'Clear all' }));
    await waitFor(() => expect(dismissed).toEqual([['n1', 'n2']]));
    expect(screen.queryByText('Fuel low')).toBeNull();
    expect(await screen.findByText(/Nothing yet/)).toBeTruthy();
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(restored).toEqual([['n1', 'n2']]));
  });

  it('takes a strategic ping off the map too when it is acknowledged in the bell', async () => {
    const user = userEvent.setup();
    inbox = {
      notifications: [
        notice({
          id: 'p1',
          kind: 'alert',
          severity: 'danger',
          level: 'strategic',
          title: 'Hostiles in J130256',
          author: 'Sonreir',
          createdAt: Date.now() - 1000,
        }),
      ],
      unread: 1,
    };
    open('/m/home-chain', 'member', { banners: true });
    const banners = await mapCard();
    expect(within(banners).getByText('Hostiles in J130256')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Notifications, 1 new' }));
    const row = within(screen.getByRole('dialog', { name: 'Notifications' }))
      .getByText('Hostiles in J130256')
      .closest('li')!;
    await user.click(within(row).getByRole('button', { name: 'Acknowledge' }));
    await waitFor(() => expect(onMap()).toHaveLength(0));
    expect(dismissed).toEqual([['p1']]);
  });

  it('shows a strategic ping as one plain card on the map, with Undo in it for its sender', async () => {
    const user = userEvent.setup();
    inbox = {
      notifications: [
        notice({
          id: 'p2',
          kind: 'alert',
          severity: 'danger',
          level: 'strategic',
          title: 'Form up',
          body: 'Bring scram.',
          author: 'Z4NR34L',
          fields: { fc: 'Z4NR34L' },
          createdAt: Date.now() - 1000,
        }),
      ],
      unread: 1,
    };
    rememberSent('p2');
    open('/m/home-chain', 'member', { banners: true });
    const banners = await mapCard();
    const card = banners;
    // The level in words, the time, the title, the message and the people, nothing loud.
    expect(card.textContent).toMatch(/^Strategic\d\d:\d\dForm upBring scram\.Z4NR34L, FCUndoAcknowledge$/);
    await user.click(within(card).getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(retracted).toEqual(['p2']));
    await waitFor(() => expect(onMap()).toHaveLength(0));
  });

  describe('Acknowledge', () => {
    const strategic = () =>
      notice({
        id: 'p3',
        kind: 'alert',
        severity: 'danger',
        level: 'strategic',
        title: 'Lokis on the static',
        author: 'Z4NR34L',
        createdAt: Date.now() - 1000,
      });

    it('on the map takes the ping out of the bell and the unread count', async () => {
      const user = userEvent.setup();
      inbox = { notifications: [strategic(), notice({ id: 'n1', title: 'Fuel low' })], unread: 2 };
      open('/m/home-chain', 'member', { banners: true });
      const banners = await mapCard();
      expect(await screen.findByRole('button', { name: 'Notifications, 2 new' })).toBeTruthy();
      await user.click(within(banners).getByRole('button', { name: 'Acknowledge' }));
      await waitFor(() => expect(onMap()).toHaveLength(0));
      expect(dismissed).toEqual([['p3']]);
      await user.click(screen.getByRole('button', { name: 'Notifications, 1 new' }));
      const bell = screen.getByRole('dialog', { name: 'Notifications' });
      expect(within(bell).queryByText('Lokis on the static')).toBeNull();
      expect(within(bell).getByText('Fuel low')).toBeTruthy();
    });

    it('stays acknowledged after a reload', async () => {
      const user = userEvent.setup();
      inbox = { notifications: [strategic()], unread: 1 };
      const first = open('/m/home-chain', 'member', { banners: true });
      const banners = await mapCard();
      await user.click(within(banners).getByRole('button', { name: 'Acknowledge' }));
      await waitFor(() => expect(dismissed).toEqual([['p3']]));
      first.unmount();
      // Sonner keeps its own store: nothing carries over to the new page but what the server says.
      toast.dismiss();
      // A new page load asks the server again: it is gone there.
      open('/m/home-chain', 'member', { banners: true });
      await screen.findByRole('button', { name: /^Notifications/ });
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(onMap()).toHaveLength(0);
      expect(screen.getByRole('button', { name: 'Notifications' })).toBeTruthy();
    });

    it('on another tab or device leaves this one at once', async () => {
      inbox = { notifications: [strategic()], unread: 1 };
      open('/m/home-chain', 'member', { banners: true });
      await mapCard();
      const socket = FakeSocket.last!;
      act(() => socket.open());
      await waitFor(() => expect(socket.sent).toContainEqual({ op: 'subscribe', stream: 'bell:acc-1' }));
      act(() => socket.push(eventMessage('bell:acc-1', 'bell.changed', { dismissed: ['p3'] })));
      await waitFor(() => expect(onMap()).toHaveLength(0));
      expect(screen.getByRole('button', { name: 'Notifications' })).toBeTruthy();
    });
  });
});
