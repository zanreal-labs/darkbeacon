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
  History,
  Info,
  LocateFixed,
  Map as MinimapIcon,
  Maximize,
  Minus,
  Plus,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import { useMapSettings } from '../lib/useMapSettings';
import type { MapPermissions } from '../lib/roles';
import { Dialog, DialogContent, IconButton } from '../ui';
import { BookmarkLabelSettings } from './BookmarkSettings';
import { MapLegend } from './MapLegend';
import { DEFAULT_CANVAS_PREFS, setCanvasPrefs, useCanvasPrefs } from './canvas/prefs';
import styles from './MapControls.module.css';

interface Props {
  mapId: string;
  can: MapPermissions;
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

/**
 * Zoom, fit the chain, center on me, bookmark labels and the legend, bottom left of the canvas. On
 * phones the bar folds into one button, so it never covers the map; it opens over the canvas and
 * closes on a tap anywhere else or once one of its actions ran.
 */
export function MapControls({
  mapId,
  can,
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
  const settings = useMapSettings();
  const barRef = useRef<HTMLDivElement>(null);
  const legendAt = useBeside(barRef, legend);
  // Phones only (the toggle is hidden elsewhere): the bar is open.
  const [open, setOpen] = useState(false);
  const toolsId = useId();
  // Every action closes the folded bar on a phone (the desktop bar has nothing to close).
  const then = (action: () => void) => (): void => {
    action();
    setOpen(false);
  };

  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!barRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', outside, true);
    window.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('keydown', escape);
    };
  }, [open]);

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
      <div ref={barRef} className={styles.tools} data-open={open || undefined}>
        <IconButton
          className={styles.toggle}
          label={open ? 'Close the map tools' : 'Map tools'}
          tooltip={false}
          icon={open ? <X /> : <SlidersHorizontal />}
          aria-expanded={open}
          aria-controls={toolsId}
          onClick={() => setOpen(!open)}
        />
        <div
          id={toolsId}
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
            label="Fit chain (F)"
            icon={<Maximize />}
            onClick={then(onFit)}
          />
          {!readOnly && (
            <IconButton
              tooltipSide="right"
              size="sm"
              label="Center on me (C)"
              icon={<LocateFixed />}
              data-muted={!located || undefined}
              onClick={then(onCenterMe)}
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
                onClick={then(() => setLabels(true))}
              />
              {labels && <BookmarkDialog mapId={mapId} can={can} />}
            </Dialog>
          )}
          {!readOnly && (
            <IconButton
              tooltipSide="right"
              size="sm"
              label="History"
              icon={<History />}
              aria-haspopup="dialog"
              onClick={then(() => settings.show('history'))}
            />
          )}
          {!readOnly && <MinimapToggle onToggle={() => setOpen(false)} />}
          <IconButton
            tooltipSide="right"
            size="sm"
            label={legend ? 'Hide the legend (L)' : 'Show the legend (L)'}
            icon={<Info />}
            aria-expanded={legend}
            aria-controls={legend ? legendId : undefined}
            data-active={legend || undefined}
            onClick={then(() => onLegend(!legend))}
          />
        </div>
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
function MinimapToggle({ onToggle }: { onToggle(): void }) {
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
      onClick={() => {
        setCanvasPrefs({ minimap: on ? 'off' : DEFAULT_CANVAS_PREFS.minimap });
        onToggle();
      }}
    />
  );
}
