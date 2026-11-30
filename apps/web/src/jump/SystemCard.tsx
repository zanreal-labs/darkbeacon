'use client';

import { useEffect, useState } from 'react';
import { Ban, Building2, Flag, MapPin, X } from 'lucide-react';
import { structureLabel, useKnownStructures, useStructuresGrantHref } from '../lib/known-structures';
import { Avatar, Button, IconButton } from '../ui';
import { formatLy } from './format';
import { distanceLy, hasStation, noCynoReason, securityColor, securityLabel, type StarModel } from './model';
import styles from './jump.module.css';

/** Stations and structures listed on the card; the rest are counted. */
const SHOWN_DOCKS = 8;

/** A pointer resting this long on a system looks its stations and structures up. */
const REST_MS = 400;

/**
 * A system under the pointer (a preview) or clicked (pinned, with its actions): name, security,
 * region, how far it is from the start and whether a jump can land there.
 */
export function SystemCard({
  model,
  system,
  at,
  pinned,
  origin,
  rangeLy,
  avoided,
  chainName,
  travel = false,
  onClose,
  onOrigin,
  onDestination,
  onAvoid,
}: {
  model: StarModel;
  system: number;
  at: { x: number; y: number };
  pinned: boolean;
  origin: number | null;
  rangeLy: number;
  avoided: boolean;
  /** The viewer's chain reaches this system through a wormhole. */
  chainName: string | null;
  /** Planning a trip without a jump drive: no range, cynos or avoid list (those are the jump mode's). */
  travel?: boolean;
  onClose(): void;
  onOrigin(): void;
  onDestination(): void;
  onAvoid(): void;
}) {
  const security = model.security[system]!;
  const noCyno = travel ? null : noCynoReason(model, system);
  const distance = !travel && origin !== null && origin !== system ? distanceLy(model, origin, system) : null;
  // Where one can dock, once the card is pinned or the pointer rests (a passing one asks nothing).
  const [restedOn, setRestedOn] = useState<number | null>(null);
  useEffect(() => {
    if (pinned) return;
    const timer = setTimeout(() => setRestedOn(system), REST_MS);
    return () => clearTimeout(timer);
  }, [system, pinned]);
  const name = model.names[system]!;
  const asked = pinned || restedOn === system;
  const lookup = useKnownStructures([model.ids[system]!], asked);
  const known = lookup.bySystem.get(model.ids[system]!) ?? [];
  const grant = useStructuresGrantHref();
  const docks = known.slice(0, SHOWN_DOCKS);
  return (
    <div
      className={styles.card}
      data-pinned={pinned || undefined}
      role={pinned ? 'dialog' : 'tooltip'}
      aria-label={model.names[system]}
      // Next to the pointer, but never past the right or bottom edge.
      style={{
        left: `max(8px, min(${at.x + 14}px, calc(100% - 336px)))`,
        top: `max(8px, min(${at.y + 14}px, calc(100% - ${(pinned ? 200 : 120) + Math.max(docks.length, 2) * 20}px)))`,
      }}
    >
      <div className={styles.cardHead}>
        <span className={styles.secPill} style={{ background: securityColor(security) }}>
          {securityLabel(security)}
        </span>
        <strong className={styles.cardName}>{model.names[system]}</strong>
        {pinned && (
          <IconButton
            size="sm"
            variant="ghost"
            label="Close"
            icon={<X />}
            tooltip={false}
            onClick={onClose}
          />
        )}
      </div>
      <div className={styles.cardMeta}>
        {model.regionNames[model.regionOf[system]!]}
        {hasStation(model, system) && ' · NPC station'}
      </div>
      {distance !== null && (
        <div className={styles.cardLine}>
          {formatLy(distance)} from {model.names[origin!]}
          {noCyno === null && (
            <span data-tone={distance <= rangeLy ? 'ok' : 'far'}>
              {distance <= rangeLy ? ' · in range' : ' · out of range'}
            </span>
          )}
        </div>
      )}
      {chainName && <div className={styles.cardChain}>{chainName} has a wormhole here</div>}
      {noCyno && <div className={styles.cardWarn}>{noCyno}</div>}
      {docks.length > 0 && (
        <ul className={styles.cardDocks} aria-label="Stations and structures">
          {docks.map((d) => (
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
              <span>{structureLabel(d, name)}</span>
              {d.owner?.ticker && <em>[{d.owner.ticker}]</em>}
            </li>
          ))}
          {known.length > SHOWN_DOCKS && <li data-more>+{known.length - SHOWN_DOCKS} more</li>}
        </ul>
      )}
      {/* Said, not left blank: still asking, nothing there, or why private ones are missing. */}
      {asked && lookup.isLoading && (
        <div className={styles.cardNote}>Looking up stations and structures…</div>
      )}
      {asked && !lookup.isLoading && known.length === 0 && (
        <div className={styles.cardNote}>No stations or structures known</div>
      )}
      {asked && lookup.access === 'scope' && (
        <div className={styles.cardNote}>
          Your alliance&apos;s structures need the Structures permission
          {pinned && (
            <>
              {' '}
              · <a href={grant}>Allow</a>
            </>
          )}
        </div>
      )}
      {asked && lookup.access === 'unavailable' && (
        <div className={styles.cardNote}>EVE did not answer for structures you may use</div>
      )}
      {pinned && (
        <div className={styles.cardActions}>
          <Button size="sm" icon={<MapPin />} onClick={onOrigin}>
            Start here
          </Button>
          <Button size="sm" icon={<Flag />} onClick={onDestination}>
            Destination
          </Button>
          {!travel && (
            <Button size="sm" variant="ghost" icon={<Ban />} onClick={onAvoid}>
              {avoided ? 'Stop avoiding' : 'Avoid'}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
