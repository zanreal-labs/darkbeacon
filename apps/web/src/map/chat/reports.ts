'use client';

import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { buildPath, freshReports, routes, type ChatReportDto, type ChatReportsDto } from '@darkbeacon/shared';
import { api } from '../../lib/api';
import { useConnectionStatus, useRealtime } from '../../lib/RealtimeProvider';

const reportsKey = (mapId: string) => ['intel', mapId, 'reports'] as const;

/** What the map's intel channels said in the last hour, newest first, live. */
export function useChatReports(mapId: string, enabled = true): readonly ChatReportDto[] | undefined {
  const client = useRealtime();
  const queryClient = useQueryClient();
  const status = useConnectionStatus();
  const query = useQuery({
    enabled,
    queryKey: reportsKey(mapId),
    queryFn: () => api<ChatReportsDto>(buildPath(routes.intel.reports.path, { mapId })),
    staleTime: 30_000,
  });
  useEffect(
    () =>
      client.onReport(`map:${mapId}`, ({ report }) => {
        queryClient.setQueryData<ChatReportsDto>(reportsKey(mapId), (old) =>
          old && !old.reports.some((r) => r.id === report.id)
            ? { reports: [report, ...old.reports].sort((a, b) => b.time - a.time) }
            : old,
        );
      }),
    [client, mapId, queryClient],
  );
  // What was said while the connection was down.
  useEffect(() => {
    if (status === 'open' && enabled) void queryClient.invalidateQueries({ queryKey: reportsKey(mapId) });
  }, [status, enabled, mapId, queryClient]);
  return query.data?.reports;
}

/** The fresh reports of each system: its Intel tag, gone after 15 minutes. */
export function useFreshReports(
  reports: readonly ChatReportDto[] | undefined,
): ReadonlyMap<number, ChatReportDto[]> {
  const [now, setNow] = useState(() => Date.now());
  const some = !!reports && reports.length > 0;
  useEffect(() => {
    if (!some) return;
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, [some]);
  return useMemo(() => freshReports(reports ?? [], Math.max(now, reports?.[0]?.time ?? 0)), [reports, now]);
}

export const OPEN_CHAT_EVENT = 'dbk:open-intel-channels';

/** Opens the Intel channels sheet (the map controls). */
export function openIntelChannels(): void {
  window.dispatchEvent(new CustomEvent(OPEN_CHAT_EVENT));
}
