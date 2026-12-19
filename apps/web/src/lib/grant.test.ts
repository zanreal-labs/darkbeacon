import { describe, expect, it } from 'vitest';
import { ALL_EXTRAS } from './access';
import { beginChain, cleanReturn, nextInChain, nextStep } from './grant';

const extrasOf = (href: string) => new URL(href, 'http://localhost').searchParams;

describe('Grant access', () => {
  it('starts one EVE sign-in asking for every optional access, back on the page it started from', () => {
    const { chain, href } = beginChain([9001], '/m/home');
    const params = extrasOf(href);
    expect(new URL(href, 'http://localhost').pathname).toBe('/api/auth/eve/login');
    expect(params.get('returnTo')).toBe('/m/home');
    expect(params.get('extras')?.split(',')).toEqual([...ALL_EXTRAS]);
    expect([...ALL_EXTRAS].sort()).toEqual([
      'assets',
      'fatigue',
      'jumps',
      'notifications',
      'structures',
      'wallet',
    ]);
    // One character: nothing left after it.
    expect(chain).toEqual({ left: [], of: 1, returnTo: '/m/home' });
    expect(nextInChain(chain)).toBeNull();
  });

  it('chains several characters one sign-in at a time, "2 of 3", back where it started each time', () => {
    const first = beginChain([1, 2, 3], '/characters');
    expect(first.chain).toEqual({ left: [2, 3], of: 3, returnTo: '/characters' });
    expect(nextStep(first.chain)).toBe(2);

    const second = nextInChain(first.chain)!;
    expect(second.chain.left).toEqual([3]);
    expect(extrasOf(second.href).get('returnTo')).toBe('/characters');
    expect(nextStep(second.chain)).toBe(3);

    const third = nextInChain(second.chain)!;
    expect(third.chain.left).toEqual([]);
    // Back after the last: done.
    expect(nextInChain(third.chain)).toBeNull();
  });

  it('comes back without the error a refused sign-in left on the page', () => {
    expect(cleanReturn('/m/home?auth_error=Refused&x=1')).toBe('/m/home?x=1');
    expect(cleanReturn('/characters')).toBe('/characters');
  });
});
