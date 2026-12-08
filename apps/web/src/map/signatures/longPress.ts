'use client';

import { useEffect, useMemo, useRef, type PointerEvent } from 'react';

/** A touch held this long opens a row's menu, as a long press on the map does. */
export const LONG_PRESS_MS = 500;
/** A touch that moves farther than this scrolls the list instead. */
const SLOP_PX = 10;

/**
 * Touch has no right click: a press held still on a row calls `onLongPress` with where it was;
 * a move scrolls the list as before. Mouse presses are left to the right click. `consume` says,
 * once, whether a long press just fired, so the click (or Android's contextmenu) that ends it
 * does nothing more.
 */
export function useLongPress(onLongPress: (id: string, x: number, y: number) => void) {
  const press = useRef<{ x: number; y: number; timer: ReturnType<typeof setTimeout> } | null>(null);
  const fired = useRef(false);
  const latest = useRef(onLongPress);
  useEffect(() => {
    latest.current = onLongPress;
  });
  useEffect(() => () => clearTimeout(press.current?.timer), []);

  return useMemo(() => {
    const cancel = () => {
      if (press.current) clearTimeout(press.current.timer);
      press.current = null;
    };
    return {
      cancel,
      /** True while the last press was a long one (until `consume`). */
      fired: () => fired.current,
      consume: () => {
        const was = fired.current;
        fired.current = false;
        return was;
      },
      handlers: (id: string) => ({
        onPointerDown: (e: PointerEvent) => {
          if (e.pointerType === 'mouse') return;
          if ((e.target as HTMLElement).closest('button, a, input')) return;
          cancel();
          fired.current = false;
          const { clientX: x, clientY: y } = e;
          press.current = {
            x,
            y,
            timer: setTimeout(() => {
              press.current = null;
              fired.current = true;
              latest.current(id, x, y);
            }, LONG_PRESS_MS),
          };
        },
        onPointerMove: (e: PointerEvent) => {
          const at = press.current;
          if (at && Math.hypot(e.clientX - at.x, e.clientY - at.y) > SLOP_PX) cancel();
        },
        onPointerUp: cancel,
        onPointerCancel: cancel,
      }),
    };
  }, []);
}
