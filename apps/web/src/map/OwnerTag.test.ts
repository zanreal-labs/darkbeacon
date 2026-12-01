import { describe, expect, it } from 'vitest';
import { ownerStanding } from './OwnerTag';

describe('structure owner standing', () => {
  const owner = { id: 98000001, name: 'Corp', ticker: 'CRP', allianceId: 99000001 };

  it("takes the alliance's standing first, then the corporation's", () => {
    expect(ownerStanding(owner, new Map([[99000001, 10]]))).toBe(10);
    expect(ownerStanding(owner, new Map([[98000001, -5]]))).toBe(-5);
    expect(ownerStanding({ ...owner, allianceId: null }, new Map([[98000001, 5]]))).toBe(5);
  });

  it('has none for NPC stations and owners nobody set a standing for', () => {
    expect(ownerStanding(null, new Map([[1, 10]]))).toBeNull();
    expect(ownerStanding(owner, new Map())).toBeNull();
  });
});
