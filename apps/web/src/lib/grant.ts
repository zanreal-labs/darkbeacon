import { grantHref } from './access';
import { hereForReturn } from './scope-health';

/*
 * Grant access starts EVE's sign-in at once, from wherever the button is. With several characters
 * the sign-ins are chained: back on the page it started from between them, a toast says "Grant
 * access 2 of 3" with Continue; after the last, "Access granted". The chain lives in this tab's
 * sessionStorage (never mirrored to the account like `dbk-*` localStorage options).
 */

const KEY = 'dbk-grant-chain';

/** Where a sign-in goes; tests replace `to`, as jsdom cannot leave the page. */
export const nav = { to: (href: string) => window.location.assign(href) };

/** The chain kept for this tab, as tests read it. */
export const GRANT_CHAIN_KEY = KEY;

export interface GrantChain {
  /** Characters still to sign in, in order (the one signing in now is not among them). */
  left: number[];
  /** How many there were. */
  of: number;
  /** Where every sign-in comes back to: the page Grant access was pressed on. */
  returnTo: string;
}

/** The chain for these characters and the sign-in that starts it. */
export function beginChain(
  characterIds: readonly number[],
  returnTo: string,
): { chain: GrantChain; href: string } {
  return {
    chain: { left: characterIds.slice(1), of: characterIds.length, returnTo },
    href: grantHref(returnTo),
  };
}

/** The next sign-in of a chain, or null when every character had its turn. */
export function nextInChain(chain: GrantChain): { chain: GrantChain; href: string } | null {
  if (chain.left.length === 0) return null;
  return { chain: { ...chain, left: chain.left.slice(1) }, href: grantHref(chain.returnTo) };
}

/** The number of the sign-in Continue starts: "2 of 3". */
export function nextStep(chain: GrantChain): number {
  return chain.of - chain.left.length + 1;
}

const isChain = (v: unknown): v is GrantChain =>
  typeof v === 'object' &&
  v !== null &&
  Array.isArray((v as GrantChain).left) &&
  typeof (v as GrantChain).of === 'number' &&
  typeof (v as GrantChain).returnTo === 'string';

export function readChain(): GrantChain | null {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(KEY) ?? 'null');
    return isChain(value) ? value : null;
  } catch {
    return null;
  }
}

export function writeChain(chain: GrantChain | null): void {
  try {
    if (chain) sessionStorage.setItem(KEY, JSON.stringify(chain));
    else sessionStorage.removeItem(KEY);
  } catch {
    // Without storage the sign-in still works; only the chain's toast is lost.
  }
}

/** A page to come back to, without the error a failed sign-in left on it. */
export function cleanReturn(returnTo: string): string {
  const url = new URL(returnTo, 'http://x');
  url.searchParams.delete('auth_error');
  return `${url.pathname}${url.search}`;
}

/** Grant access for these characters now: EVE's sign-in for the first, back here afterwards. */
export function startGrant(characterIds: readonly number[], returnTo = hereForReturn()): void {
  if (characterIds.length === 0) return;
  const { chain, href } = beginChain(characterIds, cleanReturn(returnTo));
  writeChain(chain);
  nav.to(href);
}

/** Continue a chain: the next character's sign-in. */
export function continueGrant(): void {
  const chain = readChain();
  const next = chain && nextInChain(chain);
  if (!next) return writeChain(null);
  writeChain(next.chain);
  nav.to(next.href);
}
