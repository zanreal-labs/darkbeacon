'use client';

import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { routes, type KnownStructureDto, type KnownStructuresDto } from '@darkbeacon/shared';
import { api } from './api';
import { hereForReturn, relinkHref } from './scope-health';
import { useMe } from './session';

/** The server answers for at most this many systems at once. */
const MAX_SYSTEMS = 25;

const EMPTY: ReadonlyMap<number, readonly KnownStructureDto[]> = new Map();

/** As long as an answer is fresh: the server keeps each character's search as long. */
const FRESH_MS = 15 * 60_000;

const knownKey = (ids: readonly number[]) => ['universe', 'structures', ids.join(',')];

/**
 * Asks the server for these systems; each lookup also keeps the structures my characters may use
 * there for the jump planner, so when any turn up the planner's landings are read again.
 */
async function fetchKnown(client: QueryClient, ids: readonly number[], signal?: AbortSignal) {
  const data = await api<KnownStructuresDto>(`${routes.routing.structures.path}?systems=${ids.join(',')}`, {
    signal,
  });
  if (data.structures.some((s) => s.source === 'access'))
    void client.invalidateQueries({ queryKey: ['universe', 'structures', 'systems'] });
  return data;
}

/** Known space only: wormhole space has no structure search worth asking for. */
export const isKnownSpaceSystem = (id: number) => id >= 30_000_000 && id < 31_000_000;

/**
 * Looks a known-space system up ahead of time (hovering it, adding it to a map): what it finds
 * is ready for System info, and the structures my characters may use there are kept for the
 * jump planner. Answers still fresh are not asked for again.
 */
export function prefetchKnownStructures(client: QueryClient, solarSystemId: number): void {
  if (!isKnownSpaceSystem(solarSystemId)) return;
  const ids = [solarSystemId];
  void client
    .prefetchQuery({
      queryKey: knownKey(ids),
      queryFn: ({ signal }) => fetchKnown(client, ids, signal),
      staleTime: FRESH_MS,
      retry: false,
    })
    .catch(() => undefined);
}

/** Systems looked up in this page's life, so a range seen again is not asked for again. */
const lookedUp = new Set<number>();
/** Systems asked for at once (the server's most). */
const LOOKUP_BATCH = MAX_SYSTEMS;
/** Most systems of one range looked up (nearest first). */
const RANGE_LOOKUPS = 400;

/**
 * Looks up the known-space systems given (a jump range, nearest first) that this page has not
 * yet: each lookup keeps what my characters may use there, so the planner's filter learns of the
 * structures in range. One batch at a time; a new range stops the old one. Says how many are left.
 */
export function useRangeLookups(solarSystemIds: readonly number[], enabled: boolean): number {
  const client = useQueryClient();
  const [left, setLeft] = useState(0);
  const key = enabled ? solarSystemIds.join(',') : '';
  useEffect(() => {
    if (!key) return;
    const wanted = key
      .split(',')
      .map(Number)
      .filter((id) => isKnownSpaceSystem(id) && !lookedUp.has(id))
      .slice(0, RANGE_LOOKUPS);
    if (wanted.length === 0) return;
    const abort = new AbortController();
    void (async () => {
      for (let at = 0; at < wanted.length && !abort.signal.aborted; at += LOOKUP_BATCH) {
        setLeft(wanted.length - at);
        const batch = wanted.slice(at, at + LOOKUP_BATCH);
        try {
          await client.fetchQuery({
            queryKey: knownKey([...batch].sort((a, b) => a - b)),
            queryFn: ({ signal }) =>
              fetchKnown(
                client,
                [...batch].sort((a, b) => a - b),
                signal,
              ),
            staleTime: FRESH_MS,
            retry: false,
          });
          for (const id of batch) lookedUp.add(id);
        } catch {
          // EVE or the server did not answer: these are asked for again with the next range.
          if (abort.signal.aborted) return;
        }
      }
      if (!abort.signal.aborted) setLeft(0);
    })();
    return () => {
      abort.abort();
      setLeft(0);
    };
  }, [key, client]);
  return left;
}

/**
 * Stations and Upwell structures EVE knows in these systems (NPC stations, public structures and
 * those my characters may use), by system. Not the map's own structure notes.
 */
export function useKnownStructures(systemIds: readonly number[], enabled = true) {
  const client = useQueryClient();
  const ids = useMemo(() => [...new Set(systemIds)].sort((a, b) => a - b).slice(0, MAX_SYSTEMS), [systemIds]);
  const query = useQuery({
    queryKey: knownKey(ids),
    queryFn: ({ signal }) => fetchKnown(client, ids, signal),
    enabled: enabled && ids.length > 0,
    staleTime: FRESH_MS,
    retry: false,
  });
  const bySystem = useMemo(() => {
    if (!query.data) return EMPTY;
    const map = new Map<number, KnownStructureDto[]>();
    for (const s of query.data.structures) {
      const list = map.get(s.solarSystemId);
      if (list) list.push(s);
      else map.set(s.solarSystemId, [s]);
    }
    return map;
  }, [query.data]);
  return { bySystem, access: query.data?.access ?? null, isLoading: query.isLoading };
}

/**
 * EVE sign-in that adds the Structures permission to the main character (keeping the extras it
 * already has), back to this page: what EVE's in-game map shows needs it through ESI too.
 */
export function useStructuresGrantHref(): string {
  const me = useMe();
  const characters = me.data?.characters ?? [];
  const main = characters.find((c) => c.id === me.data?.account?.mainCharacterId) ?? characters[0];
  return relinkHref(hereForReturn(), [...new Set([...(main?.extras ?? []), 'structures' as const])]);
}

/** What a structure is, for a list: its type ("Fortizar"), or "NPC station"; null when unknown. */
export function structureKindText(s: Pick<KnownStructureDto, 'typeName' | 'source'>): string | null {
  return s.typeName ?? (s.source === 'npc' ? 'NPC station' : null);
}

/** A structure's own name: EVE names them "<System> - <Name>", the system is already on screen. */
export function structureLabel(s: KnownStructureDto, systemName: string): string {
  const prefix = `${systemName} - `;
  return s.name.startsWith(prefix) ? s.name.slice(prefix.length) : s.name;
}

/**
 * The kinds of Upwell structure a pilot docks at, biggest first, each with the type names that
 * count as it (faction Fortizars and the Palatine Keepstar are their kind).
 */
export const CITADEL_KINDS: ReadonlyArray<{ kind: string; match: RegExp }> = [
  { kind: 'Keepstar', match: /Keepstar$/ },
  { kind: 'Fortizar', match: /Fortizar$/ },
  { kind: 'Astrahus', match: /^Astrahus$/ },
  { kind: 'Sotiyo', match: /^Sotiyo$/ },
  { kind: 'Azbel', match: /^Azbel$/ },
  { kind: 'Raitaru', match: /^Raitaru$/ },
  { kind: 'Tatara', match: /^Tatara$/ },
  { kind: 'Athanor', match: /^Athanor$/ },
];

/** The kind of a structure type ("'Moreau' Fortizar" is a Fortizar); null for others and stations. */
export function citadelKind(typeName: string | null): string | null {
  if (!typeName) return null;
  return CITADEL_KINDS.find((k) => k.match.test(typeName))?.kind ?? null;
}

/** How many of each kind a system has, biggest kind first; kinds it has none of are left out. */
export function citadelSummary(
  structures: readonly KnownStructureDto[],
): Array<{ kind: string; count: number; structures: KnownStructureDto[] }> {
  const by = new Map<string, KnownStructureDto[]>();
  for (const s of structures) {
    const kind = citadelKind(s.typeName);
    if (kind) by.set(kind, [...(by.get(kind) ?? []), s]);
  }
  return CITADEL_KINDS.filter((k) => by.has(k.kind)).map((k) => ({
    kind: k.kind,
    count: by.get(k.kind)!.length,
    structures: by.get(k.kind)!,
  }));
}
