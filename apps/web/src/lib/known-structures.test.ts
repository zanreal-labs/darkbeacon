import { describe, expect, it } from 'vitest';
import type { KnownStructureDto } from '@darkbeacon/shared';
import { citadelKind, citadelSummary } from './known-structures';

const structure = (id: number, typeName: string | null): KnownStructureDto => ({
  id,
  name: `Perimeter - S${id}`,
  solarSystemId: 30000144,
  typeId: typeName ? id : null,
  typeName,
  owner: typeName ? { id: 98000001, name: 'Corp', ticker: 'CRP' } : null,
  source: typeName ? 'public' : 'npc',
});

describe('citadels of a system', () => {
  it('counts faction and Palatine hulls as their kind', () => {
    expect(citadelKind("'Moreau' Fortizar")).toBe('Fortizar');
    expect(citadelKind('Upwell Palatine Keepstar')).toBe('Keepstar');
    expect(citadelKind('Metenox Moon Drill')).toBeNull();
    expect(citadelKind(null)).toBeNull();
  });

  it('lists the kinds biggest first, with how many, leaving out stations and others', () => {
    const summary = citadelSummary([
      structure(1, 'Astrahus'),
      structure(2, 'Fortizar'),
      structure(3, null),
      structure(4, "'Horizon' Fortizar"),
      structure(5, 'Keepstar'),
      structure(6, 'Pharolux Cyno Beacon'),
    ]);
    expect(summary.map((k) => [k.kind, k.count])).toEqual([
      ['Keepstar', 1],
      ['Fortizar', 2],
      ['Astrahus', 1],
    ]);
  });
});
