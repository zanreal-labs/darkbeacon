// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';
import { routes, type AuthProvidersDto, type MeDto, type UserPreferencesDto } from '@darkbeacon/shared';
import { preferencesKey } from '../lib/preferences';
import { meKey } from '../lib/session-keys';
import { meFixture } from '../test/fixtures';
import { renderWithProviders, setupMockServer } from '../test/setup';
import { TooltipProvider } from '../ui';
import { AccessIntro } from './AccessIntro';

let me: MeDto = meFixture();
let stored: Record<string, unknown> = {};
const saved: unknown[] = [];
const providers: AuthProvidersDto = {
  discord: false,
  eve: true,
  loginMethod: 'eve',
  demo: false,
  discordRedirectUrl: '',
};

setupMockServer(
  http.get(routes.accounts.me.path, () => HttpResponse.json(me)),
  http.get(routes.auth.providers.path, () => HttpResponse.json(providers)),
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

const withExtras = (extras: NonNullable<MeDto['characters'][number]['extras']>): MeDto => {
  const base = meFixture();
  return { ...base, characters: base.characters.map((c) => ({ ...c, extras, missingScopes: [] })) };
};

const render = () =>
  renderWithProviders(
    <TooltipProvider>
      <AccessIntro />
    </TooltipProvider>,
  );

afterEach(() => {
  me = meFixture();
  stored = {};
  saved.length = 0;
});

describe('the one-time card about EVE access', () => {
  it('says what a character with only the basics can unlock, with one button to its Access page', async () => {
    me = withExtras([]);
    render();
    const card = await screen.findByRole('region', { name: 'Unlock more with EVE access' });
    expect(card.textContent).toContain('Ayla Vex signed in with the basics');
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Wallet balance',
      'The ship it flies',
      'Citadels',
      'Jump planner skills',
      'Jump fatigue',
    ]);
    const button = screen.getByRole('link', { name: 'Choose access' });
    expect(button.getAttribute('href')).toBe('/characters/access?character=3900000001');
  });

  it('goes away for good when dismissed, remembered on the server for the account', async () => {
    me = withExtras([]);
    const user = userEvent.setup();
    render();
    await user.click(await screen.findByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('region', { name: 'Unlock more with EVE access' })).toBeNull();
    await waitFor(() => expect(saved).toEqual([{ notices: { eveAccess: true } }]));
  });

  it('stays away once seen, and never shows for a character with optional access', async () => {
    me = withExtras([]);
    stored = { notices: { eveAccess: true } };
    const first = render();
    // The preferences are in: nothing shows.
    await waitFor(() => expect(first.queryClient.getQueryData(preferencesKey)).toBeTruthy());
    expect(screen.queryByRole('region')).toBeNull();
    first.unmount();

    stored = {};
    me = withExtras(['wallet']);
    const second = render();
    await waitFor(() => expect(second.queryClient.getQueryData(preferencesKey)).toBeTruthy());
    await waitFor(() => expect(second.queryClient.getQueryData(meKey)).toBeTruthy());
    expect(screen.queryByRole('region')).toBeNull();
  });
});
