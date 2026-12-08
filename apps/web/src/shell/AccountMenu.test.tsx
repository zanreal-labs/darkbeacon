// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';
import { routes, type AuthProvidersDto, type CharacterDto, type MeDto } from '@darkbeacon/shared';
import { meFixture } from '../test/fixtures';
import { installFlowMocks, renderWithProviders, setupMockServer } from '../test/setup';
import { TooltipProvider } from '../ui';
import { AccountMenu } from './AccountMenu';

// Radix measures controls with ResizeObserver, which jsdom lacks.
installFlowMocks();

let me: MeDto = meFixture();
let providers: AuthProvidersDto = {
  discord: false,
  eve: true,
  loginMethod: 'eve',
  demo: false,
  discordRedirectUrl: '',
};

setupMockServer(
  http.get(routes.accounts.me.path, () => HttpResponse.json(me)),
  http.get(routes.auth.providers.path, () => HttpResponse.json(providers)),
  // No support hub on this instance: the menu has no support items.
  http.get(routes.support.client.path, () => new HttpResponse(null, { status: 404 })),
);

const withMain = (over: Partial<CharacterDto>): MeDto => {
  const base = meFixture();
  const alt = { ...base.characters[0]!, id: 3_900_000_002, name: 'Alt Vex', extras: [], missingScopes: [] };
  return { ...base, characters: [{ ...base.characters[0]!, ...over }, alt] };
};

async function openMenu() {
  const user = userEvent.setup();
  renderWithProviders(
    <TooltipProvider>
      <AccountMenu me={me} />
    </TooltipProvider>,
  );
  await user.click(await screen.findByRole('button', { name: 'Account: Demo pilot' }));
  return user;
}

afterEach(() => {
  me = meFixture();
  providers = { ...providers, eve: true };
  window.history.replaceState(null, '', '/');
});

describe('the avatar menu', () => {
  it("counts the active character's locked features and opens its Access page in one tap", async () => {
    me = withMain({ extras: ['wallet', 'structures'], missingScopes: [] });
    const user = await openMenu();
    const item = await screen.findByRole('menuitem', { name: /Unlock more features/ });
    // Assets, jumps and fatigue: the main's, not the alt's five.
    expect(item.textContent).toBe('Unlock more features3');
    await user.click(item);
    await waitFor(() =>
      expect(`${window.location.pathname}${window.location.search}`).toBe(
        '/characters/access?character=3900000001',
      ),
    );
  });

  it('shows nothing to unlock when everything is granted', async () => {
    me = withMain({ extras: ['wallet', 'assets', 'structures', 'jumps', 'fatigue'], missingScopes: [] });
    await openMenu();
    // EVE sign-in is known to be on: the menu offers linking another character.
    await screen.findByRole('menuitem', { name: 'Link EVE character' });
    expect(screen.queryByRole('menuitem', { name: /Unlock more features/ })).toBeNull();
  });

  it('leaves an expired sign-in to Re-link', async () => {
    me = withMain({ tokenValid: false, extras: [], missingScopes: [] });
    await openMenu();
    // EVE sign-in is known to be on: the menu offers linking another character.
    await screen.findByRole('menuitem', { name: 'Link EVE character' });
    expect(screen.queryByRole('menuitem', { name: /Unlock more features/ })).toBeNull();
  });

  it('says nothing about EVE access when EVE sign-in is off', async () => {
    providers = { ...providers, eve: false };
    me = withMain({ extras: [], missingScopes: [] });
    await openMenu();
    // The providers are in (the heading names the sign-in method).
    await screen.findByText(/EVE Online/);
    expect(screen.queryByRole('menuitem', { name: /Unlock more features/ })).toBeNull();
  });
});
