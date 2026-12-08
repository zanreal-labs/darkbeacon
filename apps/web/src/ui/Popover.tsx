'use client';

import { useCallback, useState, type ComponentProps, type CSSProperties } from 'react';
import { Popover as P } from 'radix-ui';
import { cx } from './cx';
import { DismissContext, mergeRefs, useDismissOnOutsidePress } from './dismiss';
import styles from './overlay.module.css';

/** Radix's popover root, which also closes on a press or tap outside (see `useDismissOnOutsidePress`). */
export function Popover({
  open: openProp,
  defaultOpen,
  onOpenChange,
  ...props
}: ComponentProps<typeof P.Root>) {
  const [inner, setInner] = useState(defaultOpen ?? false);
  const open = openProp ?? inner;
  const change = useCallback(
    (next: boolean) => {
      setInner(next);
      onOpenChange?.(next);
    },
    [onOpenChange],
  );
  const dismiss = useCallback(() => change(false), [change]);
  return (
    <DismissContext.Provider value={dismiss}>
      <P.Root open={open} onOpenChange={change} {...props} />
    </DismissContext.Provider>
  );
}

export const PopoverTrigger = P.Trigger;
export const PopoverClose = P.Close;
export const PopoverAnchor = P.Anchor;

/**
 * A floating panel next to its trigger (lists with a search field, small forms). Escape and a
 * click or tap outside close it. `width` in px; it never gets wider than the screen.
 */
export function PopoverContent({
  className,
  width,
  style,
  sideOffset = 6,
  ref,
  ...props
}: ComponentProps<typeof P.Content> & { width?: number }) {
  const outside = useDismissOnOutsidePress();
  return (
    <P.Portal>
      <P.Content
        ref={mergeRefs(outside as never, ref)}
        className={cx(styles.surface, styles.popover, className)}
        sideOffset={sideOffset}
        collisionPadding={12}
        style={{ ...(width ? ({ '--popover-width': `${width}px` } as CSSProperties) : {}), ...style }}
        {...props}
      />
    </P.Portal>
  );
}
