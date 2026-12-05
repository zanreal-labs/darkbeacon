import { STRUCTURE_TYPES } from '@darkbeacon/shared';

/**
 * Which section a pasted clipboard belongs to. The same recognition the server parsers use
 * (`signature-paste.ts`, `structure-paste.ts` in the mapping module):
 *
 * - probe scanner rows start with the signature id, `ABC-123`;
 * - d-scan rows are four tab separated cells, type id, name, type name, distance, of an Upwell
 *   type in `STRUCTURE_TYPES`; rows of other things in the same paste are fine, the server skips them;
 * - a structure's timer is exactly three lines, the third `... until 2025.01.13 23:51`.
 *
 * A scanner row wins over everything else, so a mixed paste keeps going to the signatures.
 */
export type PasteKind = 'signatures' | 'structures' | 'unknown';

const SCANNER_ROW = /^\s*[A-Z]{3}-\d{3}\b/m;
const TIMER = /until\s+\d{4}\.\d{2}\.\d{2}/i;

/** Probe scanner rows start with the signature id the game shows, `ABC-123`. */
export const looksLikeScanner = (text: string) => SCANNER_ROW.test(text);

function isStructureRow(line: string): boolean {
  const cells = line
    .split('\t')
    .map((c) => c.trim())
    .filter(Boolean);
  const typeName = STRUCTURE_TYPES[Number(cells[0])];
  return cells.length === 4 && !!typeName && cells[2]!.replace(/\*/g, '').trim() === typeName;
}

export function classifyPaste(text: string): PasteKind {
  if (looksLikeScanner(text)) return 'signatures';
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 3 && TIMER.test(lines[2]!)) return 'structures';
  return lines.some(isStructureRow) ? 'structures' : 'unknown';
}
