import { describe, expect, it } from 'vitest';
import {
  FAVOURITES_MAX,
  isSystemMarks,
  NOTE_MAX,
  PINNED_ROUTES_MAX,
  toggleFavourite,
  togglePinnedRoute,
  withNote,
  type SystemMarks,
} from './marks';

const empty: SystemMarks = { favourites: [], notes: {} };

describe('system marks', () => {
  it('stars a system first in the list, and takes the star away again', () => {
    const starred = toggleFavourite({ ...empty, favourites: [30000142] }, 30002187);
    expect(starred).toEqual([30002187, 30000142]);
    expect(toggleFavourite({ ...empty, favourites: starred }, 30000142)).toEqual([30002187]);
  });

  it('keeps at most so many favourites, dropping the oldest', () => {
    const many = Array.from({ length: FAVOURITES_MAX }, (_, i) => 30000001 + i);
    const next = toggleFavourite({ ...empty, favourites: many }, 31000001);
    expect(next).toHaveLength(FAVOURITES_MAX);
    expect(next[0]).toBe(31000001);
    expect(next).not.toContain(many.at(-1));
  });

  it('keeps a trimmed note, cut to its length, and removes an empty one', () => {
    const notes = withNote(empty, 30000142, '  Keepstar of TEST, docking ok  ');
    expect(notes).toEqual({ '30000142': 'Keepstar of TEST, docking ok' });
    expect(withNote({ ...empty, notes }, 30000142, '   ')).toEqual({});
    expect(withNote(empty, 1, 'x'.repeat(NOTE_MAX + 10))['1']).toHaveLength(NOTE_MAX);
  });

  it('takes only well-formed marks from the server', () => {
    expect(isSystemMarks({ favourites: [1], notes: { '1': 'a' } })).toBe(true);
    expect(isSystemMarks({ favourites: ['1'], notes: {} })).toBe(false);
    expect(isSystemMarks({ favourites: [], notes: { '1': 2 } })).toBe(false);
    expect(isSystemMarks(null)).toBe(false);
  });

  it('pins a way first in the list, unpins it, and keeps the newest few', () => {
    expect(togglePinnedRoute(empty, 30002086)).toEqual([30002086]);
    expect(togglePinnedRoute({ ...empty, routes: [30002086] }, 30002086)).toEqual([]);
    const full = Array.from({ length: PINNED_ROUTES_MAX }, (_, k) => k + 1);
    expect(togglePinnedRoute({ ...empty, routes: full }, 99)).toEqual([99, ...full.slice(0, -1)]);
  });

  it('reads marks saved before pinning, and refuses pins that are not system ids', () => {
    expect(isSystemMarks({ favourites: [], notes: {} })).toBe(true);
    expect(isSystemMarks({ favourites: [], notes: {}, routes: [30002086] })).toBe(true);
    expect(isSystemMarks({ favourites: [], notes: {}, routes: ['Turnur'] })).toBe(false);
  });
});
