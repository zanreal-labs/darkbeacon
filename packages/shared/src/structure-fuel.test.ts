import { describe, expect, it } from 'vitest';
import { blocksToReach, fuelPerHour } from './structure-fuel.js';

const on = (...names: string[]) => names.map((name) => ({ name, online: true }));

describe('structure fuel', () => {
  it("burns each online module's blocks, less the structure's bonus for its own kind of service", () => {
    // Athanor: moon drill 5 and reprocessing 10, 20 % off both.
    expect(fuelPerHour(35835, on('Moon Drilling', 'Reprocessing'))).toBeCloseTo(12);
    // Astrahus: clone bay 10 at 25 % off, manufacturing 12 at full price.
    expect(fuelPerHour(35832, on('Clone Bay', 'Manufacturing (Standard)'))).toBeCloseTo(19.5);
    // One research lab gives three services.
    expect(
      fuelPerHour(35825, on('Material Efficiency Research', 'Time Efficiency Research', 'Blueprint Copying')),
    ).toBeCloseTo(9);
    expect(fuelPerHour(35832, [{ name: 'Clone Bay', online: false }])).toBeNull();
    expect(fuelPerHour(null, on('Market'))).toBe(40);
  });

  it('counts the blocks to last until a date, rounded up', () => {
    const now = 0;
    const day = 24 * 3_600_000;
    expect(blocksToReach(10 * day, 30 * day, 12, now)).toBe(20 * 24 * 12);
    expect(blocksToReach(40 * day, 30 * day, 12, now)).toBe(0);
    expect(blocksToReach(null, day, 7.5, now)).toBe(180);
  });
});
