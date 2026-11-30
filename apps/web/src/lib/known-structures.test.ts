import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import type { KnownStructureDto } from '@darkbeacon/shared';
import { citadelKind, citadelSummary, prefetchKnownStructures } from './known-structures';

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

describe('looking a system up ahead of time', () => {
  afterEach(() => vi.unstubAllGlobals());

  const answer = (structures: KnownStructureDto[]) =>
    vi.fn<typeof globalThis.fetch>(async () => Response.json({ structures, access: null }));

  it('asks once for a known-space system and reads the landings again when it finds mine', async () => {
    const fetch = answer([{ ...structure(1, 'Keepstar'), source: 'access' }]);
    vi.stubGlobal('fetch', fetch);
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    prefetchKnownStructures(client, 30000144);
    await vi.waitFor(() => expect(invalidate).toHaveBeenCalled());
    expect(String(fetch.mock.calls[0]![0])).toContain('systems=30000144');
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['universe', 'structures', 'systems'] });
    prefetchKnownStructures(client, 30000144);
    await Promise.resolve();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('leaves wormhole space and lookups without my structures alone', async () => {
    const fetch = answer([structure(1, 'Keepstar')]);
    vi.stubGlobal('fetch', fetch);
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    prefetchKnownStructures(client, 31000771);
    expect(fetch).not.toHaveBeenCalled();
    prefetchKnownStructures(client, 30000142);
    await vi.waitFor(() => expect(client.getQueryData(['universe', 'structures', '30000142'])).toBeTruthy());
    expect(invalidate).not.toHaveBeenCalled();
  });
});
