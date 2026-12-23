'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ExternalLink, Flame, LocateFixed } from 'lucide-react';
import {
  pingPlace,
  routes,
  threatLosses,
  WormholeDestination,
  type EvictionsDto,
  type UniverseSystemDto,
} from '@darkbeacon/shared';
import { api } from '../../lib/api';
import { ago, formatIsk, images, zkill } from '../../lib/intel';
import { useUniverseSystems } from '../../lib/universe';
import { ClassPill } from '../../reference/WormholeReference';
import {
  Avatar,
  Button,
  DialogPanel,
  EmptyState,
  ErrorState,
  IconButton,
  Row,
  Rows,
  SheetHeader,
  SkeletonRows,
} from '../../ui';
import { usePlaceMap } from '../alerts/pingPlaces';
import { useMapTool } from '../tools';
import styles from './evictions.module.css';

/** Past evictions shown before "Show more". */
const SHOWN = 10;
const NO_IDS: readonly number[] = [];

type Eviction = EvictionsDto['evictions'][number];

function SystemClass({ info }: { info: UniverseSystemDto | undefined }) {
  const destination = WormholeDestination.safeParse(`c${info?.whClass}`);
  return destination.success ? <ClassPill destination={destination.data} /> : null;
}

/**
 * Wormhole evictions, those going on first, then the ones of the last two weeks: where, what fell,
 * who did it. A system on the open map is written by its place there and shown on it.
 */
export function EvictionsSheet({
  mapId,
  onSelectSystem,
}: {
  mapId: string;
  onSelectSystem(solarSystemId: number): void;
}) {
  const [open, setOpen] = useMapTool('evictions');
  const query = useQuery({
    enabled: open,
    queryKey: ['intel', 'evictions'],
    queryFn: ({ signal }) => api<EvictionsDto>(routes.intel.evictions.path, { signal }),
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
  const [all, setAll] = useState(false);
  const map = usePlaceMap(mapId);
  const evictions = query.data?.evictions;
  const systems = useUniverseSystems(
    evictions ? [...new Set(evictions.map((e) => e.solarSystemId))] : NO_IDS,
  );
  const ongoing = evictions?.filter((e) => e.ongoing) ?? [];
  const past = evictions?.filter((e) => !e.ongoing) ?? [];

  const row = (e: Eviction) => {
    const info = systems.get(e.solarSystemId);
    const onMap = map?.systems.some((s) => s.solarSystemId === e.solarSystemId && s.visible) ?? false;
    const [first, ...others] = e.groups;
    const when = ago(e.lastAt);
    return (
      <Row
        key={`${e.solarSystemId}:${e.since}`}
        leading={
          <Avatar
            shape="rounded"
            size={40}
            name={first?.entity.name ?? '?'}
            src={first ? images[first.kind](first.entity.id, 64) : null}
            srcSet={first ? `${images[first.kind](first.entity.id, 128)} 2x` : undefined}
          />
        }
        title={
          <span className={styles.title}>
            <SystemClass info={info} />
            <span>{pingPlace(e.solarSystemId, map, info?.name)}</span>
          </span>
        }
        meta={
          <span className={styles.meta}>
            {first && (
              <span>
                by {first.entity.name}
                {others.length > 0 && ` +${others.length}`}
              </span>
            )}
            <span>{threatLosses(e)}</span>
          </span>
        }
        actions={
          <>
            <span className={styles.side}>
              <span className={styles.value}>{formatIsk(e.value)}</span>
              <span>{when === 'now' ? 'now' : `${when} ago`}</span>
            </span>
            {onMap ? (
              <IconButton
                size="sm"
                label="Show on the map"
                icon={<LocateFixed />}
                onClick={() => {
                  setOpen(false);
                  onSelectSystem(e.solarSystemId);
                }}
              />
            ) : (
              <IconButton asChild size="sm" label="zKillboard" icon={<ExternalLink />}>
                <a href={zkill.system(e.solarSystemId)} target="_blank" rel="noreferrer" />
              </IconButton>
            )}
          </>
        }
      />
    );
  };

  return (
    <DialogPanel open={open} onOpenChange={setOpen} width={520} aria-describedby={undefined}>
      <SheetHeader title="Evictions" />
      <div className={styles.body}>
        {query.isError && !evictions ? (
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        ) : !evictions ? (
          <SkeletonRows count={6} avatar={false} />
        ) : evictions.length === 0 ? (
          <EmptyState compact icon={<Flame />} title="No evictions in the last two weeks" />
        ) : (
          <>
            {ongoing.length > 0 && (
              <section aria-label="Live">
                <h3 className={styles.heading} data-live>
                  Live
                </h3>
                <Rows>{ongoing.map(row)}</Rows>
              </section>
            )}
            {past.length > 0 && (
              <section aria-label="Recent">
                <h3 className={styles.heading}>Recent</h3>
                <Rows>{past.slice(0, all ? undefined : SHOWN).map(row)}</Rows>
                {!all && past.length > SHOWN && (
                  <Button variant="ghost" className={styles.more} onClick={() => setAll(true)}>
                    Show more
                  </Button>
                )}
              </section>
            )}
          </>
        )}
      </div>
    </DialogPanel>
  );
}
