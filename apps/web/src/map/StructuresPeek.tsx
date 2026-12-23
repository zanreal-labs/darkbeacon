'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { Building2 } from 'lucide-react';
import { structureKindText, structureLabel, useKnownStructures } from '../lib/known-structures';
import { AccessPrompt } from '../components/AccessPrompt';
import { Avatar, Button } from '../ui';
import { InsideMapPopup, NodeHint } from './NodeIntel';
import { OwnerTag } from './OwnerTag';
import { StructureStatusLine } from './widgets/StructureStatus';
import { useStandings } from '../lib/intel';
import styles from './StructuresPeek.module.css';

/** Stations and structures listed until the rest are asked for. */
const SHOWN = 10;

/**
 * The stations and Upwell structures of a known-space system under the pointer, next to its node:
 * NPC stations, public structures and those my characters may use (looking them up keeps those for
 * the jump planner). The pointer may move onto it (it stays while the pointer is on it), where
 * "+N more" opens the whole list.
 */
export function StructuresPeek({
  solarSystemId,
  name,
  rect,
  onEnter,
  onLeave,
}: {
  solarSystemId: number;
  name: string;
  /** The node on screen (client coordinates). */
  rect: { left: number; right: number; top: number };
  /** The pointer moved onto the peek (mouse events: they come after the node's mouse leave). */
  onEnter?(): void;
  onLeave?(): void;
}) {
  // Kept inside the window: moved up by its measured height when the node is low on screen.
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el) el.style.setProperty('--peek-height', `${el.offsetHeight}px`);
  });
  const [all, setAll] = useState(false);
  const known = useKnownStructures([solarSystemId]);
  const standings = useStandings();
  // My corporations' structures first: their fuel and timers are what the peek is looked at for.
  const docks = [...(known.bySystem.get(solarSystemId) ?? [])].sort(
    (a, b) => Number(Boolean(b.status)) - Number(Boolean(a.status)),
  );
  // The peek lives for a glance: the time it opened is close enough for days and hours left.
  const [now] = useState(Date.now);
  const shown = all ? docks : docks.slice(0, SHOWN);
  // Right of the node, or left of it near the window's right edge.
  const left = rect.right + 360 > window.innerWidth ? Math.max(8, rect.left - 348) : rect.right + 8;
  return (
    <InsideMapPopup>
      <div
        className={styles.peek}
        ref={ref}
        role="group"
        aria-label={`Stations and structures in ${name}`}
        style={{ left, top: `max(8px, min(${rect.top}px, calc(100vh - var(--peek-height, 0px) - 8px)))` }}
        onMouseEnter={onEnter}
        onMouseLeave={onLeave}
      >
        <div className={styles.head}>Stations and structures</div>
        {known.isLoading ? (
          <p className={styles.note}>Looking up</p>
        ) : shown.length === 0 ? (
          <p className={styles.note}>None known</p>
        ) : (
          <ul className={styles.list}>
            {shown.map((d) => (
              <li key={d.id} data-status={d.status ? '' : undefined}>
                {d.typeId ? (
                  <Avatar
                    src={`https://images.evetech.net/types/${d.typeId}/icon?size=32`}
                    name={d.typeName ?? d.name}
                    size={16}
                    shape="rounded"
                  />
                ) : (
                  <Building2 aria-hidden />
                )}
                {structureKindText(d) && <b className={styles.type}>{structureKindText(d)}</b>}
                <NodeHint text={d.name}>
                  <span>{structureLabel(d, name)}</span>
                </NodeHint>
                <OwnerTag owner={d.owner} standings={standings} />
                {d.status && (
                  <StructureStatusLine
                    status={d.status}
                    now={now}
                    className={styles.status}
                    details={false}
                  />
                )}
              </li>
            ))}
            {shown.length < docks.length && (
              <li data-more>
                <Button size="sm" onClick={() => setAll(true)}>
                  Show {docks.length - shown.length} more
                </Button>
              </li>
            )}
          </ul>
        )}
        {known.access === 'scope' && (
          <AccessPrompt extra="structures" className={styles.note}>
            Your alliance&apos;s citadels need Citadels access.
          </AccessPrompt>
        )}
        {known.access === 'unavailable' && (
          <p className={styles.note}>EVE did not answer for private ones.</p>
        )}
      </div>
    </InsideMapPopup>
  );
}
