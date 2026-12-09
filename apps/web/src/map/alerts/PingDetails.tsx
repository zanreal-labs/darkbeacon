'use client';

import { Fragment, type ReactNode } from 'react';
import { pingPlace, type NotificationDto } from '@darkbeacon/shared';
import { useUniverseSystems } from '../../lib/universe';
import { Button, characterPortraitUrl } from '../../ui';
import { CopySystemName } from '../copy/CopySystemName';
import { NodeHint } from '../NodeIntel';
import { usePlaceMap } from './pingPlaces';
import { useCharacterId } from './portraits';
import styles from './alerts.module.css';

type Ping = Pick<
  NotificationDto,
  'title' | 'body' | 'level' | 'fields' | 'solarSystemId' | 'author' | 'createdAt'
>;

/** The https links in a ping's Comms as links, the rest as text. */
export function CommsText({ text }: { text: string }): ReactNode {
  return text.split(/(https:\/\/\S+)/).map((part, i) =>
    part.startsWith('https://') ? (
      <a key={i} href={part} target="_blank" rel="noopener noreferrer" className={styles.metaLink}>
        {part}
      </a>
    ) : (
      <Fragment key={i}>{part}</Fragment>
    ),
  );
}

/** When a ping went out, in EVE time (UTC): `20:03` today, `yesterday 20:03`, else `8 Dec 20:03`. */
export function pingTime(at: number, now: number): string {
  const day = (t: number) => Math.floor(t / 86_400_000);
  const d = new Date(at);
  const time = d.toISOString().slice(11, 16);
  const ago = day(now) - day(at);
  if (ago <= 0) return time;
  if (ago === 1) return `yesterday ${time}`;
  return `${d.getUTCDate()} ${d.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' })} ${time}`;
}

/**
 * Who leads and who sent it, in one line: "Ayla Vex, FC" when they are the same character, "FC
 * Ayla Vex, sent by Z4NR34L" when not, "Sent by Z4NR34L" with no FC.
 */
export function pingPeople(fc: string | undefined, author: string | null): string | null {
  const parts = peopleParts(fc, author);
  return parts ? parts.map((p) => (typeof p === 'string' ? p : p.name)).join('') : null;
}

/** The people line as words and names (a name gets its portrait). */
function peopleParts(fc: string | undefined, author: string | null): Array<string | { name: string }> | null {
  const same = !!fc && !!author && fc.trim().toLowerCase() === author.trim().toLowerCase();
  if (fc && author)
    return same ? [{ name: author }, ', FC'] : ['FC ', { name: fc }, ', sent by ', { name: author }];
  if (fc) return ['FC ', { name: fc }];
  return author ? ['Sent by ', { name: author }] : null;
}

/** A character's name after their portrait from CCP's image server, when the name is one. */
function Person({ name }: { name: string }) {
  const id = useCharacterId(name);
  return (
    <span className={styles.person}>
      {id !== null && (
        <img
          className={styles.portrait}
          src={characterPortraitUrl(id, 32)}
          srcSet={`${characterPortraitUrl(id, 64)} 2x`}
          alt=""
          width={16}
          height={16}
          loading="lazy"
        />
      )}
      {name}
    </span>
  );
}

function PeopleLine({ fc, author }: { fc: string | undefined; author: string | null }) {
  const parts = peopleParts(fc, author);
  if (!parts) return null;
  return (
    <p className={styles.pingMuted}>
      {parts.map((part, i) =>
        typeof part === 'string' ? <Fragment key={i}>{part}</Fragment> : <Person key={i} name={part.name} />,
      )}
    </p>
  );
}

/**
 * A ping, the same card everywhere (the map's strategic banner, the bell): the theme's neutral
 * card with a bar in the level's colour; on top the level in words and the time; then its title,
 * its message, the place it is about (a click centres the map, Copy right after it), its doctrine
 * and comms, who leads and sent it, and Acknowledge (Undo first while its sender still may).
 */
export function PingCard({
  ping,
  now,
  mapId,
  onSystem,
  title,
  mapName,
  onAcknowledge,
  undo,
  className,
}: {
  ping: Ping;
  now: number;
  /** The ping's map: while it is open, the place is written with the way from home. */
  mapId?: string;
  /** Centres the map on the system; without it the place is only named. */
  onSystem?: (solarSystemId: number) => void;
  /** The title as something else (the bell's link to the map); its text by default. */
  title?: ReactNode;
  /** The map's name, when the ping is not on the map open now. */
  mapName?: string | null;
  /** Out of my bell and off my map, on every device. */
  onAcknowledge?: () => void;
  /** Takes it back for everyone, while its sender still may. */
  undo?: (() => void) | null;
  className?: string;
}) {
  const level = ping.level ?? 'peacetime';
  const system = ping.fields?.formup ?? ping.solarSystemId ?? null;
  const universe = useUniverseSystems(system ? [system] : []);
  const placeMap = usePlaceMap(mapId);
  const realName = system ? (placeMap?.nameOf(system) ?? universe.get(system)?.name ?? null) : null;
  const place = system && realName ? pingPlace(system, placeMap, realName) : null;
  const fields = ping.fields ?? {};
  const at = new Date(ping.createdAt);
  return (
    <article className={className ? `${styles.pingCard} ${className}` : styles.pingCard} data-level={level}>
      <div className={styles.pingTop}>
        <span className={styles.pingLevel}>{level === 'strategic' ? 'Strategic' : 'Peacetime'}</span>
        <span className={styles.pingWhen}>
          {mapName && <span>{mapName}</span>}
          <NodeHint text={`${at.toISOString().slice(0, 16).replace('T', ' ')} EVE`}>
            <time dateTime={at.toISOString()}>{pingTime(ping.createdAt, now)}</time>
          </NodeHint>
        </span>
      </div>
      <p className={styles.pingTitle}>{title ?? ping.title}</p>
      {ping.body && <p className={styles.pingBody}>{ping.body}</p>}
      {place && realName && system && (
        <div className={styles.pingPlace}>
          {onSystem ? (
            <Button
              size="sm"
              variant="ghost"
              className={styles.metaPlace}
              title={`Centre the map on ${realName}`}
              onClick={() => onSystem(system)}
            >
              {place}
            </Button>
          ) : (
            <b className={styles.metaSystem}>{place}</b>
          )}
          <CopySystemName name={realName} tooltipSide="bottom" className={styles.metaCopy} />
        </div>
      )}
      {fields.doctrine && <p className={styles.pingMuted}>{fields.doctrine}</p>}
      {fields.comms && (
        <p className={styles.pingMuted}>
          <CommsText text={fields.comms} />
        </p>
      )}
      <PeopleLine fc={fields.fc} author={ping.author} />
      {(undo || onAcknowledge) && (
        <div className={styles.pingActions}>
          {undo && (
            <Button size="sm" variant="secondary" onClick={undo}>
              Undo
            </Button>
          )}
          {onAcknowledge && (
            <Button size="sm" variant="secondary" onClick={onAcknowledge}>
              Acknowledge
            </Button>
          )}
        </div>
      )}
    </article>
  );
}
