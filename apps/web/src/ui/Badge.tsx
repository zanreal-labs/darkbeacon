'use client';

import type { CSSProperties, ReactNode } from 'react';
import { cx } from './cx';
import styles from './display.module.css';

export type Tone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger';

export interface BadgeProps {
  children: ReactNode;
  tone?: Tone;
  /** `solid`: a count that must read first (the text colour as the fill). */
  variant?: 'soft' | 'outline' | 'solid';
  icon?: ReactNode;
  /** Any CSS colour (e.g. `cssVar('security-high')` or a label colour); overrides the tone. */
  color?: string;
  /** Shows a small dot in the badge colour before the text. */
  dot?: boolean;
  title?: string;
  className?: string;
}

/** Small status label: roles, map states, EOL/critical, security class. */
export function Badge({
  children,
  tone = 'neutral',
  variant = 'soft',
  icon,
  color,
  dot,
  title,
  className,
}: BadgeProps) {
  return (
    <span
      className={cx(styles.badge, className)}
      data-tone={tone}
      data-variant={variant}
      data-color={color ? '' : undefined}
      style={color ? ({ '--badge-color': color } as CSSProperties) : undefined}
      title={title}
    >
      {dot && <span className={styles.dot} aria-hidden />}
      {icon}
      {children}
    </span>
  );
}

/** A coloured dot; `pulse` for live states. Give it a label when it carries meaning on its own. */
export function StatusDot({ color, pulse, label }: { color: string; pulse?: boolean; label?: string }) {
  return (
    <span
      className={styles.dot}
      style={{ color }}
      data-pulse={pulse || undefined}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    />
  );
}

/** One key, as a chip. */
export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className={styles.kbd}>{children}</kbd>;
}

/** Mouse and touch gestures ("Double-click") are not keys: they stay text. */
const GESTURE = /click|drag|press|tap/i;

/**
 * A shortcut: the keys pressed together ("A", "Alt+1", "Ctrl+Z") as one `Kbd` chip each. Every
 * shortcut the app shows goes through here, never as text in parentheses after a label.
 */
export function KbdGroup({ keys, className }: { keys: string; className?: string }) {
  if (GESTURE.test(keys)) return <span className={className}>{keys}</span>;
  return (
    <span className={cx(styles.kbdGroup, className)}>
      {keys.split('+').map((key, i) => (
        <Kbd key={i}>{key}</Kbd>
      ))}
    </span>
  );
}
