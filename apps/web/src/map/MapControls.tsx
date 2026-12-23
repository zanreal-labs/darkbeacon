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
import { Info, LocateFixed, Map as MinimapIcon, Maximize, Minus, Plus } from 'lucide-react';
import { IconButton } from '../ui';
import { MapLegend } from './MapLegend';
import { DEFAULT_CANVAS_PREFS, setCanvasPrefs, useCanvasPrefs } from './canvas/prefs';
import styles from './MapControls.module.css';

interface Props {
  /** Fit the whole chain (F). */
  onFit(): void;
  /** Center on my character (C). */
  onCenterMe(): void;
  /** One of my characters is on the map. */
  located: boolean;
  legend: boolean;
  onLegend(open: boolean): void;
  /** Public views: no "center on me" and no minimap switch. */
  readOnly?: boolean;
}

/**
 * What moves or shows the canvas, bottom left of it: zoom, fit the chain, center on me, the minimap
 * and the legend. Everything else of the map is in the main menu (`shell/MapTools.tsx`).
 */
export function MapControls({ onFit, onCenterMe, located, legend, onLegend, readOnly = false }: Props) {
  const rf = useReactFlow();
  const legendId = useId();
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
