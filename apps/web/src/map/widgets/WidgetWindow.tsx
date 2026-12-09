'use client';

import {
  createContext,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { EyeOff } from 'lucide-react';
import { ContextMenu, type MenuItem } from '../../components/ContextMenu';
import { SheetFooter, SheetHeader } from '../../ui';
import { useLongPress } from '../signatures/longPress';
import {
  clampBox,
  minSize,
  moveBox,
  resizeBox,
  snappedUnder,
  type Area,
  type Box,
  type Corner,
} from './layout';
import type { WidgetsController } from './useWidgetsLayout';
import styles from './window.module.css';

/** What a widget's title bar says about it, for the phone dock. */
export interface WidgetBadge {
  count?: number;
  alert?: boolean;
  danger?: boolean;
}

export interface WidgetHost {
  /** Floating windows on wide screens; one sheet at a time over a dock on phones (Wanderer's). */
  mode: 'float' | 'phone';
  area: Area;
  boxes: Readonly<Record<string, Box>>;
  /** Windows in the column against the right edge; the others float where they were left. */
  docked: ReadonlySet<string>;
  order: readonly string[];
  controller: WidgetsController;
  /** The widget open in the phone sheet. */
  open: string | null;
  setOpen(id: string | null): void;
  /** Phones: the widget the sheet shows (the last one open while it slides away), and where. */
  sheet?: { id: string | null; slot: HTMLElement | null };
  report(id: string, badge: WidgetBadge): void;
  /** How tall a window's content wants it to be (title bar included). */
  reportHeight(id: string, height: number): void;
  /** Changes with the selected system: every window scrolls back to its top. */
  resetKey: unknown;
  /** What hides a widget as its switch in the widgets menu does; none for one without a switch. */
  hider?(id: string): (() => void) | undefined;
}

export const WidgetHostContext = createContext<WidgetHost | null>(null);

const CORNERS: ReadonlyArray<{ corner: Corner; name: string }> = [
  { corner: { x: -1, y: -1 }, name: 'nw' },
  { corner: { x: 1, y: -1 }, name: 'ne' },
  { corner: { x: -1, y: 1 }, name: 'sw' },
  { corner: { x: 1, y: 1 }, name: 'se' },
];

/** Things in a title bar that are pressed, not dragged. */
const INTERACTIVE = 'button, a, input, select, textarea, label, [role="menuitem"], [data-no-drag]';

interface Props {
  id: string;
  title: string;
  /** After the title (signatures, pilots); nothing when undefined. */
  count?: number;
  /** A few words after the count ("3 unscanned", "Reinforced 04:12:09"). */
  summary?: ReactNode;
  /** Draws the summary in the warning colour: something there needs a look. */
  alert?: boolean;
  /** Draws the count in the danger colour (Local: a hostile pilot is here). */
  danger?: boolean;
  /** Buttons on the right of the title bar. */
  actions?: ReactNode;
  /** The title's own content when it says more than a word (System info: the system). */
  heading?: ReactNode;
  /**
   * Controls in the title bar right after the title (Routes' small tabs), so the content keeps
   * all its height; pressed, never dragged.
   */
  tabs?: ReactNode;
  /**
   * A band under the content (System info's buttons): it stays at the bottom, the content
   * scrolls. Its buttons are in the window's menu too, after the title bar's.
   */
  footer?: ReactNode;
  children: ReactNode;
}

/** A header button's name as a menu item: no trailing ellipsis or shortcut, any ping just "Ping". */
export function menuLabel(label: string): string {
  const plain = label
    .replace(/\s*\([^)]*\)\s*$/, '')
    .replace(/(…|\.\.\.)$/, '')
    .trim();
  return /^ping\b/i.test(plain) ? 'Ping' : plain;
}

/** A header button's own icon, copied into its menu item. */
function CopiedIcon({ from }: { from: SVGElement }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    ref.current?.replaceChildren(from.cloneNode(true));
  }, [from]);
  return <span ref={ref} className={styles.menuIcon} aria-hidden />;
}

/**
 * Presses a header button for its menu item, once the menu is gone: a click, or for a button that
 * opens a dropdown menu (which opens on a press, not a click) Enter with the focus on it.
 */
function press(el: HTMLElement) {
  setTimeout(() => {
    if (!el.isConnected) return;
    if (el.getAttribute('aria-haspopup') === 'menu') {
      el.focus();
      el.dispatchEvent(
        new globalThis.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
      );
    } else el.click();
  });
}

/** The buttons a window's title bar has, as menu items in the same order, each doing what it does. */
export function headerItems(actions: HTMLElement | null): MenuItem[] {
  if (!actions) return [];
  return [...actions.querySelectorAll<HTMLElement>('button, a[href]')].flatMap((el): MenuItem[] => {
    // Its name as a reader hears it: its aria-label, a <label> for it (a checkbox), or its text.
    const labelled =
      el instanceof HTMLButtonElement ? [...el.labels].map((l) => l.textContent).join(' ') : '';
    const label = menuLabel(el.getAttribute('aria-label') || labelled || el.textContent || '');
    if (!label) return [];
    const role = el.getAttribute('role');
    if (role === 'checkbox' || role === 'switch')
      return [
        {
          kind: 'check',
          label,
          checked: el.getAttribute('aria-checked') === 'true',
          onSelect: () => press(el),
        },
      ];
    const svg = el.querySelector('svg');
    const disabled = el.matches(':disabled') || el.getAttribute('aria-disabled') === 'true';
    return [
      {
        kind: 'action',
        label,
        ...(svg ? { icon: <CopiedIcon from={svg} /> } : {}),
        ...(disabled ? { disabled } : {}),
        onSelect: () => press(el),
      },
    ];
  });
}

/**
 * The window's height its content asks for: title bar, content, the body's padding and its
 * scrollbar across (a table wider than the window, Signatures), the band under it, the border.
 */
function measure(
  section: HTMLElement,
  header: HTMLElement,
  content: HTMLElement,
  footer: HTMLElement | null,
): number {
  const body = content.parentElement!;
  const style = getComputedStyle(body);
  const pad = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
  const across = body.offsetHeight - body.clientHeight;
  const frame = section.offsetHeight - section.clientHeight;
  return Math.ceil(
    header.offsetHeight + content.offsetHeight + pad + across + (footer?.offsetHeight ?? 0) + frame,
  );
}

/**
 * One widget: a window over the map with a 26 px title bar (title, count, small tabs, a few words,
 * its buttons) and its content below, as tall as the content up to its cap, then scrolling. In the column it
 * stays docked; dragged by the title bar it floats where it is left. It is resized from its
 * corners, brought to the front when touched, and moved or resized with the arrow keys (Shift)
 * while it has the focus. On phones the same content opens in the phone sheet (ui's Sheet).
 */
export function WidgetWindow({
  id,
  title,
  count,
  summary,
  alert,
  danger,
  actions,
  heading,
  tabs,
  footer,
  children,
}: Props) {
  const host = useContext(WidgetHostContext);
  const hintId = useId();
  const [live, setLive] = useState<Box | null>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const actionsRef = useRef<HTMLSpanElement>(null);
  const footerRef = useRef<HTMLElement>(null);

  // The window's own menu (right click or a long press on its title bar, Shift+F10 or the menu
  // key): Hide it, as its switch in the widgets menu does, and what its title bar's buttons do.
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const hide = host?.hider?.(id);
  const openMenu = (x: number, y: number) => {
    // A button of its own that hides it ("Hide until it changes") is the Hide item already.
    const own = [...headerItems(actionsRef.current), ...headerItems(footerRef.current)].filter(
      (i) => !(hide && i.kind !== 'separator' && 'label' in i && /^Hide\b/.test(i.label)),
    );
    const items: MenuItem[] = [
      ...(hide
        ? [{ kind: 'action', label: `Hide ${title}`, icon: <EyeOff />, onSelect: hide } as const]
        : []),
      ...(hide && own.length > 0 ? [{ kind: 'separator' } as const] : []),
      ...own,
    ];
    if (items.length === 0) return false;
    returnFocus.current = document.activeElement as HTMLElement | null;
    setMenu({ x, y, items });
    return true;
  };
  const closeMenu = () => {
    setMenu(null);
    // Back where the keyboard was, unless something else took the focus.
    const back = returnFocus.current;
    returnFocus.current = null;
    requestAnimationFrame(() => {
      if (back?.isConnected && (document.activeElement === document.body || !document.activeElement))
        back.focus();
    });
  };
  const longPress = useLongPress((_, x, y) => void openMenu(x, y));
  const onHeaderContextMenu = (e: ReactMouseEvent) => {
    // React passes events up through portals: only the title bar's own.
    if (!e.currentTarget.contains(e.target as Node)) return;
    e.preventDefault();
    // A long press already opened it (Android also fires contextmenu for one).
    if (longPress.fired() && menu) return;
    longPress.cancel();
    if (e.clientX === 0 && e.clientY === 0) {
      const r = e.currentTarget.getBoundingClientRect();
      openMenu(r.left + 8, r.bottom);
    } else openMenu(e.clientX, e.clientY);
  };
  /** Shift+F10 or the menu key on the window or in its title bar: the menu under the title bar. */
  const onMenuKey = (e: KeyboardEvent) => {
    if (!((e.key === 'F10' && e.shiftKey) || e.key === 'ContextMenu') || e.defaultPrevented) return false;
    const header = headerRef.current;
    if (!header) return false;
    e.preventDefault();
    const r = header.getBoundingClientRect();
    openMenu(r.left + 8, r.bottom);
    return true;
  };
  const headerHandlers = {
    onContextMenu: onHeaderContextMenu,
    onKeyDown: (e: KeyboardEvent) => void onMenuKey(e),
  };
  const contextMenu =
    menu &&
    createPortal(<ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={closeMenu} />, document.body);

  const report = host?.report;
  useEffect(() => {
    report?.(id, { count, alert, danger });
  }, [report, id, count, alert, danger]);

  // The content's height, before the first paint and whenever it changes.
  const floating = host?.mode === 'float';
  const reportHeight = host?.reportHeight;
  const hasFooter = !!footer;
  useLayoutEffect(() => {
    const section = sectionRef.current;
    const header = headerRef.current;
    const content = contentRef.current;
    if (!floating || !reportHeight || !section || !header || !content) return;
    const band = footerRef.current;
    const update = () => reportHeight(id, measure(section, header, content, band));
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(content);
    observer.observe(header);
    if (band) observer.observe(band);
    return () => observer.disconnect();
  }, [floating, reportHeight, id, hasFooter]);

  // Another system: back to the top of the list.
  const resetKey = host?.resetKey;
  useLayoutEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
  }, [resetKey]);

  const titleBar = () => (
    <>
      <div className={styles.title}>
        {heading ?? <h2 className={styles.titleText}>{title}</h2>}
        {count !== undefined && (
          <span
            className={styles.count}
            data-zero={count === 0 || undefined}
            data-danger={danger || undefined}
          >
            {count}
          </span>
        )}
        {tabs && (
          <div className={styles.tabs} data-no-drag>
            {tabs}
          </div>
        )}
        {summary ? (
          <span className={styles.summary} data-alert={alert || undefined}>
            {summary}
          </span>
        ) : null}
      </div>
      {actions && (
        <div className={styles.actions} data-no-drag>
          <span ref={actionsRef} className={styles.ownActions}>
            {actions}
          </span>
        </div>
      )}
    </>
  );

  const body = (
    <div ref={bodyRef} className={styles.body}>
      <div ref={contentRef} className={styles.content} data-widget-content>
        {children}
      </div>
    </div>
  );

  const band = footer ? (
    <footer ref={footerRef} className={styles.footer}>
      {footer}
    </footer>
  ) : null;

  // Outside a host (tests of one widget): a plain region.
  if (!host)
    return (
      <section className={styles.plain} aria-label={title} data-widget={id}>
        <header ref={headerRef} className={styles.titleBar} {...headerHandlers} {...longPress.handlers(id)}>
          {titleBar()}
        </header>
        {body}
        {band}
        {contextMenu}
      </section>
    );

  // On phones the map's one panel sheet (ui's PanelDrawer, MapWidgets'), the pill over its
  // bottom: its header as every sheet's, small tabs (Routes) in a row under it, the band at the
  // bottom of what shows.
  if (host.mode === 'phone') {
    const slot = host.sheet?.slot;
    if (host.sheet?.id !== id || !slot) return null;
    return createPortal(
      <section className={styles.sheet} aria-label={title} data-widget={id} data-sheet>
        <SheetHeader
          ref={headerRef}
          title={title}
          heading={heading}
          count={count}
          summary={summary}
          alert={alert}
          danger={danger}
          actions={
            actions ? (
              <span ref={actionsRef} className={styles.ownActions}>
                {actions}
              </span>
            ) : undefined
          }
          onClose={() => host.setOpen(null)}
          closeLabel={`Close ${title}`}
          {...headerHandlers}
          {...longPress.handlers(id)}
        />
        {tabs && (
          <div className={styles.sheetTabs} data-no-drag data-vaul-no-drag>
            {tabs}
          </div>
        )}
        <div ref={bodyRef} className={styles.body} data-sheet-body>
          <div ref={contentRef} className={styles.content} data-widget-content>
            {children}
          </div>
        </div>
        {footer && <SheetFooter ref={footerRef}>{footer}</SheetFooter>}
        {contextMenu}
      </section>,
      slot,
    );
  }

  const box = live ?? host.boxes[id];
  if (!box) return null;
  const others = Object.entries(host.boxes)
    .filter(([other]) => other !== id)
    .map(([, b]) => b);
  const { controller, area } = host;
  const docked = host.docked.has(id);
  const z = host.order.indexOf(id) + 1;
  const least = minSize(id);
  /** The other floating windows: one dropped right under one of them stays under it. */
  const floatingOthers = Object.fromEntries(
    Object.entries(host.boxes).filter(([other]) => other !== id && !host.docked.has(other)),
  );
  const under = (b: Box) => snappedUnder(id, b, floatingOthers, controller.layout);
  /**
   * A resize ends: the window keeps that height by hand (its content scrolls); a docked one stays
   * in the column, a floating one keeps its box.
   */
  const resized = (next: Box) =>
    docked
      ? controller.resizeDocked(id, next, area)
      : controller.place(id, next, area, { resized: true, below: under(next) });

  /** Follows the pointer from a title bar or a corner, and keeps the result when let go. */
  const follow = (e: ReactPointerEvent, next: (dx: number, dy: number) => Box, done: (b: Box) => void) => {
    e.preventDefault();
    controller.raise(id);
    const target = e.currentTarget as HTMLElement;
    target.setPointerCapture?.(e.pointerId);
    const startX = e.clientX;
    const startY = e.clientY;
    let last: Box | null = null;
    const move = (ev: PointerEvent) => {
      last = next(ev.clientX - startX, ev.clientY - startY);
      setLive(last);
    };
    const up = () => {
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
      target.removeEventListener('pointercancel', up);
      if (last) done(last);
      setLive(null);
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
    target.addEventListener('pointercancel', up);
  };

  const startDrag = (e: ReactPointerEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest(INTERACTIVE)) return;
    // React passes events up through portals: a menu or popover opened from the title bar is not
    // the title bar, and capturing its pointer would keep its items from being chosen.
    if (!e.currentTarget.contains(e.target as Node)) return;
    const start = box;
    follow(
      e,
      (dx, dy) => moveBox(start, dx, dy, area, others, least),
      (moved) => controller.place(id, moved, area, { below: under(moved) }),
    );
  };

  const startResize = (corner: Corner) => (e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    const start = box;
    follow(e, (dx, dy) => resizeBox(start, corner, dx, dy, area, others, least), resized);
  };

  // The window itself focused: arrows move it, Shift and the arrows resize it (10 px a press, no
  // snapping, or a window by an edge could never leave it).
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.target !== e.currentTarget) return;
    if (onMenuKey(e)) return;
    const step = { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, -10], ArrowDown: [0, 10] }[e.key];
    if (!step) return;
    e.preventDefault();
    const [dx, dy] = step as [number, number];
    if (e.shiftKey) resized(clampBox({ ...box, w: box.w + dx, h: box.h + dy }, area, least));
    else {
      const moved = clampBox({ ...box, x: box.x + dx, y: box.y + dy }, area, least);
      controller.place(id, moved, area, { below: under(moved) });
    }
  };

  return (
    <section
      ref={sectionRef}
      className={styles.window}
      aria-label={title}
      aria-describedby={hintId}
      data-widget={id}
      data-docked={docked || undefined}
      data-moving={live ? true : undefined}
      tabIndex={0}
      style={{ left: box.x, top: box.y, width: box.w, height: box.h, zIndex: z }}
      onPointerDownCapture={() => controller.raise(id)}
      onFocus={() => controller.raise(id)}
      onKeyDown={onKeyDown}
    >
      <header
        ref={headerRef}
        className={styles.titleBar}
        {...headerHandlers}
        onPointerDown={(e) => {
          longPress.handlers(id).onPointerDown(e);
          startDrag(e);
        }}
        onPointerMove={longPress.handlers(id).onPointerMove}
        onPointerUp={longPress.handlers(id).onPointerUp}
        onPointerCancel={longPress.handlers(id).onPointerCancel}
      >
        {titleBar()}
      </header>
      {body}
      {band}
      {contextMenu}
      <span id={hintId} className="sr-only">
        Arrow keys move the window, Shift and the arrow keys resize it. Double-click a corner to fit it to its
        content again.
      </span>
      {CORNERS.map(({ corner, name }) => (
        <span
          key={name}
          className={styles.corner}
          data-corner={name}
          aria-hidden
          onPointerDown={startResize(corner)}
          onDoubleClick={() => controller.fit(id)}
        />
      ))}
    </section>
  );
}
