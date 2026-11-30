'use client';

import { useMemo } from 'react';
import { usePreference } from '../lib/preferences';

/** The preference area: my favourite systems and my notes on systems, by EVE system id. */
export const MARKS_AREA = 'systems';

/** Longest note on one system. */
export const NOTE_MAX = 500;
/** Most favourite systems kept. */
export const FAVOURITES_MAX = 60;

export interface SystemMarks {
  /** EVE system ids, most recently starred first. */
  favourites: number[];
  /** Note text by EVE system id (as a string key: the area is JSON). */
  notes: Record<string, string>;
}

const DEFAULTS: SystemMarks = { favourites: [], notes: {} };

export function isSystemMarks(value: unknown): value is SystemMarks {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Partial<SystemMarks>;
  return (
    Array.isArray(v.favourites) &&
    v.favourites.every((id) => Number.isSafeInteger(id)) &&
    typeof v.notes === 'object' &&
    v.notes !== null &&
    !Array.isArray(v.notes) &&
    Object.values(v.notes).every((n) => typeof n === 'string')
  );
}

/** Stars a system (first in the list) or takes the star away. */
export function toggleFavourite(marks: SystemMarks, id: number): number[] {
  return marks.favourites.includes(id)
    ? marks.favourites.filter((f) => f !== id)
    : [id, ...marks.favourites].slice(0, FAVOURITES_MAX);
}

/** Sets a system's note, trimmed and cut to NOTE_MAX; an empty note removes it. */
export function withNote(marks: SystemMarks, id: number, text: string): Record<string, string> {
  const note = text.trim().slice(0, NOTE_MAX);
  const notes = { ...marks.notes };
  if (note) notes[String(id)] = note;
  else delete notes[String(id)];
  return notes;
}

/**
 * My favourite systems and notes, kept with my preferences on the server (they follow me between
 * browsers): starred systems come first among the planner's suggestions and always carry a name on
 * the star map; a note shows on the system's card.
 */
export function useSystemMarks() {
  const [marks, set] = usePreference<SystemMarks>(MARKS_AREA, DEFAULTS, isSystemMarks);
  return useMemo(
    () => ({
      favourites: marks.favourites,
      isFavourite: (id: number) => marks.favourites.includes(id),
      note: (id: number) => marks.notes[String(id)] ?? null,
      toggleFavourite: (id: number) => set({ favourites: toggleFavourite(marks, id) }),
      setNote: (id: number, text: string) => set({ notes: withNote(marks, id, text) }),
    }),
    [marks, set],
  );
}
