'use client';

import { Building2 } from 'lucide-react';
import { structureKindText, structureLabel, useKnownStructures } from '../lib/known-structures';
import { Avatar } from '../ui';
import { OwnerTag } from './OwnerTag';
import { useStandings } from '../lib/intel';
import styles from './StructuresPeek.module.css';

/** Stations and structures listed; the rest are counted. */
const SHOWN = 10;

/**
 * The stations and Upwell structures of a known-space system under the pointer, next to its node:
 * NPC stations, public structures and those my characters may use (looking them up keeps those for
 * the jump planner). Out of the pointer's way: it takes no clicks.
 */
export function StructuresPeek({
  solarSystemId,
  name,
  rect,
}: {
  solarSystemId: number;
  name: string;
  /** The node on screen (client coordinates). */
  rect: { left: number; right: number; top: number };
}) {
  const known = useKnownStructures([solarSystemId]);
  const standings = useStandings();
  const docks = known.bySystem.get(solarSystemId) ?? [];
  const shown = docks.slice(0, SHOWN);
  // Right of the node, or left of it near the window's right edge.
  const left = rect.right + 360 > window.innerWidth ? Math.max(8, rect.left - 348) : rect.right + 8;
  return (
    <div
      className={styles.peek}
      role="tooltip"
      aria-label={`Stations and structures in ${name}`}
      style={{ left, top: Math.max(8, rect.top) }}
    >
      <div className={styles.head}>Stations and structures</div>
      {known.isLoading ? (
        <p className={styles.note}>Looking up…</p>
      ) : shown.length === 0 ? (
        <p className={styles.note}>None known</p>
      ) : (
        <ul className={styles.list}>
          {shown.map((d) => (
            <li key={d.id} title={d.name}>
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
              <span>{structureLabel(d, name)}</span>
              <OwnerTag owner={d.owner} standings={standings} />
            </li>
          ))}
          {docks.length > SHOWN && <li data-more>+{docks.length - SHOWN} more · all in System info</li>}
        </ul>
      )}
      {known.access === 'scope' && (
        <p className={styles.note}>
          Your alliance&apos;s structures need the Structures permission (Characters page).
        </p>
      )}
      {known.access === 'unavailable' && <p className={styles.note}>EVE did not answer for private ones.</p>}
    </div>
  );
}
