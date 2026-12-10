import { describe, expect, it } from 'vitest';
import { containsNul } from './nul-guard.js';

describe('containsNul', () => {
  it('finds a NUL in any string or key of a JSON body', () => {
    expect(containsNul({ name: 'nul\u0000byte' })).toBe(true);
    expect(containsNul([{ jsonrpc: '2.0', params: { arguments: { name: ['a', 'b\u0000'] } } }])).toBe(true);
    expect(containsNul({ ['k\u0000']: 1 })).toBe(true);
    expect(containsNul({ name: 'plain', n: 1, ok: true, none: null, list: ['x'] })).toBe(false);
  });

  it('leaves raw bodies alone', () => {
    expect(containsNul('a\u0000b')).toBe(false);
    expect(containsNul(Buffer.from([0, 1, 2]))).toBe(false);
    expect(containsNul(undefined)).toBe(false);
  });
});
