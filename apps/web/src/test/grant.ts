import { vi } from 'vitest';
import { nav, readChain } from '../lib/grant';

/**
 * Catches the EVE sign-in Grant access starts (jsdom cannot leave the page): where it went, and
 * the characters it signs in, in order.
 */
export function catchGrant() {
  const to = vi.spyOn(nav, 'to').mockImplementation(() => {});
  return {
    /** The sign-in's `extras` and `returnTo`, or null before Grant access was pressed. */
    signIn() {
      const href = to.mock.calls.at(-1)?.[0];
      if (!href) return null;
      const url = new URL(href, 'http://localhost');
      return {
        path: url.pathname,
        extras: url.searchParams.get('extras'),
        returnTo: url.searchParams.get('returnTo'),
      };
    },
    /** Characters still to sign in after the first, and how many in all. */
    chain: () => readChain(),
  };
}
