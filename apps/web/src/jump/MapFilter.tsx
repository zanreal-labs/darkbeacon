'use client';

import { Filter } from 'lucide-react';
import { DOCK_STRUCTURE_HINTS, DOCK_STRUCTURE_LABELS } from '@darkbeacon/shared';
import { useStructuresGrantHref } from '../lib/known-structures';
import { Checkbox, Popover, PopoverContent, PopoverTrigger } from '../ui';
import type { DockSystems } from './docks';
import { formatNumber } from './format';
import { LANDING_KINDS, type LandingKind } from './settings';
import styles from './jump.module.css';

const LABELS: Record<LandingKind, string> = { station: 'NPC station', ...DOCK_STRUCTURE_LABELS };
const HINTS: Record<LandingKind, string> = {
  station: 'No supercarriers or titans (they dock at Keepstars only)',
  ...DOCK_STRUCTURE_HINTS,
};

/**
 * The star map's filter, an icon beside its search that opens a list: pick NPC stations or kinds
 * of Upwell structures and only systems with one stand out on the map, and jumps land only there.
 * While on, the icon carries how many systems pass; the list also says what is still being looked
 * up in range and when the Structures permission is missing.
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
  const set = (kind: LandingKind, on: boolean) =>
    onChange(LANDING_KINDS.filter((k) => (k === kind ? on : filter.includes(k))));
  const structures = filter.some((k) => k !== 'station');
  const count = filter.length > 0 && shown !== null && docks.ready ? formatNumber(shown) : null;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={styles.mapFilterButton}
          data-active={filter.length > 0 || undefined}
          aria-label={
            filter.length > 0 ? `Filter: ${filter.map((k) => LABELS[k]).join(', ')}` : 'Filter systems'
          }
        >
          <Filter aria-hidden />
          {count !== null && <b>{count}</b>}
          {lookingUp > 0 && <span className={styles.mapFilterBusy} aria-hidden />}
        </button>
      </PopoverTrigger>
      <PopoverContent width={260} align="end" aria-label="Filter systems">
        <div className={styles.mapFilterList} role="group" aria-label="Filter systems">
          <p className={styles.mapFilterLede}>Show only systems with</p>
          {LANDING_KINDS.map((kind) => (
            <Checkbox
              key={kind}
              checked={filter.includes(kind)}
              onCheckedChange={(on) => set(kind, on)}
              className={styles.mapFilterItem}
              label={<span title={HINTS[kind]}>{LABELS[kind]}</span>}
            />
          ))}
          {(filter.length > 0 || (structures && docks.access === 'scope')) && (
            <div className={styles.mapFilterFoot}>
              {filter.length > 0 && (
                <p className={styles.mapFilterNote}>
                  {count === null
                    ? 'Finding the systems…'
                    : `${count} ${shown === 1 ? 'system' : 'systems'} · jumps land only there`}
                  {lookingUp > 0 && ` · looking up ${formatNumber(lookingUp)} in range`}
                </p>
              )}
              {structures && docks.access === 'scope' && (
                <p className={styles.mapFilterNote}>
                  Your alliance&apos;s structures need the Structures permission. <a href={grant}>Allow it</a>
                </p>
              )}
              {filter.length > 0 && (
                <button type="button" className={styles.mapFilterClear} onClick={() => onChange([])}>
                  Clear the filter
                </button>
              )}
            </div>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
