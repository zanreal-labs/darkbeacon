'use client';

import { useQuery } from '@tanstack/react-query';
import { buildPath, routes, type MapDto } from '@darkbeacon/shared';
import { api } from '../lib/api';
import type { MapPermissions } from '../lib/roles';
import { Dialog, DialogContent } from '../ui';
import { BookmarkLabelSettings } from './BookmarkSettings';
import { EvictionsSheet } from './evictions/EvictionsSheet';
import { useMapTool } from './tools';

function BookmarkDialog({ mapId, can }: { mapId: string; can: MapPermissions }) {
  const map = useQuery({
    queryKey: ['map-by-id', mapId],
    queryFn: () => api<MapDto>(buildPath(routes.maps.get.path, { mapId })),
    staleTime: 0,
  });
  return (
    <DialogContent
      title="Bookmark labels"
      description="The short label above each system, ready to paste into your in-game bookmark."
      width={640}
    >
      {map.data ? <BookmarkLabelSettings map={map.data} canManage={can.manage} canEdit={can.edit} /> : null}
    </DialogContent>
  );
}

/** Evictions and Bookmark labels, opened from the main menu. */
export function MapToolDialogs({
  mapId,
  can,
  onSelectSystem,
}: {
  mapId: string;
  can: MapPermissions;
  onSelectSystem(solarSystemId: number): void;
}) {
  const [evictions, setEvictions] = useMapTool('evictions');
  const [labels, setLabels] = useMapTool('bookmark-labels');
  return (
    <>
      <EvictionsSheet
        mapId={mapId}
        open={evictions}
        onOpenChange={setEvictions}
        onSelectSystem={onSelectSystem}
      />
      <Dialog open={labels} onOpenChange={setLabels}>
        {labels && <BookmarkDialog mapId={mapId} can={can} />}
      </Dialog>
    </>
  );
}
