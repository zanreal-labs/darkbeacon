'use client';

import {
  useCallback,
  useEffect,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { PanelDrawer, usePhone, type DrawerStop } from '../../ui';
import { readStored, WIDTH_KEY, writeStored } from '../widgets/storage';
import styles from './panel.module.css';

export const PANEL_WIDTH = { default: 380, min: 320, max: 640 };

const isWidth = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const clampWidth = (w: number) =>
  Math.round(
    Math.min(
      Math.max(w, PANEL_WIDTH.min),
      Math.min(PANEL_WIDTH.max, typeof window === 'undefined' ? Infinity : window.innerWidth - 240),
    ),
  );

/** The sidebar's remembered width, with a setter that keeps it in bounds and stores it. */
export function usePanelWidth() {
  const [width, setWidthState] = useState(() =>
    clampWidth(
      (typeof window === 'undefined' ? null : readStored(WIDTH_KEY, isWidth)) ?? PANEL_WIDTH.default,
    ),
  );
  const setWidth = useCallback((w: number, persist = true) => {
    const next = clampWidth(w);
    setWidthState(next);
    if (persist) writeStored(WIDTH_KEY, next);
  }, []);
  return [width, setWidth] as const;
}

interface Props {
  /** What the sidebar is about, for screen readers ("System", "Connection"). */
  label: string;
  /** Shown, or hidden with the top bar's toggle while the selection stays. */
  open: boolean;
  /** A new value (another selection) puts a phone sheet back at its peek stop. */
  resetKey: string | number;
  /** The header, always in view; on phones `phone` is true and it is the sheet's header. */
  header(phone: boolean): ReactNode;
  /** Phones: the sheet dragged down past its peek stop or Escape (as the header's X). */
  onClose(): void;
  /** One quiet line under the header. */
  note?: ReactNode;
  /** Pixels of the canvas the sidebar covers: its width on wide screens, the sheet on phones. */
  onCover(cover: { right: number; bottom: number }): void;
  children: ReactNode;
}

/**
 * The connection panel's shell, as Wanderer's "Connection Info" sidebar: docked to the right on
 * wide screens (resizable from its left edge, width remembered); on phones the map's panel sheet
 * (ui's PanelDrawer) with peek, half and full stops. The selected system's data lives in the map
 * widgets instead.
 */
export function PanelShell({ label, open, resetKey, header, note, onCover, onClose, children }: Props) {
  const phone = usePhone();
  const [width, setWidth] = usePanelWidth();
  const [stop, setStop] = useState<DrawerStop>('peek');

  // A new selection on a phone starts at the peek stop.
  const [seen, setSeen] = useState(resetKey);
  if (seen !== resetKey) {
    setSeen(resetKey);
    if (stop !== 'peek') setStop('peek');
  }

  useEffect(() => {
    if (!open) onCover({ right: 0, bottom: 0 });
    else if (!phone) onCover({ right: width, bottom: 0 });
  }, [open, phone, width, onCover]);
  const coverSheet = useCallback((bottom: number) => onCover({ right: 0, bottom }), [onCover]);

  // Resizing from the left edge.
  const startResize = (e: ReactPointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = width;
    const target = e.currentTarget as HTMLElement;
    target.setPointerCapture?.(e.pointerId);
    let last = startWidth;
    const move = (ev: PointerEvent) => {
      last = startWidth + (startX - ev.clientX);
      setWidth(last, false);
    };
    const up = () => {
      setWidth(last);
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
      target.removeEventListener('pointercancel', up);
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
    target.addEventListener('pointercancel', up);
  };
  const resizeKey = (e: KeyboardEvent) => {
    const step = e.shiftKey ? 64 : 16;
    if (e.key === 'ArrowLeft') setWidth(width + step);
    else if (e.key === 'ArrowRight') setWidth(width - step);
    else return;
    e.preventDefault();
  };

  if (phone)
    return (
      <PanelDrawer
        open={open}
        onOpenChange={(next) => {
          if (!next) onClose();
        }}
        stop={stop}
        onStopChange={setStop}
        title={label}
        aria-label={label}
        onCover={coverSheet}
      >
        {header(true)}
        {note}
        <div className={styles.scroll} data-sheet-body>
          {children}
        </div>
      </PanelDrawer>
    );

  return (
    <aside className={styles.sidebar} aria-label={label} hidden={!open} style={{ width }}>
      <div
        className={styles.resize}
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize the panel"
        aria-valuenow={width}
        aria-valuemin={PANEL_WIDTH.min}
        aria-valuemax={PANEL_WIDTH.max}
        tabIndex={0}
        onPointerDown={startResize}
        onKeyDown={resizeKey}
        onDoubleClick={() => setWidth(PANEL_WIDTH.default)}
      />
      {header(false)}
      {note}
      <div className={styles.scroll}>{children}</div>
    </aside>
  );
}
