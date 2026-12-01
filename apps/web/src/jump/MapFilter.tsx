'use client';

import { Filter } from 'lucide-react';
import { DOCK_STRUCTURE_HINTS, DOCK_STRUCTURE_LABELS } from '@darkbeacon/shared';
import { formatNumber } from './format';
import { useStructuresGrantHref } from '../lib/known-structures';
import type { DockSystems } from './docks';
import { LANDING_KINDS, type LandingKind } from './settings';
import styles from './jump.module.css';

const LABELS: Record<LandingKind, string> = { station: 'NPC station', ...DOCK_STRUCTURE_LABELS };
const HINTS: Record<LandingKind, string> = {
  station: 'NPC stations: no supercarriers or titans (they dock at Keepstars only)',
  ...DOCK_STRUCTURE_HINTS,
};

/**
 * The star map's filter, under its search: pick NPC stations or kinds of Upwell structures and
 * only systems with one stand out on the map, and jumps land only there. Says how many systems
 * pass, what is still being looked up in range, and when the Structures permission is missing.
 */
export function MapFilter({
  filter,
  onChange,
  docks,
  shown,
  lookingUp,
}: {
  filter: readonly LandingKind[];
  onChange(filter: LandingKind[]): void;
  docks: DockSystems;
  /** Systems that pass (in range when the range shows); null without a filter. */
  shown: number | null;
  /** Systems in range still being looked up. */
  lookingUp: number;
}) {
  const grant = useStructuresGrantHref();
  const toggle = (kind: LandingKind) =>
    onChange(
      filter.includes(kind)
        ? filter.filter((k) => k !== kind)
        : LANDING_KINDS.filter((k) => k === kind || filter.includes(k)),
    );
  const structures = filter.some((k) => k !== 'station');
  return (
    <div className={styles.mapFilter} role="group" aria-label="Filter systems">
      <div className={styles.mapFilterChips}>
        <Filter aria-hidden className={styles.mapFilterIcon} />
        {LANDING_KINDS.map((kind) => (
          <button
            key={kind}
            type="button"
            className={styles.landChip}
            aria-pressed={filter.includes(kind)}
            title={HINTS[kind]}
            onClick={() => toggle(kind)}
          >
            {LABELS[kind]}
          </button>
        ))}
        {filter.length > 0 && (
          <button type="button" className={styles.mapFilterClear} onClick={() => onChange([])}>
            Clear
          </button>
        )}
      </div>
      {filter.length > 0 && (
        <p className={styles.mapFilterNote}>
          {shown === null || !docks.ready
            ? 'Finding the systems…'
            : `${formatNumber(shown)} ${shown === 1 ? 'system' : 'systems'} · jumps land only there`}
          {lookingUp > 0 && ` · looking up ${formatNumber(lookingUp)} in range`}
          {structures && docks.access === 'scope' && (
            <>
              {' · '}
              Your alliance&apos;s structures need the Structures permission. <a href={grant}>Allow it</a>
            </>
          )}
        </p>
      )}
    </div>
  );
}
