// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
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

/** A matchMedia that answers the phone query as told (jsdom has none: a desktop). */
function screenWidth(phone: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: phone && query.includes('max-width'),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
}
const desktop = window.matchMedia;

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

/** Opens the menu and its Characters submenu, with a tap or a click. */
async function openCharacters() {
  const user = await openMenu();
  await user.click(await screen.findByRole('menuitem', { name: /^Characters/ }));
  return user;
}

afterEach(() => {
  me = meFixture();
  window.matchMedia = desktop;
  providers = { ...providers, eve: true };
  window.history.replaceState(null, '', '/');
});

describe('the avatar menu', () => {
  it('heads with the name and the role, the characters behind one row', async () => {
    me = withMain({ extras: [], missingScopes: [] });
    await openMenu();
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByText('Owner')).toBeTruthy();
    expect(menu.textContent).not.toMatch(/EVE Online|·|…/);
    // One row with how many there are; no character in the menu itself.
    const row = within(menu).getByRole('menuitem', { name: /^Characters/ });
    expect(row.getAttribute('aria-haspopup')).toBe('menu');
    expect(row.textContent).toBe('Characters2');
    expect(within(menu).queryByText('Ayla Vex')).toBeNull();
    expect(within(menu).queryByText(/Characters on this map/)).toBeNull();
    expect(within(menu).getByRole('menuitem', { name: 'Account settings' })).toBeTruthy();
    expect(within(menu).getByRole('menuitem', { name: 'Sign out' })).toBeTruthy();
  });

  it('lists the characters in the submenu, the main marked, and links one with a button', async () => {
    me = withMain({ extras: [], missingScopes: [] });
    await openCharacters();
    const main = await screen.findByRole('menuitem', { name: /Ayla Vex/ });
    expect(main.textContent).toBe('Ayla VexMain');
    expect(screen.getByRole('menuitem', { name: 'Alt Vex' })).toBeTruthy();
    const link = screen.getByRole('menuitem', { name: 'Link character' });
    // A real button (the design system's), not a row that looks like another character.
    expect(link.tagName).toBe('A');
    expect(link.className).toMatch(/button/);
    expect(link.className).not.toMatch(/item/);
    expect(link.getAttribute('href')).toMatch(/returnTo=%2Fcharacters/);
  });

  it('says on the Characters row that a character needs linking again', async () => {
    me = withMain({ tokenValid: false, extras: [], missingScopes: [] });
    await openMenu();
    const row = await screen.findByRole('menuitem', { name: /^Characters/ });
    expect(row.textContent).toBe('CharactersRe-link2');
  });

  it('opens the characters over the menu on a phone, a back row first', async () => {
    screenWidth(true);
    me = withMain({ extras: [], missingScopes: [] });
    const user = await openCharacters();
    await screen.findByRole('menuitem', { name: 'Alt Vex' });
    const back = screen.getByRole('menuitem', { name: 'Characters' });
    await user.click(back);
    await waitFor(() => expect(screen.queryByRole('menuitem', { name: 'Alt Vex' })).toBeNull());
    // Back in the menu, which stayed open.
    expect(screen.getByRole('menuitem', { name: 'Sign out' })).toBeTruthy();
  });

  it('has no back row beside the menu on a desktop', async () => {
    me = withMain({ extras: [], missingScopes: [] });
    await openCharacters();
    await screen.findByRole('menuitem', { name: 'Alt Vex' });
    expect(screen.queryByRole('menuitem', { name: 'Characters' })).toBeNull();
  });

  it("counts the active character's locked features and opens its Access page", async () => {
    me = withMain({ extras: ['wallet', 'structures'], missingScopes: [] });
    await openCharacters();
    const item = await screen.findByRole('menuitem', { name: /Unlock more features/ });
    // Assets, jumps, fatigue and notifications: the main's, not the alt's six.
    expect(item.textContent).toBe('Unlock more features4');
    fireEvent.click(item);
    await waitFor(() =>
      expect(`${window.location.pathname}${window.location.search}`).toBe(
        '/characters/access?character=3900000001',
      ),
    );
  });

  it('shows nothing to unlock when everything is granted', async () => {
    me = withMain({
      extras: ['wallet', 'assets', 'structures', 'jumps', 'fatigue', 'notifications'],
      missingScopes: [],
    });
    await openCharacters();
    // EVE sign-in is known to be on: the submenu offers linking another character.
    await screen.findByRole('menuitem', { name: 'Link character' });
    expect(screen.queryByRole('menuitem', { name: /Unlock more features/ })).toBeNull();
  });

  it('leaves an expired sign-in to Re-link', async () => {
    me = withMain({ tokenValid: false, extras: [], missingScopes: [] });
    await openCharacters();
    // EVE sign-in is known to be on: the submenu offers linking another character.
    await screen.findByRole('menuitem', { name: 'Link character' });
    expect(screen.queryByRole('menuitem', { name: /Unlock more features/ })).toBeNull();
  });

  it('says nothing about EVE access when EVE sign-in is off', async () => {
    providers = { ...providers, eve: false };
    me = withMain({ extras: [], missingScopes: [] });
    await openCharacters();
    await screen.findByRole('menuitem', { name: 'Alt Vex' });
    // Give the providers time to come in: still no Link character and nothing to unlock.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole('menuitem', { name: 'Link character' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: /Unlock more features/ })).toBeNull();
  });
});
