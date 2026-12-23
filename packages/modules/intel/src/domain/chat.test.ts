import { describe, expect, it } from 'vitest';
import { SystemNames } from './chat.js';

const names = new SystemNames([
  { id: 1, name: 'Amamake' },
  { id: 2, name: '1DQ1-A' },
  { id: 3, name: 'Old Man Star' },
  { id: 4, name: 'J120412' },
  { id: 5, name: 'Hare' },
  { id: 6, name: 'Exit' },
  { id: 7, name: '4K-TRB' },
  { id: 8, name: '4K-ZZZ' },
  { id: 9, name: 'T3C-AA' },
]);
const ids = (text: string) => names.read(text)?.systems.map((s) => s.id) ?? null;

describe('SystemNames', () => {
  it('finds the systems a message names, as pilots write them', () => {
    expect(ids('Amamake 3 reds on gate')).toEqual([1]);
    expect(ids('hostile fleet, J120412!')).toEqual([4]);
    expect(ids('j120412* loki')).toEqual([4]);
    expect(ids('Asha Naskingar  Old Man Star > Amamake')).toEqual([3, 1]);
    expect(ids('1dq +5')).toEqual([2]);
    expect(ids('Amamake 3 reds on the Hare gate')).toEqual([1]);
    expect(ids('Hare gate 3 reds')).toEqual([5]);
    expect(ids('Amamake Amamake')).toEqual([1]);
  });

  it('takes no word, ship or amount for a system', () => {
    expect(ids('nice exit, hare')).toBeNull();
    expect(ids('Exit found')).toBeNull();
    expect(ids('T3C on scan, 500k')).toBeNull();
    // Two systems start so: which one is anyone's guess.
    expect(ids('4k- spike')).toBeNull();
  });

  it('reads a clear, and no questions or commands', () => {
    expect(names.read('Amamake clr')?.clear).toBe(true);
    expect(names.read('Amamake 3 reds')?.clear).toBe(false);
    expect(names.read('Amamake status?')).toBeNull();
    expect(names.read('!ping Form up in Amamake')).toBeNull();
  });
});
