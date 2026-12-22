'use client';

import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { Check, Maximize2, Minimize2, Pencil } from 'lucide-react';
import {
  Badge,
  Button,
  IconButton,
  PanelDrawer,
  SheetBody,
  SheetFooter,
  SheetHeader,
  ShipRender,
  Spinner,
} from '../ui';
import { ThreatBadges, type ThreatsBySystem } from '../lib/threats';
import { ShareButton, SystemPill } from './JumpPanel';
import { leaveText, stepText, type Hop } from './live';
import type { TravelLeg, TravelSystem } from './travel';
import styles from './jump.module.css';

/** The character a live route follows, as the route shows it. */
export interface LivePilotView {
  name: string;
  shipTypeId: number | null;
  shipName: string | null;
  online: boolean | null;
}

/** Where the way from the pilot's system stands. */
export type LiveStatus = 'ok' | 'pending' | 'none' | 'error';

export interface LiveRouteProps {
  pilot: LivePilotView;
  /** The pilot's system. */
  here: TravelSystem;
  /** Legs flown since the route was set, oldest first (marked done). */
  flown: readonly TravelLeg[];
  /** Legs from `here` to the destination; empty once there. */
  ahead: readonly TravelLeg[];
  destination: { id: number; name: string };
  status: LiveStatus;
  /** A system as the map writes a place: "J014348 (Home)", "Amamake (WH2)". */
  place(id: number, name: string): string;
  /** Which signature a wormhole leg leaves through. */
  hop(leg: TravelLeg): Hop | null;
  /** A map hole ahead that is end of life or critical. */
  warning(leg: TravelLeg): 'EOL' | 'Critical' | null;
  /** Gate camps, battles and evictions going on, by EVE id. */
  threats?: ThreatsBySystem;
  /** The route as a link for the fleet. */
  onShare(): Promise<string>;
  phone: boolean;
  /** Phones: the sheet is shown (dragged down, it hides until "Show route"). */
  open?: boolean;
  onOpenChange?(open: boolean): void;
  /** Phones: the sheet covers the whole map. */
  full?: boolean;
  onFull?(full: boolean): void;
  /** Phones: back to the planner's controls. */
  onEdit?(): void;
}

interface Row {
  system: TravelSystem;
  state: 'done' | 'here' | 'ahead' | 'end';
  /** How the route leaves the system; null at the destination. */
  leave: TravelLeg | null;
}

/** The route as one path of systems: flown, where the pilot is, and what is left. */
function rowsOf(flown: readonly TravelLeg[], here: TravelSystem, ahead: readonly TravelLeg[]): Row[] {
  const rows: Row[] = flown.map((leg) => ({ system: leg.from, state: 'done', leave: leg }));
  rows.push({ system: here, state: 'here', leave: ahead[0] ?? null });
  ahead.forEach((leg, k) => {
    const last = k === ahead.length - 1;
    rows.push({ system: leg.to, state: last ? 'end' : 'ahead', leave: last ? null : ahead[k + 1]! });
  });
  return rows;
}

function jumpsLeft(n: number): string {
  if (n === 0) return 'Arrived';
  return `${n} ${n === 1 ? 'jump' : 'jumps'} left`;
}

/**
 * A route flown live: where the pilot is, the one thing to do next (the signature to warp to, the
 * gate to take) and the path of systems, those flown marked done, kept centred on the pilot. Beside
 * the star map on wide screens; on phones the map's sheet (Vaul), as tall as its content or the
 * whole map.
 */
export function LiveRoute(props: LiveRouteProps) {
  const { pilot, here, flown, ahead, destination, status, place, phone } = props;
  const scroller = useRef<HTMLDivElement>(null);
  // On a phone the sheet leaves the map in view: the last system flown, where the pilot is and the
  // next two; the whole path in full screen.
  const all = rowsOf(flown, here, status === 'ok' ? ahead : []);
  const at = all.findIndex((row) => row.state === 'here');
  const rows = phone && !props.full ? all.slice(Math.max(0, at - 1), at + 3) : all;
  const next = status === 'ok' ? (ahead[0] ?? null) : null;
  const title = place(destination.id, destination.name);
  const summary = status === 'ok' ? jumpsLeft(ahead.length) : null;

  // The pilot's row stays in the middle of the path as they fly.
  useLayoutEffect(() => {
    const box = scroller.current;
    const row = box?.querySelector<HTMLElement>('[data-state="here"]');
    if (!box || !row || box.scrollHeight <= box.clientHeight) return;
    const a = box.getBoundingClientRect();
    const b = row.getBoundingClientRect();
    const delta = b.top + b.height / 2 - (a.top + a.height / 2);
    if (Math.abs(delta) < 4) return;
    if (typeof box.scrollBy === 'function') box.scrollBy({ top: delta, behavior: 'smooth' });
    else box.scrollTop += delta;
  }, [here.id, flown.length, phone, props.full]);

  const share = (
    <ShareButton
      onShare={props.onShare}
      freight={null}
      copied={() => 'Each pilot who opens it follows the route from where they are.'}
    />
  );
  const body = (
    <>
      <NextStep pilot={pilot} here={here} next={next} status={status} hop={props.hop} place={place} />
      <ol className={styles.livePath} aria-label="Systems on the route">
        {rows.map((row, k) => (
          <PathRow key={`${row.system.id}:${k}`} row={row} {...props} />
        ))}
      </ol>
    </>
  );

  if (phone)
    return (
      <PanelDrawer
        open={props.open ?? true}
        onOpenChange={(open) => props.onOpenChange?.(open)}
        title="Live route"
        fit={!props.full}
      >
        <SheetHeader
          title={title}
          summary={summary}
          actions={
            <>
              <IconButton
                size="sm"
                label={props.full ? 'Show the map' : 'Full screen'}
                icon={props.full ? <Minimize2 /> : <Maximize2 />}
                onClick={() => props.onFull?.(!props.full)}
              />
              {share}
            </>
          }
          onClose={() => props.onOpenChange?.(false)}
        />
        <SheetBody ref={scroller}>{body}</SheetBody>
        <SheetFooter>
          <Button icon={<Pencil />} onClick={props.onEdit}>
            Edit route
          </Button>
        </SheetFooter>
      </PanelDrawer>
    );

  return (
    <aside className={styles.livePanel} aria-label="Live route">
      <header className={styles.liveHead}>
        <div className={styles.liveTitle}>
          <strong>{title}</strong>
          {summary && <span>{summary}</span>}
        </div>
        {share}
      </header>
      <div ref={scroller} className={styles.liveBody}>
        {body}
      </div>
    </aside>
  );
}

/** The one thing to do now, with the pilot's ship: the signature to warp to, or the gate. */
function NextStep({
  pilot,
  here,
  next,
  status,
  hop,
  place,
}: {
  pilot: LivePilotView;
  here: TravelSystem;
  next: TravelLeg | null;
  status: LiveStatus;
  hop(leg: TravelLeg): Hop | null;
  place(id: number, name: string): string;
}) {
  const where = place(here.id, here.name);
  let line: ReactNode;
  if (status === 'pending')
    line = (
      <>
        <Spinner label="Planning" /> Finding the way
      </>
    );
  else if (status === 'none') line = 'No way from here with your route options';
  else if (status === 'error') line = 'The route did not load';
  else line = next ? stepText(next, hop(next)) : `Arrived in ${where}`;
  return (
    <section className={styles.liveNext} aria-label="Next step" aria-live="polite">
      {pilot.shipTypeId !== null ? (
        <ShipRender typeId={pilot.shipTypeId} name={pilot.shipName ?? 'Ship'} size={40} />
      ) : null}
      <div className={styles.liveNextText}>
        <strong data-tone={status === 'ok' ? undefined : status}>{line}</strong>
        <span>
          {pilot.name} in {where}
          {pilot.online === false ? ', offline' : ''}
        </span>
      </div>
    </section>
  );
}

function PathRow({
  row,
  place,
  hop,
  warning,
  threats,
}: { row: Row } & Pick<LiveRouteProps, 'place' | 'hop' | 'warning' | 'threats'>) {
  const { system, state, leave } = row;
  const warn = leave && state !== 'done' ? warning(leave) : null;
  return (
    <li
      className={styles.liveRow}
      data-state={state}
      aria-current={state === 'here' ? 'location' : undefined}
    >
      <span className={styles.liveMark} aria-hidden>
        {state === 'done' ? <Check /> : null}
      </span>
      <div className={styles.liveSystem}>
        <span className={styles.liveName}>
          <SystemPill system={system} />
          <strong>{place(system.id, system.name)}</strong>
          {state === 'done' && <span className="sr-only">, flown</span>}
          {state !== 'done' && <ThreatBadges threats={threats?.get(system.id) ?? []} />}
        </span>
        {leave ? (
          <span className={styles.liveLeave}>
            {leaveText(leave, hop(leave))}
            {warn && (
              <Badge tone={warn === 'Critical' ? 'danger' : 'warning'} className={styles.liveWarn}>
                {warn}
              </Badge>
            )}
          </span>
        ) : state === 'end' ? (
          <span className={styles.liveLeave}>Destination</span>
        ) : null}
      </div>
    </li>
  );
}
