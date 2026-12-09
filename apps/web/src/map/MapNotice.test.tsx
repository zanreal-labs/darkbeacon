// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';
import { routes, type AuthProvidersDto, type MeDto, type UserPreferencesDto } from '@darkbeacon/shared';
import { NOTICE_SNOOZE_MS } from '../lib/notices';
import { meFixture } from '../test/fixtures';
import { renderWithProviders, setupMockServer } from '../test/setup';
import { Toaster, TooltipProvider } from '../ui';
import { MapNotice } from './MapNotice';

const assign = vi.fn();
vi.mock('../lib/grant', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  startGrant: (ids: readonly number[], returnTo: string) => assign(ids, returnTo),
}));

type Character = MeDto['characters'][number];

let me: MeDto = meFixture();
let stored: Record<string, unknown> = {};
let pings = true;
const saved: Array<Record<string, unknown>> = [];
const providers: AuthProvidersDto = {
  discord: true,
  eve: true,
  loginMethod: 'eve',
  demo: false,
  discordRedirectUrl: '',
};

setupMockServer(
  http.get(routes.accounts.me.path, () => HttpResponse.json(me)),
  http.get(routes.auth.providers.path, () => HttpResponse.json(providers)),
  http.get(routes.discordNotify.routeWatches.path, () => HttpResponse.json({ posting: false, pings })),
  http.get(routes.characters.preferences.path, () =>
    HttpResponse.json({ preferences: stored, updatedAt: 1 } satisfies UserPreferencesDto),
  ),
  http.put(routes.characters.updatePreferences.path, async ({ request }) => {
    const body = (await request.json()) as { preferences: Record<string, unknown> };
    saved.push(body.preferences);
    stored = { ...stored, ...body.preferences };
    return HttpResponse.json({ preferences: stored, updatedAt: 2 } satisfies UserPreferencesDto);
  }),
);

const render = () =>
  renderWithProviders(
    <TooltipProvider>
      <MapNotice mapId="m1" returnTo="/m/home" />
      <Toaster />
    </TooltipProvider>,
  );

afterEach(() => {
  me = meFixture();
  stored = {};
  pings = true;
  saved.length = 0;
  assign.mockReset();
});

describe("the map's notice", () => {
  it('asks to grant access to characters that lack it first, and Grant access signs in at once', async () => {
    const base = meFixture();
    me = { ...base, characters: base.characters.map((c) => ({ ...c, tokenValid: false })) };
    render();
    expect(await screen.findByText('Ayla Vex needs access')).toBeTruthy();
    expect(screen.queryByText(/Discord/)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Grant access' }));
    expect(assign).toHaveBeenCalledWith([base.characters[0]!.id], '/m/home');
    // Following it is not dismissing it.
    expect(saved).toEqual([]);
  });

  it('asks to link Discord where the map pings Discord', async () => {
    render();
    expect(await screen.findByText('Link Discord to be mentioned in pings')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Link Discord' })).toBeTruthy();
  });

  it('shows nothing where the map does not post pings to Discord', async () => {
    pings = false;
    render();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(screen.queryByText(/Link Discord/)).toBeNull();
  });

  it('puts the notice away for a week when closed, on the server', async () => {
    const before = Date.now();
    render();
    await screen.findByText('Link Discord to be mentioned in pings');
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    await waitFor(() => expect(saved).toHaveLength(1));
    const until = (saved[0]!.notices as { snoozed: { discord: number } }).snoozed.discord;
    expect(until).toBeGreaterThanOrEqual(before + NOTICE_SNOOZE_MS);
    expect(until).toBeLessThanOrEqual(Date.now() + NOTICE_SNOOZE_MS);
    await waitFor(() => expect(screen.queryByText('Link Discord to be mentioned in pings')).toBeNull());
  });

  it('a signed-out sign-in with optional access kept lands on the map with no access notice', async () => {
    const base = meFixture();
    me = {
      ...base,
      characters: base.characters.map((c): Character => ({
        ...c,
        extras: ['wallet', 'jumps'],
        missingScopes: [],
      })),
    };
    pings = false;
    render();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(screen.queryByText(/needs access/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Grant access' })).toBeNull();
  });

  it('access EVE took back is the same notice, granted again with one click', async () => {
    const base = meFixture();
    me = {
      ...base,
      characters: base.characters.map((c): Character => ({
        ...c,
        extras: [],
        droppedExtras: ['wallet', 'jumps'],
        missingScopes: [],
      })),
    };
    pings = false;
    render();
    expect(await screen.findByText('Ayla Vex needs access')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Grant access' }));
    expect(assign).toHaveBeenCalledWith([base.characters[0]!.id], '/m/home');
  });
});
