'use client';

import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { Panel, useReactFlow } from '@xyflow/react';
import { useQuery } from '@tanstack/react-query';
import { buildPath, routes, type MapDto } from '@darkbeacon/shared';
import {
  Bookmark,
  Flame,
  History,
  Info,
  LocateFixed,
  Map as MinimapIcon,
  Maximize,
  MessageSquareText,
  Minus,
  Plus,
  ScanSearch,
} from 'lucide-react';
import { api } from '../lib/api';
import { useMapSettings } from '../lib/useMapSettings';
import type { MapPermissions } from '../lib/roles';
import { Dialog, DialogContent, IconButton } from '../ui';
import { BookmarkLabelSettings } from './BookmarkSettings';
import { MapLegend } from './MapLegend';
import { EvictionsSheet } from './evictions/EvictionsSheet';
import { openIntelChannels } from './chat/reports';
import { openSiteChecks } from './checks/useSiteChecks';
import { DEFAULT_CANVAS_PREFS, setCanvasPrefs, useCanvasPrefs } from './canvas/prefs';
import styles from './MapControls.module.css';

interface Props {
  mapId: string;
  can: MapPermissions;
  onSelectSystem(solarSystemId: number): void;
  /** Fit the whole chain (F). */
  onFit(): void;
  /** Center on my character (C). */
  onCenterMe(): void;
  /** One of my characters is on the map. */
  located: boolean;
  legend: boolean;
  onLegend(open: boolean): void;
  /** Public views: no bookmark labels (they need an account) and no "center on me". */
  readOnly?: boolean;
}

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

/** Zoom, fit the chain, center on me, bookmark labels and the legend, bottom left of the canvas. */
export function MapControls({
  mapId,
  can,
  onSelectSystem,
  onFit,
  onCenterMe,
  located,
  legend,
  onLegend,
  readOnly = false,
}: Props) {
  const rf = useReactFlow();
  const legendId = useId();
  const [labels, setLabels] = useState(false);
  const [evictions, setEvictions] = useState(false);
  const settings = useMapSettings();
  const barRef = useRef<HTMLDivElement>(null);
  const legendAt = useBeside(barRef, legend);

  useEffect(() => {
    if (!legend) return;
    const close = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onLegend(false);
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [legend, onLegend]);

  return (
    <Panel position="bottom-left" className={styles.panel}>
      {!readOnly && (
        <EvictionsSheet
          mapId={mapId}
          open={evictions}
          onOpenChange={setEvictions}
          onSelectSystem={onSelectSystem}
        />
      )}
      <div
        ref={barRef}
        className={styles.bar}
        role="toolbar"
        aria-label="Map view"
        aria-orientation="vertical"
      >
        <IconButton
          tooltipSide="right"
          size="sm"
          className={styles.zoom}
          label="Zoom in"
          icon={<Plus />}
          onClick={() => void rf.zoomIn({ duration: 150 })}
        />
        <IconButton
          tooltipSide="right"
          size="sm"
          className={styles.zoom}
          label="Zoom out"
          icon={<Minus />}
          onClick={() => void rf.zoomOut({ duration: 150 })}
        />
        <span className={styles.divider} aria-hidden />
        <IconButton
          tooltipSide="right"
          size="sm"
          label="Fit chain"
          shortcut="F"
          icon={<Maximize />}
          onClick={onFit}
        />
        {!readOnly && (
          <IconButton
            tooltipSide="right"
            size="sm"
            label="Center on me"
            shortcut="C"
            icon={<LocateFixed />}
            data-muted={!located || undefined}
            onClick={onCenterMe}
          />
        )}
        <span className={styles.divider} aria-hidden />
        {!readOnly && (
          <Dialog open={labels} onOpenChange={setLabels}>
            <IconButton
              tooltipSide="right"
              size="sm"
              label="Bookmark labels"
              icon={<Bookmark />}
              onClick={() => setLabels(true)}
            />
            {labels && <BookmarkDialog mapId={mapId} can={can} />}
          </Dialog>
        )}
        {!readOnly && (
          <IconButton
            tooltipSide="right"
            size="sm"
            label="Site alerts"
            icon={<ScanSearch />}
            aria-haspopup="dialog"
            onClick={openSiteChecks}
          />
        )}
        {!readOnly && (
          <IconButton
            tooltipSide="right"
            size="sm"
            label="Evictions"
            icon={<Flame />}
            aria-haspopup="dialog"
            onClick={() => setEvictions(true)}
          />
        )}
        {!readOnly && (
          <IconButton
            tooltipSide="right"
            size="sm"
            label="Intel channels"
            icon={<MessageSquareText />}
            aria-haspopup="dialog"
            onClick={openIntelChannels}
          />
        )}
        {!readOnly && (
          <IconButton
            tooltipSide="right"
            size="sm"
            label="History"
            icon={<History />}
            aria-haspopup="dialog"
            onClick={() => settings.show('history')}
          />
        )}
        {!readOnly && <MinimapToggle />}
        <IconButton
          tooltipSide="right"
          size="sm"
          label={legend ? 'Hide the legend' : 'Show the legend'}
          shortcut="L"
          icon={<Info />}
          aria-expanded={legend}
          aria-controls={legend ? legendId : undefined}
          data-active={legend || undefined}
          onClick={() => onLegend(!legend)}
        />
      </div>
      {legend &&
        legendAt &&
        createPortal(
          <div className={styles.legendHost} style={legendAt}>
            <MapLegend id={legendId} />
          </div>,
          document.body,
        )}
    </Panel>
  );
}

/**
 * Where the legend stands: beside the toolbar, its bottom on the toolbar's. It is drawn outside
 * the canvas, whose layer sits under the widget windows, so it is never hidden behind them.
 */
function useBeside(ref: RefObject<HTMLElement | null>, open: boolean): CSSProperties | null {
  const [at, setAt] = useState<CSSProperties | null>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const bar = ref.current?.getBoundingClientRect();
      if (!bar) return;
      setAt({ left: bar.right + 8, bottom: window.innerHeight - bar.bottom });
    };
    place();
    window.addEventListener('resize', place);
    const observer = typeof ResizeObserver === 'undefined' || !ref.current ? null : new ResizeObserver(place);
    if (ref.current) observer?.observe(ref.current);
    return () => {
      window.removeEventListener('resize', place);
      observer?.disconnect();
    };
  }, [ref, open]);
  // Derived from `open`: a position measured earlier is not served once the legend is closed.
  return open ? at : null;
}

/** Shows or hides the minimap (in its default corner; the corner is chosen in the canvas settings). */
function MinimapToggle() {
  const { minimap } = useCanvasPrefs();
  const on = minimap !== 'off';
  return (
    <IconButton
      tooltipSide="right"
      size="sm"
      label={on ? 'Hide the minimap' : 'Show the minimap'}
      icon={<MinimapIcon />}
      aria-pressed={on}
      data-active={on || undefined}
      onClick={() => setCanvasPrefs({ minimap: on ? 'off' : DEFAULT_CANVAS_PREFS.minimap })}
    />
  );
}
