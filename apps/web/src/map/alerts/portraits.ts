'use client';

import { useQuery } from '@tanstack/react-query';
import { routes, type EveSearchResultDto } from '@darkbeacon/shared';
import { api } from '../../lib/api';

/**
 * A character's id by their exact name (a ping's FC and sender are kept as names), for their
 * portrait; null while unknown or when the name is no character. Asked once per name.
 */
export function useCharacterId(name: string | null | undefined): number | null {
  const q = name?.trim() ?? '';
  const found = useQuery({
    queryKey: ['character-id', q.toLowerCase()],
    queryFn: async () => {
      const r = await api<EveSearchResultDto>(
        `${routes.eve.search.path}?${new URLSearchParams({ category: 'character', q })}`,
      );
      return r.results.find((e) => e.name.toLowerCase() === q.toLowerCase())?.id ?? null;
    },
    enabled: q.length > 0,
    staleTime: Infinity,
    retry: false,
  });
  return found.data ?? null;
}
