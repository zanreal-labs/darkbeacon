import { STRUCTURE_TYPES } from '@darkbeacon/shared';

/**
 * What a pasted clipboard is, so one paste on the map goes where it belongs. The same
 * recognition the server parsers use (`signature-paste.ts`, `structure-paste.ts` in the mapping
 * module, `fit.ts` for fits):
 *
 * - a fit as the game copies it starts with `[Ship, Name]`;
 * - probe scanner rows start with the signature id, `ABC-123`;
 * - a structure's timer is exactly three lines, the third `... until 2025.01.13 23:51`;
 * - d-scan (or overview) rows are four tab separated cells: type id, name, type name, distance.
 *
 * The most specific shape wins, in that order: a fit header or a scanner row is never anything
 * else, and a mixed paste with scanner rows keeps going to the signatures.
 */
export type PasteKind = 'fit' | 'signatures' | 'structures' | 'dscan' | 'unknown';

const SCANNER_ROW = /^\s*[A-Z]{3}-\d{3}\b/m;
const TIMER = /until\s+\d{4}\.\d{2}\.\d{2}/i;
const FIT_HEADER = /^\[[^,\]]+,[^\]]*\]$/;
const DISTANCE = /^(-|[\d.,\s]+\s*(m|km|AU))$/i;

/** Probe scanner rows start with the signature id the game shows, `ABC-123`. */
export const looksLikeScanner = (text: string) => SCANNER_ROW.test(text);

const lines = (text: string) =>
  text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

/** A d-scan row: type id, name, type name, distance; null for any other line. */
function dscanRow(line: string): { typeId: number; typeName: string } | null {
  const cells = line.split('\t').map((c) => c.trim());
  if (cells.length !== 4 || !/^\d+$/.test(cells[0]!) || !cells[2] || !DISTANCE.test(cells[3]!)) return null;
  return { typeId: Number(cells[0]), typeName: cells[2].replace(/\*/g, '').trim() };
}

/** The rows of a d-scan paste, with their type ids. */
export const dscanRows = (text: string) => lines(text).flatMap((l) => dscanRow(l) ?? []);

const isStructure = (row: { typeId: number; typeName: string }) =>
  STRUCTURE_TYPES[row.typeId] === row.typeName;

/** The d-scan lines of Upwell structures alone (the structures widget keeps those), or ''. */
export const structureLines = (text: string) =>
  lines(text)
    .filter((l) => {
      const row = dscanRow(l);
      return row !== null && isStructure(row);
    })
    .join('\n');

export function classifyPaste(text: string): PasteKind {
  const all = lines(text);
  if (all.length === 0) return 'unknown';
  if (FIT_HEADER.test(all[0]!)) return 'fit';
  if (looksLikeScanner(text)) return 'signatures';
  if (all.length === 3 && TIMER.test(all[2]!)) return 'structures';
  return all.some((l) => dscanRow(l) !== null) ? 'dscan' : 'unknown';
}

/**
 * The ships of a d-scan in a few words, most first: "3 Sabre, 2 Loki". `ships` names the type ids
 * that are ships; anything else on the scan is left out. At most `max` characters, whole entries.
 */
export function shipSummary(text: string, ships: ReadonlyMap<number, string>, max = 80): string {
  const counts = new Map<string, number>();
  for (const row of dscanRows(text)) {
    const name = ships.get(row.typeId);
    if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const parts = [...counts]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([name, n]) => `${n} ${name}`);
  let out = '';
  for (const part of parts) {
    const next = out ? `${out}, ${part}` : part;
    if (next.length > max) break;
    out = next;
  }
  return out;
}
