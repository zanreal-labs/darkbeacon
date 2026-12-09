'use client';

import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  buildPath,
  DOCK_STRUCTURE_LABELS,
  DOCK_STRUCTURE_TYPES,
  dockStructureOf,
  routes,
  STRUCTURE_TYPES,
  type DockStructure,
  type StructureDto,
  type StructureSystemsDto,
} from '@darkbeacon/shared';
import { api } from '../lib/api';
import type { LandingKind } from './settings';

/** Systems with a structure the pilot lands at, and the type ids of the chosen kinds in each. */
export interface DockSystems {
  bySystem: ReadonlyMap<number, ReadonlySet<number>>;
  /** `scope`: the public catalogue was never read (no character granted the structure reads). */
  access: StructureSystemsDto['access'];
  /** False while an answer the plan waits for is still coming. */
  ready: boolean;
}

const NONE: ReadonlyMap<number, ReadonlySet<number>> = new Map();

/** Type ids by the name the game gives them, for map structures added by hand without an id. */
const TYPE_BY_NAME = new Map(Object.entries(STRUCTURE_TYPES).map(([id, name]) => [name.toLowerCase(), +id]));

/** The type of a structure noted on a map: its type id, else that of the type name it was given. */
export function mapStructureType(s: Pick<StructureDto, 'typeId' | 'typeName'>): number | null {
  return s.typeId ?? TYPE_BY_NAME.get(s.typeName.trim().toLowerCase()) ?? null;
}

/**
 * Where the chosen kinds of Upwell structures stand: public ones from the shared catalogue
 * (`GET /api/universe/structures/systems`) and those noted on the planner's map (its structure
 * intel, `GET /api/maps/:mapId/structures`, which only its viewers read). Asked for only when a
 * structure kind is chosen; a map that does not answer leaves its intel out.
 */
export function useDockSystems(landAt: readonly LandingKind[], mapId: string | null): DockSystems {
  const kinds = useMemo(() => landAt.filter((k): k is DockStructure => k !== 'station'), [landAt]);
  const types = useMemo(() => kinds.flatMap((k) => DOCK_STRUCTURE_TYPES[k]), [kinds]);
  const wanted = kinds.length > 0;
  const catalogue = useQuery({
    queryKey: ['universe', 'structures', 'systems', types.join(',')],
    queryFn: ({ signal }) =>
      api<StructureSystemsDto>(`${routes.routing.structureSystems.path}?types=${types.join(',')}`, {
        signal,
      }),
    enabled: wanted,
    staleTime: 30 * 60_000,
    retry: false,
  });
  const intel = useQuery({
    queryKey: ['maps', mapId, 'structures'],
    queryFn: ({ signal }) =>
      api<StructureDto[]>(buildPath(routes.structures.listMap.path, { mapId: mapId! }), { signal }),
    enabled: wanted && mapId !== null,
    staleTime: 5 * 60_000,
    retry: false,
  });
  const bySystem = useMemo(() => {
    if (!wanted) return NONE;
    const map = new Map<number, Set<number>>();
    const add = (system: number, typeId: number | null) => {
      const kind = typeId === null ? null : dockStructureOf(typeId);
      if (kind === null || !kinds.includes(kind)) return;
      const set = map.get(system);
      if (set) set.add(typeId!);
      else map.set(system, new Set([typeId!]));
    };
    for (const s of catalogue.data?.systems ?? [])
      for (const typeId of s.typeIds) add(s.solarSystemId, typeId);
    for (const s of intel.data ?? []) add(s.solarSystemId, mapStructureType(s));
    return map;
  }, [wanted, kinds, catalogue.data, intel.data]);
  const settled = (q: { isPending: boolean; isError: boolean }) => !q.isPending || q.isError;
  return {
    bySystem,
    access: catalogue.data?.access ?? null,
    ready: !wanted || (settled(catalogue) && (mapId === null || settled(intel))),
  };
}

/** What a jump that lands without a dock says: "no station", "no Keepstar", or "no dock". */
export function missLabel(landAt: readonly LandingKind[]): string {
  if (landAt.length !== 1) return 'no dock';
  const only = landAt[0]!;
  if (only === 'station') return 'no station';
  return only === 'other' ? 'no dock' : `no ${DOCK_STRUCTURE_LABELS[only]}`;
}

/**
 * The chosen kinds of Upwell structures standing in a system, as a leg names them by type, in the
 * order the kinds are offered ("Keepstar, 'Horizon' Fortizar"); null for none. NPC stations are
 * the Docks fact's already.
 */
export function landingText(
  landAt: readonly LandingKind[],
  typeIds: ReadonlySet<number> | undefined,
): string | null {
  const names = landAt.flatMap((k) =>
    k === 'station'
      ? []
      : DOCK_STRUCTURE_TYPES[k]
          .filter((id) => typeIds?.has(id))
          .map((id) => STRUCTURE_TYPES[id] ?? `Type ${id}`),
  );
  return names.length > 0 ? names.join(', ') : null;
}

/** Where a jump lands, as one fact: what it lands at ("Fortizar"), or what it lacks ("no Fortizar"). */
export interface LandingFact {
  at: string | null;
  miss: string | null;
}

/**
 * Where a jump lands, as the pilot asked: the chosen kinds standing in the system ("Fortizar", or
 * "NPC station" when stations count and one is there), else what it lacks ("no Fortizar"). Both
 * come from the same structures the route was planned with, so a leg never says both; nothing
 * when the pilot lands anywhere.
 */
export function landingOf(
  landAt: readonly LandingKind[],
  typeIds: ReadonlySet<number> | undefined,
  station: boolean,
): LandingFact {
  if (landAt.length === 0) return { at: null, miss: null };
  const at = landingText(landAt, typeIds) ?? (station && landAt.includes('station') ? 'NPC station' : null);
  return { at, miss: at === null ? missLabel(landAt) : null };
}
