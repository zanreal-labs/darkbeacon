'use client';

import { useEffect, useState } from 'react';
import {
  blocksToReach,
  FUEL_BLOCK_M3,
  fuelPerHour,
  type KnownStructureDto,
  type StructureStatusDto,
} from '@darkbeacon/shared';
import { DialogPanel, Field, Input, Row, Rows, SheetBody, SheetHeader, StatusDot } from '../../ui';
import { StructureStatusLine, timeLeft } from './StructureStatus';
import styles from './StructureFuelSheet.module.css';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** How far back the chart looks. */
const CHART_PAST = 30 * DAY;
const TARGET_DEFAULT_DAYS = 30;

const count = (n: number) => Math.round(n).toLocaleString('en-GB').replace(/,/g, ' ');

/** A date and time on the viewer's own clock: "6 Mar 2027, 10:00". */
export function localTime(at: number): string {
  return new Date(at).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** The days of fuel the structure had at each moment, from its history: the line the chart draws. */
export function burndown(
  status: Pick<StructureStatusDto, 'fuelExpires' | 'fuelHistory' | 'readAt'>,
  now: number,
): { past: Array<[number, number]>; future: Array<[number, number]>; from: number; to: number } {
  const history = status.fuelHistory?.length
    ? status.fuelHistory
    : [{ at: status.readAt, fuelExpires: status.fuelExpires }];
  const from = Math.max(history[0]!.at, now - CHART_PAST);
  const left = (expires: number | null, at: number) =>
    expires === null ? 0 : Math.max(0, expires - at) / DAY;
  const past: Array<[number, number]> = [];
  history.forEach((h, i) => {
    const end = Math.min(history[i + 1]?.at ?? now, now);
    if (end < from) return;
    const start = Math.max(h.at, from);
    past.push([start, left(h.fuelExpires, start)], [end, left(h.fuelExpires, end)]);
  });
  const expires = status.fuelExpires;
  const future: Array<[number, number]> =
    expires !== null && expires > now
      ? [
          [now, left(expires, now)],
          [expires, 0],
        ]
      : [];
  return { past, future, from, to: Math.max(expires ?? now, now + DAY) };
}

/** Days of fuel over time: what burned (with each refuel's jump) and the line to empty. */
function BurndownChart({ status, now }: { status: StructureStatusDto; now: number }) {
  const { past, future, from, to } = burndown(status, now);
  const width = 320;
  const height = 120;
  const top = Math.max(1, ...past.map(([, d]) => d), ...future.map(([, d]) => d));
  const x = (at: number) => ((at - from) / Math.max(1, to - from)) * width;
  const y = (days: number) => height - (days / top) * (height - 8);
  const line = (points: Array<[number, number]>) =>
    points.map(([at, d]) => `${x(at).toFixed(1)},${y(d).toFixed(1)}`).join(' ');
  return (
    <figure className={styles.chart}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={`Fuel over time: ${Math.round(top)} days at most, runs out ${status.fuelExpires ? localTime(status.fuelExpires) : 'now'}`}
      >
        <line className={styles.now} x1={x(now)} x2={x(now)} y1={0} y2={height} />
        {past.length > 0 && <polyline className={styles.past} points={line(past)} />}
        {future.length > 0 && <polyline className={styles.future} points={line(future)} />}
      </svg>
      <figcaption className={styles.axis}>
        <span>{localTime(from).replace(/, \d\d:\d\d$/, '')}</span>
        <span>Now</span>
        <span>{localTime(to).replace(/, \d\d:\d\d$/, '')}</span>
      </figcaption>
    </figure>
  );
}

function useTargetDays(structureId: number): [string, (value: string) => void] {
  const key = `dbk:fuel-target:${structureId}`;
  // The sheet opens on a click, never in the server's render: storage is there to read.
  const [value, setValue] = useState(
    () =>
      (typeof window === 'undefined' ? null : window.localStorage.getItem(key)) ??
      String(TARGET_DEFAULT_DAYS),
  );
  return [
    value,
    (next) => {
      setValue(next);
      window.localStorage.setItem(key, next);
    },
  ];
}

/**
 * One of my corporations' structures as EVE reads it: fuel with its burndown, what it burns, the
 * blocks to bring for fuel to last as long as wanted, its services and state.
 */
export function StructureFuelSheet({
  structure,
  title,
  open,
  onOpenChange,
}: {
  structure: KnownStructureDto & { status: StructureStatusDto };
  title: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { status } = structure;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const [days, setDays] = useTargetDays(structure.id);
  const perHour = fuelPerHour(structure.typeId, status.services);
  const expires = status.fuelExpires;
  const target = Number(days);
  const until = now + (Number.isFinite(target) && target > 0 ? target : 0) * DAY;
  const bring = perHour === null ? null : blocksToReach(expires, until, perHour, now);

  return (
    <DialogPanel open={open} onOpenChange={onOpenChange} width={420} aria-describedby={undefined}>
      <SheetHeader title={title} summary={structure.typeName ?? undefined} />
      <SheetBody className={styles.body}>
        <StructureStatusLine status={status} now={now} />
        <BurndownChart status={status} now={now} />
        <Rows className={styles.flush}>
          <Row
            title="Fuel runs out"
            meta={
              expires !== null && expires > now
                ? `${localTime(expires)}, in ${timeLeft(expires - now)}`
                : 'No fuel: low power'
            }
          />
          {perHour !== null && (
            <Row title="Burns" meta={`${count(perHour)} blocks an hour, ${count(perHour * 24)} a day`} />
          )}
          {perHour !== null && expires !== null && expires > now && (
            <Row title="Fuel left" meta={`About ${count(((expires - now) / HOUR) * perHour)} blocks`} />
          )}
        </Rows>
        <Field label="Fuel for" hint="Days from now">
          <Input
            inputMode="numeric"
            value={days}
            onChange={(e) => setDays(e.target.value.replace(/\D/g, ''))}
          />
        </Field>
        {bring !== null && (
          <p className={styles.bring} aria-live="polite">
            {bring === 0 ? (
              'Enough fuel already'
            ) : (
              <>
                Bring <b>{count(bring)} blocks</b>, {count(bring * FUEL_BLOCK_M3)} m³
              </>
            )}
          </p>
        )}
        {status.services.length > 0 && (
          <Rows className={styles.flush} aria-label="Services">
            {status.services.map((s) => (
              <Row
                key={s.name}
                leading={
                  <StatusDot color={s.online ? 'var(--dbk-color-success)' : 'var(--dbk-color-text-subtle)'} />
                }
                title={s.name}
                meta={s.online ? 'Online' : 'Offline'}
              />
            ))}
          </Rows>
        )}
      </SheetBody>
    </DialogPanel>
  );
}
