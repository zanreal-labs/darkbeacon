'use client';

import { Orbit } from 'lucide-react';
import styles from './jump.module.css';

/** The icon beside the map's search that shows or hides EVE-Scout's Thera and Turnur holes. */
export function HolesToggle({
  on,
  count,
  onChange,
}: {
  on: boolean;
  /** Holes EVE-Scout lists now; null before the first answer. */
  count: number | null;
  onChange(on: boolean): void;
}) {
  const label = on
    ? `Hide Thera and Turnur holes${count !== null ? ` (${count} listed by EVE-Scout)` : ''}`
    : 'Show Thera and Turnur holes';
  return (
    <button
      type="button"
      className={styles.mapFilterButton}
      aria-label={label}
      title={label}
      aria-pressed={on}
      data-active={on || undefined}
      onClick={() => onChange(!on)}
    >
      <Orbit aria-hidden />
    </button>
  );
}
