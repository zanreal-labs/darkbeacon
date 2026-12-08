'use client';

import { Fragment, useState, type ReactNode } from 'react';
import { eveTime, type NotificationDto } from '@darkbeacon/shared';
import { useUniverseSystems } from '../../lib/universe';
import { CopySystemName } from '../copy/CopySystemName';
import styles from './alerts.module.css';

type Ping = Pick<NotificationDto, 'fields' | 'solarSystemId' | 'author' | 'createdAt'>;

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

/**
 * A ping's one line under its title and message, only what is set: its system (the Formup, else
 * the system it is about: a click centres the map on it, Copy shows on hover or a long press),
 * its FC (or who sent it when it has none), Doctrine, Comms (its links open), and when, in EVE
 * time. `after` ends it (the map's name in the bell, off that map).
 */
export function PingMeta({
  ping,
  now,
  systemName,
  onSystem,
  after,
}: {
  ping: Ping;
  now: number;
  /** How the map names a system on it, and its EVE name; else its EVE name is looked up. */
  systemName?: (solarSystemId: number) => { shown: string; name: string } | null;
  /** Centres the map on the system; without it the system is only named. */
  onSystem?: (solarSystemId: number) => void;
  after?: ReactNode;
}) {
  const system = ping.fields?.formup ?? ping.solarSystemId ?? null;
  const universe = useUniverseSystems(system ? [system] : []);
  const [copy, setCopy] = useState(false);
  const named = system ? systemName?.(system) : null;
  const realName = system ? (named?.name ?? universe.get(system)?.name ?? null) : null;
  const fields = ping.fields ?? {};
  const parts: ReactNode[] = [];
  if (system && realName)
    parts.push(
      <span key="system" className={styles.metaSystem} data-copy={copy || undefined}>
        {onSystem ? (
          <button
            type="button"
            title={`Centre the map on ${realName}`}
            onClick={() => onSystem(system)}
            // A long press on a touch screen shows Copy (a mouse has it on hover).
            onContextMenu={(e) => {
              e.preventDefault();
              setCopy(true);
            }}
          >
            {named?.shown ?? realName}
          </button>
        ) : (
          <b>{named?.shown ?? realName}</b>
        )}
        <CopySystemName name={realName} tooltipSide="bottom" className={styles.metaCopy} />
      </span>,
    );
  if (fields.fc) parts.push(<span key="fc">FC {fields.fc}</span>);
  else if (ping.author) parts.push(<span key="by">by {ping.author}</span>);
  if (fields.doctrine) parts.push(<span key="doctrine">{fields.doctrine}</span>);
  if (fields.comms)
    parts.push(
      <span key="comms">
        <CommsText text={fields.comms} />
      </span>,
    );
  parts.push(
    <time
      key="time"
      dateTime={new Date(ping.createdAt).toISOString()}
      title={new Date(ping.createdAt).toLocaleString()}
    >
      {eveTime(ping.createdAt, now)} EVE
    </time>,
  );
  if (after) parts.push(<span key="after">{after}</span>);
  return (
    <span className={styles.meta}>
      {parts.map((part, i) => (
        <Fragment key={i}>
          {i > 0 && <span aria-hidden> · </span>}
          {part}
        </Fragment>
      ))}
    </span>
  );
}
