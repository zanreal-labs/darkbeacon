'use client';

import {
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
export function Drawer({ open, onOpenChange, ...props }: DrawerProps) {
  return (
    <Vaul.Root open={open} onOpenChange={onOpenChange}>
      <DrawerContent {...props} />
    </Vaul.Root>
  );
}

/** What a `Drawer` shows; on its own inside a `Dialog`, which is Vaul's on phones. */
export function DrawerContent({ className, children, ...props }: ContentProps) {
  return (
    <Vaul.Portal>
      <Vaul.Overlay className={styles.drawerOverlay} />
      <Vaul.Content className={cx(styles.drawer, className)} {...props}>
        <Vaul.Handle className={styles.drawerHandle} />
        {children}
        <span className={styles.drawerUnder} aria-hidden />
      </Vaul.Content>
    </Vaul.Portal>
  );
}

export interface PanelDrawerProps extends ContentProps {
  open: boolean;
  /** Dragged down past Vaul's threshold or flicked down, the X or Escape: `false`. */
  onOpenChange(open: boolean): void;
  /** Its name for screen readers (the header it shows is its caller's). */
  title: string;
  /**
   * As tall as its content (a connection), up to below the map's top bar; without it the sheet
   * always reaches there (the widgets).
   */
  fit?: boolean;
  /** How much of the screen it covers, in px from the bottom (0 when closed). */
  onCover?(height: number): void;
  /**
   * What floats over the sheet's bottom edge (the map's widget pill), as a CSS length: the band and
   * the body end above it. Default: the home indicator.
   */
  under?: string;
}

/**
 * The same sheet as `Drawer` for a panel the map stays live behind (System info and the other
 * widgets, a connection): not modal, nothing dimmed, in the element its caller is in (the map). It is
 * open or closed, nothing between: open it reaches up to below the map's top bar (`fit`: as tall
 * as its content, up to there), its content scrolling inside, and a drag down past Vaul's threshold
 * or a flick down closes it, as every sheet.
 */
export function PanelDrawer({
  open,
  onOpenChange,
  title,
  fit = false,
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
  // What it covers: its height while open (offsetHeight leaves out Vaul's drag).
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    if (!content) return;
    const measure = () => setHeight(content.offsetHeight);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(content);
    return () => observer.disconnect();
  }, [content]);
  const covers = open && content ? height : 0;
  useEffect(() => {
    onCover?.(covers);
  }, [onCover, covers]);
  return (
    <>
      <span ref={setAnchor} hidden />
      {host && (
        <Vaul.Root open={open} onOpenChange={onOpenChange} container={host} modal={false}>
          <Vaul.Portal>
            <Vaul.Content
              ref={setContent}
              className={cx(styles.drawer, className)}
              data-panel
              data-fit={fit || undefined}
              aria-describedby={undefined}
              style={{ ...(under ? { '--drawer-under': under } : {}), ...style } as CSSProperties}
              {...props}
            >
              <Vaul.Title className="sr-only">{title}</Vaul.Title>
              <Vaul.Handle className={styles.drawerHandle} />
              {children}
              <span className={styles.drawerUnder} aria-hidden />
            </Vaul.Content>
          </Vaul.Portal>
        </Vaul.Root>
      )}
    </>
  );
}
