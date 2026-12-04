import { describe, expect, it } from 'vitest';
import type { LabelDto } from '@darkbeacon/shared';
import { connectionFixture } from '../test/fixtures';
import { exitSystems, exitTagOf, withExit } from './exitTag';

const J = 31000771;
const THERA = 31000005;
const JITA = 30000142;
const AMAMAKE = 30002537;
const TURNUR = 30002086;

describe('exits', () => {
  it('are the known-space ends of wormholes out of wormhole space, Thera too, while they are on the map', () => {
    const exits = exitSystems([
      connectionFixture('a', J, JITA),
      connectionFixture('b', AMAMAKE, THERA),
      // Known space to known space (Turnur's holes, a gate, a bridge) is no way out of a chain.
      connectionFixture('c', TURNUR, AMAMAKE),
      connectionFixture('d', JITA, 30000144, { type: 'gate' }),
      connectionFixture('e', J, 31000091),
    ]);
    expect([...exits].sort()).toEqual([JITA, AMAMAKE].sort());
    expect(exitSystems([])).toEqual(new Set());
  });

  it("show the map's Exit tag once, after the system's own Tags", () => {
    const tags: LabelDto[] = [
      { id: 'sites', name: 'Sites', color: '#000', description: '' },
      { id: 'exit', name: 'Exit', color: '#111', description: 'Out' },
    ];
    const [sites, exit] = tags as [LabelDto, LabelDto];
    expect(withExit([sites], true, tags)).toEqual([sites, exit]);
    expect(withExit([exit, sites], true, tags)).toEqual([exit, sites]);
    expect(withExit([sites], false, tags)).toEqual([sites]);
  });

  it('find the Exit tag by name when its id differs, and fall back to the default one', () => {
    const renamed: LabelDto = { id: 'x1', name: ' exit ', color: '#222', description: '' };
    expect(exitTagOf([renamed])).toBe(renamed);
    expect(exitTagOf([])).toMatchObject({ id: 'exit', name: 'Exit' });
  });
});
