import { describe, expect, it } from 'vitest';
import { classifyPaste } from './pasteKind';

const SCANNER = [
  'ABC-123\tCosmic Signature\tWormhole\tUnstable Wormhole\t100.0%\t4.32 AU',
  'DEF-456\tCosmic Signature\t\t\t0.0%\t7.1 AU',
].join('\n');
const DSCAN = [
  '35832\tJ123456 - Home\tAstrahus\t1,234 km',
  "47514\tJ123456 - Keep\t'Horizon' Fortizar\t2 km",
].join('\n');
const MIXED_DSCAN = [
  '35832\tJ123456 - Home\tAstrahus\t1,234 km',
  '11993\tSome Ship\tCerberus\t12 km',
  '1230\tVeldspar\tAsteroid\t5 km',
].join('\n');
const TIMER = 'J123456 - Home\n1,234 km\nReinforced until 2025.01.13 23:51';

describe('classifyPaste', () => {
  it('sends probe scanner rows to the signatures', () => {
    expect(classifyPaste(SCANNER)).toBe('signatures');
    expect(classifyPaste(`${SCANNER}\r\n`)).toBe('signatures');
  });
  it('sends d-scan rows of Upwell structures to the structures', () => {
    expect(classifyPaste(DSCAN)).toBe('structures');
    expect(classifyPaste(DSCAN.replace('Astrahus', 'Astrahus*'))).toBe('structures');
  });
  it('sends a d-scan with other rows around the structures to the structures', () => {
    expect(classifyPaste(MIXED_DSCAN)).toBe('structures');
  });
  it('sends a reinforcement or anchoring timer to the structures', () => {
    expect(classifyPaste(TIMER)).toBe('structures');
    expect(classifyPaste(TIMER.replace('Reinforced', 'Anchoring'))).toBe('structures');
  });
  it('keeps a mixed paste with scanner rows on the signatures', () => {
    expect(classifyPaste(`${SCANNER}\n${DSCAN}`)).toBe('signatures');
  });
  it('knows a d-scan without structures, garbage and nothing as unknown', () => {
    expect(classifyPaste('11993\tSome Ship\tCerberus\t12 km')).toBe('unknown');
    expect(classifyPaste('35832\tHome\tRaitaru\t1 km')).toBe('unknown');
    expect(classifyPaste('hello there')).toBe('unknown');
    expect(classifyPaste('a\nb\nUntil tomorrow')).toBe('unknown');
    expect(classifyPaste('')).toBe('unknown');
    expect(classifyPaste('  \n ')).toBe('unknown');
  });
});
