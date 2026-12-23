'use client';

import { Clock, Fuel, PlugZap, ShieldAlert, ShieldOff, Unplug } from 'lucide-react';
import {
  FUEL_LOW_MS,
  FUEL_RESERVE_MS,
  structureTrouble,
  type KnownStructureDto,
  type StructureDto,
  type StructureState,
  type StructureStatusDto,
  type StructureTrouble,
} from '@darkbeacon/shared';
import { structureLabel } from '../../lib/known-structures';
import { NodeHint } from '../NodeIntel';
import styles from './StructureStatus.module.css';

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

/** Time left, short: `12d 4h`, `5h 20m`, `14m`; `0m` once it ran out. */
export function timeLeft(ms: number): string {
  const left = Math.max(0, ms);
  const days = Math.floor(left / DAY);
  const hours = Math.floor((left % DAY) / HOUR);
  const minutes = Math.floor((left % HOUR) / 60_000);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

/** An EVE time (UTC) as the game shows it, with the day: `Fri 18:00 ET`. */
export function eveTime(at: number): string {
  const d = new Date(at);
  const day = d.toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' });
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
  return `${day} ${time} ET`;
}

/** The states worth a word: a timer, the next stage open to attack, and the structure's life. */
const STATE_LABEL: Partial<Record<StructureState, string>> = {
  armor_reinforce: 'Armor timer',
  hull_reinforce: 'Hull timer',
  armor_vulnerable: 'Armor vulnerable',
  hull_vulnerable: 'Hull vulnerable',
  anchoring: 'Anchoring',
  anchor_vulnerable: 'Anchoring, vulnerable',
  onlining_vulnerable: 'Onlining',
  deploy_vulnerable: 'Deploying',
  unanchored: 'Unanchored',
};

export const TROUBLE_TEXT: Record<StructureTrouble, string> = {
  reinforced: 'Reinforced',
  vulnerable: 'Vulnerable',
  unanchoring: 'Unanchoring',
  'low-power': 'Low power: no fuel',
  'fuel-critical': 'Fuel for under a day',
  'fuel-low': 'Fuel for under 7 days',
  'fuel-reserve': 'Fuel reserve: under 14 days',
  'fuel-watch': 'Fuel for under 30 days',
};

/** How bad a trouble is: `danger` needs someone now, `warning` soon. */
export function troubleTone(trouble: StructureTrouble | null): 'danger' | 'warning' | undefined {
  if (trouble === null || trouble === 'fuel-watch') return undefined;
  return trouble === 'fuel-reserve' || trouble === 'unanchoring' ? 'warning' : 'danger';
}

/**
 * How one of my corporations' structures stands, in one line of chips: fuel left, the state with
 * its timer while one runs, unanchoring, services that are off. Coloured only when something is.
 */
export function StructureStatusLine({
  status,
  now,
  className,
  details = true,
}: {
  status: StructureStatusDto;
  now: number;
  className?: string;
  /** Lists leave fuel and the reinforcement hour to the structure's details. */
  details?: boolean;
}) {
  const fuelLeft = status.fuelExpires === null ? null : status.fuelExpires - now;
  const fuelTone =
    fuelLeft === null || fuelLeft <= 0
      ? 'danger'
      : fuelLeft < FUEL_LOW_MS
        ? 'danger'
        : fuelLeft < FUEL_RESERVE_MS
          ? 'warning'
          : undefined;
  const state = STATE_LABEL[status.state];
  const stateTone =
    status.state === 'armor_reinforce' || status.state === 'hull_reinforce'
      ? 'danger'
      : status.state === 'armor_vulnerable' || status.state === 'hull_vulnerable'
        ? 'danger'
        : undefined;
  const offline = status.services.filter((s) => !s.online);
  return (
    <span className={className ? `${styles.line} ${className}` : styles.line} aria-label="Structure status">
      {details && (
        <NodeHint
          text={
            status.fuelExpires === null
              ? 'No fuel: low power (shield and armor only, services off)'
              : `Fuel runs out ${eveTime(status.fuelExpires)}`
          }
        >
          <span className={styles.chip} data-tone={fuelTone}>
            {fuelLeft === null || fuelLeft <= 0 ? <Unplug aria-hidden /> : <Fuel aria-hidden />}
            {fuelLeft === null || fuelLeft <= 0 ? 'Low power' : timeLeft(fuelLeft)}
          </span>
        </NodeHint>
      )}
      {state && (
        <NodeHint
          text={status.stateTimerEnd !== null ? `${state}: ends ${eveTime(status.stateTimerEnd)}` : state}
        >
          <span className={styles.chip} data-tone={stateTone}>
            {stateTone ? <ShieldAlert aria-hidden /> : <Clock aria-hidden />}
            {state}
            {status.stateTimerEnd !== null && status.stateTimerEnd > now && (
              <b>{timeLeft(status.stateTimerEnd - now)}</b>
            )}
          </span>
        </NodeHint>
      )}
      {status.unanchorsAt !== null && status.unanchorsAt > now && (
        <NodeHint text={`Unanchors ${eveTime(status.unanchorsAt)}`}>
          <span className={styles.chip} data-tone="warning">
            <ShieldOff aria-hidden />
            Unanchoring <b>{timeLeft(status.unanchorsAt - now)}</b>
          </span>
        </NodeHint>
      )}
      {offline.length > 0 && (
        <NodeHint text={`Offline: ${offline.map((s) => s.name).join(', ')}`}>
          <span className={styles.chip} data-tone={fuelTone === 'danger' ? undefined : 'warning'}>
            <PlugZap aria-hidden />
            {offline.length === status.services.length ? 'Services off' : `${offline.length} off`}
          </span>
        </NodeHint>
      )}
      {details && status.reinforceHour !== null && (
        <NodeHint text="Reinforcements end around this hour, EVE time">
          <span className={styles.subtle}>RF {String(status.reinforceHour).padStart(2, '0')}:00</span>
        </NodeHint>
      )}
    </span>
  );
}

/** The worst trouble among structures, for a badge; null when all are fine. */
export function worstTrouble(statuses: readonly StructureStatusDto[], now: number): StructureTrouble | null {
  const order: StructureTrouble[] = [
    'reinforced',
    'vulnerable',
    'low-power',
    'fuel-critical',
    'fuel-low',
    'unanchoring',
    'fuel-reserve',
    'fuel-watch',
  ];
  let worst: StructureTrouble | null = null;
  for (const s of statuses) {
    const trouble = structureTrouble(s, now);
    if (trouble !== null && (worst === null || order.indexOf(trouble) < order.indexOf(worst)))
      worst = trouble;
  }
  return worst;
}

const plain = (name: string) => name.trim().toLowerCase();

/**
 * The structures noted on the map that one of my corporations' structures read from EVE stands in
 * for: the same name (with or without EVE's "<System> - " prefix) and the same owner (by id, else
 * by name). EVE's reading, with fuel and timers, is shown in their place.
 */
export function replacedByEve(
  noted: readonly StructureDto[],
  eve: readonly KnownStructureDto[],
  systemName: string,
): Set<string> {
  const replaced = new Set<string>();
  for (const s of noted) {
    if (!s.owner) continue;
    const owner = s.owner;
    const same = eve.some(
      (k) =>
        k.status &&
        k.owner &&
        (owner.id !== null ? k.owner.id === owner.id : plain(k.owner.name ?? '') === plain(owner.name)) &&
        (plain(k.name) === plain(s.name) || plain(structureLabel(k, systemName)) === plain(s.name)),
    );
    if (same) replaced.add(s.id);
  }
  return replaced;
}
