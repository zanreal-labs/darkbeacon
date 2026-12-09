import { describe, expect, it } from 'vitest';
import { classifyPaste, dscanRows, shipSummary, structureLines } from './pasteKind';

// As the game copies them.
const SCANNER = [
  'ABC-123\tCosmic Signature\tWormhole\tUnstable Wormhole\t100.0%\t4.32 AU',
  'DEF-456\tCosmic Signature\t\t\t0.0%\t7.1 AU',
  'GHI-789\tCosmic Signature\tGas Site\tBarren Perimeter Reservoir\t100.0%\t12.08 AU',
].join('\n');
const DSCAN = [
  '35832\tJ123456 - Home\tAstrahus\t1,234 km',
  "47514\tJ123456 - Keep\t'Horizon' Fortizar\t2 km",
].join('\n');
const SHIPS_DSCAN = [
  "22456\tAyla Vex's Sabre\tSabre\t2,401 km",
  '22456\tSabre\tSabre\t2,410 km',
  '22456\tBubble boy\tSabre\t-',
  "29990\tKaelen's Loki\tLoki\t14.2 AU",
  '29990\tLoki\tLoki\t14.2 AU',
  '35832\tJ123456 - Home\tAstrahus\t1,234 km',
  '1230\tVeldspar\tAsteroid\t5 km',
  '670\tCapsule\tCapsule\t11 km',
].join('\r\n');
const TIMER = 'J123456 - Home\n1,234 km\nReinforced until 2025.01.13 23:51';
const FIT = [
  '[Megathron, Roller]',
  '1600mm Rolled Tungsten Compact Plates',
  '500MN Y-T8 Compact Microwarpdrive',
  '',
  'Large Higgs Anchor I',
].join('\n');
const LOCAL = ['Ayla Vex', 'Kaelen Rho', 'Mira Osk'].join('\n');

describe('classifyPaste', () => {
  it('knows probe scanner rows', () => {
    expect(classifyPaste(SCANNER)).toBe('signatures');
    expect(classifyPaste(`${SCANNER}\r\n`)).toBe('signatures');
  });
  it('knows a d-scan, of structures, ships or both', () => {
    expect(classifyPaste(DSCAN)).toBe('dscan');
    expect(classifyPaste(SHIPS_DSCAN)).toBe('dscan');
    expect(classifyPaste('11993\tSome Ship\tCerberus\t12 km')).toBe('dscan');
  });
  it('knows a reinforcement or anchoring timer', () => {
    expect(classifyPaste(TIMER)).toBe('structures');
    expect(classifyPaste(TIMER.replace('Reinforced', 'Anchoring'))).toBe('structures');
  });
  it('knows a fit by its [Ship, Name] header', () => {
    expect(classifyPaste(FIT)).toBe('fit');
    expect(classifyPaste(`\n${FIT}\n`)).toBe('fit');
  });
  it('takes the most specific shape when two could match', () => {
    // Scanner rows win over d-scan rows in the same paste.
    expect(classifyPaste(`${SCANNER}\n${DSCAN}`)).toBe('signatures');
    // A fit header wins over a module line that looks like a signature id.
    expect(classifyPaste('[Sabre, Bubble]\nABC-123 Something')).toBe('fit');
    // Three lines without a timer are not a timer; with tabs and a distance they are a d-scan.
    expect(classifyPaste('a\nb\nUntil tomorrow')).toBe('unknown');
  });
  it('reads a local member list, garbage and nothing as unknown', () => {
    expect(classifyPaste(LOCAL)).toBe('unknown');
    expect(classifyPaste('hello there')).toBe('unknown');
    expect(classifyPaste('35832\tHome\tRaitaru')).toBe('unknown');
    expect(classifyPaste('')).toBe('unknown');
    expect(classifyPaste('  \n ')).toBe('unknown');
  });
});

describe('a d-scan', () => {
  it('keeps the Upwell structure lines for the structures', () => {
    expect(structureLines(SHIPS_DSCAN)).toBe('35832\tJ123456 - Home\tAstrahus\t1,234 km');
    expect(structureLines(DSCAN.replace('Astrahus', 'Astrahus*'))).toContain('Astrahus*');
    expect(structureLines('11993\tSome Ship\tCerberus\t12 km')).toBe('');
  });
  it('sums up its ships, most first, in a few words', () => {
    const ships = new Map([
      [22456, 'Sabre'],
      [29990, 'Loki'],
      [670, 'Capsule'],
    ]);
    expect(dscanRows(SHIPS_DSCAN)).toHaveLength(8);
    expect(shipSummary(SHIPS_DSCAN, ships)).toBe('3 Sabre, 2 Loki, 1 Capsule');
    expect(shipSummary(SHIPS_DSCAN, ships, 16)).toBe('3 Sabre, 2 Loki');
    expect(shipSummary(DSCAN, ships)).toBe('');
  });
});
