'use client';

import { createContext, useContext, useEffect, useRef, type Ref, type RefObject } from 'react';

/**
 * Closes a floating layer on a press or tap outside it. Radix listens for presses outside on the
 * document, where the map canvas never lets them arrive (its pan stops a mouse press there), and
 * for a touch it waits for the click that follows, which the canvas prevents too: a click or tap
 * on the map left the bell and every menu open. This listens to the press itself, on the capture
 * phase before anything below can stop it, and leaves alone the layer's own trigger and other
 * layers (a select or a submenu opened from it, a dialog).
 */
export const DismissContext = createContext<(() => void) | null>(null);

export function useDismissOnOutsidePress(): RefObject<HTMLElement | null> {
  const dismiss = useContext(DismissContext);
  const ref = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!dismiss) return;
    const onDown = (e: PointerEvent) => {
      const content = ref.current;
      const target = e.target;
      if (!content || !(target instanceof Node) || content.contains(target)) return;
      const el = target instanceof Element ? target : target.parentElement;
      const trigger = content.id ? `[aria-controls="${CSS.escape(content.id)}"]` : null;
      const layers = '[data-radix-popper-content-wrapper], [role="dialog"], [role="alertdialog"]';
      if (el?.closest(trigger ? `${layers}, ${trigger}` : layers)) return;
      dismiss();
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [dismiss]);
  return ref;
}

/** One ref from two: ours and the caller's. */
export function mergeRefs<T>(...refs: Array<Ref<T> | undefined>) {
  return (node: T | null) => {
    for (const r of refs) {
      if (typeof r === 'function') r(node);
      else if (r) (r as { current: T | null }).current = node;
    }
  };
}
