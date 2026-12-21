'use client';

import { useSyncExternalStore } from 'react';
import { SignatureGroup, type SignatureKind } from '@darkbeacon/shared';

/*
 * How this browser shows and handles signatures (Wanderer's signature settings): columns, filters,
 * sorting, lazy delete, the undo window and the cascades. Kept in localStorage under one key, so
 * a preferences export can carry it; everything works with the defaults when storage is blocked.
 */

export const SIGNATURE_PREFS_KEY = 'dbk-signature-prefs';

/** Optional columns; the id, the group (what kind of site it is) and the info are always shown. */
export type SignatureColumn = 'description' | 'added' | 'updated' | 'author';
export type SignatureSortField = 'eveId' | 'group' | 'info' | 'description' | 'added' | 'updated' | 'author';

export interface SignaturePrefs {
  columns: Record<SignatureColumn, boolean>;
  /** Which defaults `columns` was saved under (see `COLUMNS_REV`). */
  columnsRev: number;
  /** Groups shown; a group missing here is shown. */
  groups: Partial<Record<SignatureGroup, boolean>>;
  /** Kinds of scan results shown (signatures, anomalies, the rest); missing: shown. */
  kinds: Partial<Record<SignatureKind, boolean>>;
  sort: { field: SignatureSortField; dir: 'asc' | 'desc' };
  /** Ids and group icons in the game's signal colours (how far each result was scanned); off: neutral. */
  colorByGroup: boolean;
  /** "Remove missing" starts on when a system is opened. */
  lazyDelete: boolean;
  /** "Remove missing" stays on after a paste (else it turns itself off). */
  keepLazyDelete: boolean;
  /** Seconds removed signatures can be put back (0: no undo). */
  undoSeconds: 0 | 10 | 30;
  /** Removing a linked signature removes its connection too. */
  deleteConnectionWithSigs: boolean;
  /** Removing a linked signature removes the one that leads back, when it is the only one. */
  backLinks: boolean;
  /**
   * After a jump of yours through a wormhole, link the signature you came through: at once when
   * only one fits, else ask which. On by default; a new key because the old one (`linkOnSplash`,
   * off by default) was written into every saved set.
   */
  linkOnJump: boolean;
  /**
   * When you link a signature, for the system it leads to (bookmark templates, empty: off; as
   * Wanderer's auto temp name, custom label and tag on link, with Labels for tags): copy its
   * bookmark label, give it a temporary name, a custom label, and the Label the template names.
   */
  onLink: { copyLabel: boolean; tempName: string; customLabel: string; label: string };
}

/**
 * 2: Updated and By are shown by default. Columns saved before (any change of these preferences
 * saves them all) show the two once; hiding them again sticks.
 */
const COLUMNS_REV = 2;

export const DEFAULT_SIGNATURE_PREFS: SignaturePrefs = {
  columns: { description: false, added: true, updated: true, author: true },
  columnsRev: COLUMNS_REV,
  groups: {},
  kinds: {},
  sort: { field: 'added', dir: 'desc' },
  colorByGroup: true,
  lazyDelete: true,
  keepLazyDelete: false,
  undoSeconds: 10,
  deleteConnectionWithSigs: false,
  backLinks: true,
  linkOnJump: true,
  onLink: { copyLabel: true, tempName: '', customLabel: '', label: '' },
};

const SORT_FIELDS: readonly SignatureSortField[] = [
  'eveId',
  'group',
  'info',
  'description',
  'added',
  'updated',
  'author',
];

/**
 * The saved columns, each a yes or no; anything else (missing, a list, an unknown key such as the
 * old `group`, which is now always shown) is the default.
 */
function savedColumns(stored: unknown): SignaturePrefs['columns'] {
  const columns = { ...DEFAULT_SIGNATURE_PREFS.columns };
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) return columns;
  for (const key of Object.keys(columns) as SignatureColumn[]) {
    const value = (stored as Record<string, unknown>)[key];
    if (typeof value === 'boolean') columns[key] = value;
  }
  return columns;
}

/** The saved sort when it names a column and a direction; the default otherwise. */
function savedSort(stored: unknown): SignaturePrefs['sort'] {
  const sort = (typeof stored === 'object' && stored !== null ? stored : {}) as Record<string, unknown>;
  const field = SORT_FIELDS.find((f) => f === sort.field) ?? DEFAULT_SIGNATURE_PREFS.sort.field;
  const dir = sort.dir === 'asc' || sort.dir === 'desc' ? sort.dir : DEFAULT_SIGNATURE_PREFS.sort.dir;
  return { field, dir };
}

let cache: SignaturePrefs | null = null;
const listeners = new Set<() => void>();

function read(): SignaturePrefs {
  try {
    const raw = window.localStorage.getItem(SIGNATURE_PREFS_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    const stored = (typeof parsed === 'object' && parsed !== null ? parsed : {}) as Partial<SignaturePrefs>;
    const columns = savedColumns(stored.columns);
    if ((stored.columnsRev ?? 1) < COLUMNS_REV) Object.assign(columns, { updated: true, author: true });
    return {
      ...DEFAULT_SIGNATURE_PREFS,
      ...stored,
      columns,
      columnsRev: COLUMNS_REV,
      groups: { ...stored.groups },
      kinds: { ...stored.kinds },
      sort: savedSort(stored.sort),
      onLink: { ...DEFAULT_SIGNATURE_PREFS.onLink, ...stored.onLink },
    };
  } catch {
    return DEFAULT_SIGNATURE_PREFS;
  }
}

/** The current preferences (outside React, e.g. in menus). */
export function signaturePrefs(): SignaturePrefs {
  if (typeof window === 'undefined') return DEFAULT_SIGNATURE_PREFS;
  cache ??= read();
  return cache;
}

export function setSignaturePrefs(patch: Partial<SignaturePrefs>): void {
  cache = { ...signaturePrefs(), ...patch };
  try {
    window.localStorage.setItem(SIGNATURE_PREFS_KEY, JSON.stringify(cache));
  } catch {
    // Storage may be blocked; the choice holds until the page is left.
  }
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key !== SIGNATURE_PREFS_KEY) return;
    cache = read();
    listener();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

export function useSignaturePrefs(): SignaturePrefs {
  return useSyncExternalStore(subscribe, signaturePrefs, () => DEFAULT_SIGNATURE_PREFS);
}

export const groupShown = (prefs: SignaturePrefs, group: SignatureGroup) => prefs.groups[group] !== false;
export const kindShown = (prefs: SignaturePrefs, kind: SignatureKind | undefined) =>
  prefs.kinds[kind ?? 'signature'] !== false;

export const ALL_GROUPS = SignatureGroup.options;
