'use client';

import type { ReactElement, ReactNode } from 'react';
import { Tooltip as T } from 'radix-ui';
import { KbdGroup } from './Badge';
import styles from './overlay.module.css';

/** Wrap the app once; tooltips share their open delay. */
export function TooltipProvider({ children }: { children: ReactNode }) {
  return (
    <T.Provider delayDuration={400} skipDelayDuration={200}>
      {children}
    </T.Provider>
  );
}

export interface TooltipProps {
  content: ReactNode;
  /** One focusable element (button, link). */
  children: ReactElement;
  side?: 'top' | 'right' | 'bottom' | 'left';
  align?: 'start' | 'center' | 'end';
  /**
   * Shown or not, decided by the caller (no open delay): for marks that name themselves the
   * moment the pointer is on them. Absent: on hover and focus, after the shared delay.
   */
  open?: boolean;
  /** Its keyboard shortcut ("A", "Alt+1"), shown as key chips after the content. */
  shortcut?: string;
}

/**
 * A short hint on hover and keyboard focus. Touch screens never show it (overlay.module.css), so it
 * is never the only place essential information lives.
 */
export function Tooltip({ content, children, side = 'top', align = 'center', open, shortcut }: TooltipProps) {
  return (
    <T.Root {...(open === undefined ? {} : { open })}>
      <T.Trigger asChild>{children}</T.Trigger>
      <T.Portal>
        <T.Content className={styles.tooltip} side={side} align={align} sideOffset={6} collisionPadding={8}>
          {shortcut ? (
            <span className={styles.tooltipKeys}>
              {content}
              <KbdGroup keys={shortcut} />
            </span>
          ) : (
            content
          )}
        </T.Content>
      </T.Portal>
    </T.Root>
  );
}
