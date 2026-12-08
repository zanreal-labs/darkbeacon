'use client';

import { Building2, Filter, KeyRound, X } from 'lucide-react';
import { DOCK_STRUCTURE_HINTS, DOCK_STRUCTURE_LABELS } from '@darkbeacon/shared';
import { useGrantHref } from '../components/AccessPrompt';
import { Menu, MenuCheckboxItem, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from '../ui';
import type { DockSystems } from './docks';
import { formatNumber } from './format';
import { LANDING_KINDS, type LandingKind } from './settings';
import styles from './jump.module.css';

const LABELS: Record<LandingKind, string> = { station: 'NPC station', ...DOCK_STRUCTURE_LABELS };
const HINTS: Record<LandingKind, string> = {
  station: 'No supercarriers or titans (they dock at Keepstars only)',
  ...DOCK_STRUCTURE_HINTS,
};
/** The type whose icon stands for each kind (Other Upwell: the Astrahus). */
const ICON_TYPE: Partial<Record<LandingKind, number>> = {
  keepstar: 35834,
  fortizar: 35833,
  sotiyo: 35827,
  other: 35832,
};

function KindIcon({ kind }: { kind: LandingKind }) {
  const type = ICON_TYPE[kind];
  if (!type) return <Building2 aria-hidden />;
  return (
    <img
      className={styles.mapFilterIconImg}
      src={`https://images.evetech.net/types/${type}/icon?size=32`}
      alt=""
      width={18}
      height={18}
    />
  );
}

/**
 * The star map's filter, an icon beside its search that opens a menu: tick NPC stations or kinds
 * of Upwell structures and only systems with one stand out on the map, and jumps land only there.
 * The menu stays open while ticking; under the kinds it says how many systems pass, what is still
 * being looked up in range, and when the Structures permission is missing.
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
  const grant = useGrantHref('structures');
  const set = (kind: LandingKind, on: boolean) =>
    onChange(LANDING_KINDS.filter((k) => (k === kind ? on : filter.includes(k))));
  const active = filter.length > 0;
  const names = filter.map((k) => LABELS[k]).join(', ');
  const count = active && shown !== null && docks.ready ? shown : null;
  return (
    <Menu>
      <MenuTrigger asChild>
        <button
          type="button"
          className={styles.mapFilterButton}
          data-active={active || undefined}
          aria-label={active ? `Filter: ${names}` : 'Filter systems'}
          title={active ? `Filter: ${names}` : 'Filter systems'}
        >
          <Filter aria-hidden />
          {(active || lookingUp > 0) && (
            <span className={styles.mapFilterDot} data-busy={lookingUp > 0 || undefined} aria-hidden />
          )}
        </button>
      </MenuTrigger>
      <MenuContent className={styles.mapFilterMenu}>
        <MenuLabel>Show only systems with</MenuLabel>
        {LANDING_KINDS.map((kind) => (
          <MenuCheckboxItem
            key={kind}
            checked={filter.includes(kind)}
            onCheckedChange={(on) => set(kind, on)}
            // Ticking several kinds keeps the menu open.
            onSelect={(e) => e.preventDefault()}
            icon={<KindIcon kind={kind} />}
          >
            <span title={HINTS[kind]}>{LABELS[kind]}</span>
          </MenuCheckboxItem>
        ))}
        {active && (
          <>
            <MenuSeparator />
            <p className={styles.mapFilterSummary}>
              {count === null ? (
                'Finding the systems…'
              ) : (
                <>
                  <strong>{formatNumber(count)}</strong> {count === 1 ? 'system' : 'systems'} · jumps land
                  only there
                </>
              )}
              {lookingUp > 0 && <span> · looking up {formatNumber(lookingUp)} in range</span>}
            </p>
            {filter.some((k) => k !== 'station') && docks.access === 'scope' && (
              <MenuItem href={grant} icon={<KeyRound />} className={styles.mapFilterLink}>
                Grant access to your alliance&apos;s citadels
              </MenuItem>
            )}
            <MenuItem icon={<X />} onSelect={() => onChange([])}>
              Clear filter
            </MenuItem>
          </>
        )}
      </MenuContent>
    </Menu>
  );
}
