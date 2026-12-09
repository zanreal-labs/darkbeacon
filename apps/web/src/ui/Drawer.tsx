'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type CSSProperties,
} from 'react';
import { Drawer as Vaul } from 'vaul';
import { cx } from './cx';
import styles from './overlay.module.css';

/** Phone-sized screens: every panel over the map is a bottom sheet there (`Drawer`). */
export const PHONE_QUERY = '(max-width: 760px)';

function subscribePhone(onChange: () => void) {
  const media = window.matchMedia?.(PHONE_QUERY);
  media?.addEventListener('change', onChange);
  return () => media?.removeEventListener('change', onChange);
}

/** True on phone-sized screens. Follows rotation and resizing. */
export function usePhone(): boolean {
  return useSyncExternalStore(
    subscribePhone,
    () => window.matchMedia?.(PHONE_QUERY).matches ?? false,
    () => false,
  );
}

type ContentProps = Omit<ComponentProps<typeof Vaul.Content>, 'asChild'> & {
  [data: `data-${string}`]: string | boolean | undefined;
};

export interface DrawerProps extends ContentProps {
  open: boolean;
  onOpenChange(open: boolean): void;
}

/**
 * The one bottom sheet on phones, Vaul's drawer (the iOS sheet): Vaul's handle on top, a
 * `SheetHeader`, a body that scrolls (`SheetBody`), and an optional band of buttons
 * (`SheetFooter`). It slides up from the bottom edge over the whole screen dimmed, as tall as its
 * content, and a drag down (or the X, Escape, a tap on the dim) closes it. `PanelDrawer` is the
 * same sheet for the panels the map stays live behind.
 */
export function Drawer({ open, onOpenChange, className, children, ...props }: DrawerProps) {
  return (
    <Vaul.Root open={open} onOpenChange={onOpenChange}>
      <Vaul.Portal>
        <Vaul.Overlay className={styles.drawerOverlay} />
        <Vaul.Content className={cx(styles.drawer, className)} {...props}>
          <Vaul.Handle className={styles.drawerHandle} />
          {children}
          <span className={styles.drawerUnder} aria-hidden />
        </Vaul.Content>
      </Vaul.Portal>
    </Vaul.Root>
  );
}

/** A panel sheet's stops: its header (and band) only, half the room, all of it below the top bar. */
export type DrawerStop = 'peek' | 'half' | 'full';
const STOPS: readonly DrawerStop[] = ['peek', 'half', 'full'];

export interface PanelDrawerProps extends ContentProps {
  open: boolean;
  /** Dragged down past its lowest stop, the X or Escape: `false`. */
  onOpenChange(open: boolean): void;
  stop: DrawerStop;
  onStopChange(stop: DrawerStop): void;
  /** Its name for screen readers (the header it shows is its caller's). */
  title: string;
  /** How much of the screen it covers at its stop, in px from the bottom (0 when closed). */
  onCover?(height: number): void;
  /**
   * What floats over the sheet's bottom edge (the map's widget pill), as a CSS length: the band and
   * the body end above it. Default: the home indicator.
   */
  under?: string;
}

/** Where the sheet stands, in px from its untranslated top: Vaul's snap points. */
function useStops(host: HTMLElement | null, content: HTMLElement | null) {
  const [box, setBox] = useState({ height: 0, room: 0, peek: 0 });
  const measure = useCallback(() => {
    if (!content || !host) return;
    // Vaul measures from the top of the element the sheet is in; offsetHeight ignores the transform
    // it moves the sheet with.
    const height = host.getBoundingClientRect().height;
    const room = content.offsetHeight;
    const body = content.querySelector<HTMLElement>('[data-sheet-body]');
    const footer = content.querySelector<HTMLElement>('[data-sheet-footer]');
    const under = content.querySelector<HTMLElement>(`.${styles.drawerUnder}`);
    // The peek stop: everything above the body (handle, header, tabs), the band and what is under it.
    const above = body ? body.getBoundingClientRect().top - content.getBoundingClientRect().top : 0;
    // A body never shrinks past its own padding.
    const style = body ? getComputedStyle(body) : null;
    const least = style ? parseFloat(style.paddingTop) + parseFloat(style.paddingBottom) || 0 : 0;
    const peek = Math.ceil(above + least + (footer?.offsetHeight ?? 0) + (under?.offsetHeight ?? 0));
    setBox((b) => (b.height === height && b.room === room && b.peek === peek ? b : { height, room, peek }));
  }, [host, content]);
  useLayoutEffect(() => {
    if (!content) return;
    // Measured before the first paint: the sheet opens at its stop, not at an estimate.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    measure();
    let frame = 0;
    const later = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(later);
    const watch = () => {
      resize?.disconnect();
      resize?.observe(content);
      content
        .querySelectorAll<HTMLElement>('[data-sheet-header], [data-sheet-footer]')
        .forEach((el) => resize?.observe(el));
      later();
    };
    watch();
    const mutations = new MutationObserver(watch);
    mutations.observe(content, { childList: true, subtree: true });
    window.addEventListener('resize', later);
    return () => {
      cancelAnimationFrame(frame);
      resize?.disconnect();
      mutations.disconnect();
      window.removeEventListener('resize', later);
    };
  }, [content, measure]);
  // Until the sheet is measured: its element below the map's top bar, a header's peek (Vaul needs
  // its snap points from the first render on).
  const height = box.room > 0 ? box.height : (host?.clientHeight ?? 800);
  const room = box.room > 0 ? box.room : height - 56;
  const peek = box.room > 0 ? box.peek : 120;
  // Vaul measures a snap point from the window's top; the sheet's own top sits `height - room` below it.
  const top = height - room;
  const visible: Record<DrawerStop, number> = {
    peek: Math.min(peek, room),
    half: Math.max(peek, Math.round(room * 0.5)),
    full: room,
  };
  return { points: STOPS.map((s) => `${visible[s] + top}px`), visible };
}

/**
 * The same sheet as `Drawer` for a panel the map stays live behind (System info and the other
 * widgets, a connection): not modal, nothing dimmed, in the element its caller is in (the map), from
 * the bottom edge up to below the map's top bar, with three stops (peek: the header and its band; half; full). Dragging moves it between
 * them, a tap on the handle goes to the next, and a drag down from the lowest closes it. The band
 * stays at the bottom of what shows at every stop.
 */
export function PanelDrawer({
  open,
  onOpenChange,
  stop,
  onStopChange,
  title,
  onCover,
  under,
  className,
  style,
  children,
  ...props
}: PanelDrawerProps) {
  // The sheet goes into the element its caller is in (the map), under the map's widget pill and over
  // its top bar: the map's own layers, not the page's.
  const [anchor, setAnchor] = useState<HTMLSpanElement | null>(null);
  const host = anchor?.parentElement ?? null;
  const [content, setContent] = useState<HTMLDivElement | null>(null);
  const { points, visible } = useStops(host, content);
  // Vaul's `modal={false}` keeps a modal Radix dialog underneath: it hides the rest of the page from
  // screen readers and takes the page's pointer (Vaul gives it back only when it opens itself). A
  // panel the map stays live behind must do neither.
  useEffect(() => {
    if (!open || !content) return;
    const release = () => {
      document.body.style.pointerEvents = '';
      document.querySelectorAll('[data-aria-hidden]').forEach((el) => {
        el.removeAttribute('aria-hidden');
        el.removeAttribute('data-aria-hidden');
      });
    };
    release();
    const frame = requestAnimationFrame(release);
    return () => cancelAnimationFrame(frame);
  }, [open, content]);
  const covers = open ? visible[stop] : 0;
  useEffect(() => {
    onCover?.(covers);
  }, [onCover, covers]);
  return (
    <>
      <span ref={setAnchor} hidden />
      {host && (
        <Vaul.Root
          open={open}
          onOpenChange={onOpenChange}
          container={host}
          modal={false}
          snapPoints={points}
          activeSnapPoint={points[STOPS.indexOf(stop)]!}
          setActiveSnapPoint={(point) => {
            const at = points.indexOf(point as string);
            if (at >= 0) onStopChange(STOPS[at]!);
          }}
        >
          <Vaul.Portal>
            <Vaul.Content
              ref={setContent}
              className={cx(styles.drawer, className)}
              data-panel
              aria-describedby={undefined}
              style={{ ...(under ? { '--drawer-under': under } : {}), ...style } as CSSProperties}
              {...props}
            >
              <Vaul.Title className="sr-only">{title}</Vaul.Title>
              <Vaul.Handle className={styles.drawerHandle} />
              {children}
              {/* The part of the sheet below the screen at this stop: the band stays above it. */}
              <span className={styles.drawerOffscreen} aria-hidden />
              <span className={styles.drawerUnder} aria-hidden />
            </Vaul.Content>
          </Vaul.Portal>
        </Vaul.Root>
      )}
    </>
  );
}
