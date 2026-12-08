'use client';

import { Fragment, type ReactNode } from 'react';
import { eveTime, pingFieldRows, type NotificationDto } from '@darkbeacon/shared';
import { useUniverseSystems } from '../../lib/universe';
import { CopySystemName } from '../copy/CopySystemName';
import styles from './alerts.module.css';

type Ping = Pick<NotificationDto, 'fields' | 'level'>;

/** The https links in a ping's Comms as links, the rest as text. */
export function CommsText({ text }: { text: string }): ReactNode {
  return text.split(/(https:\/\/\S+)/).map((part, i) =>
    part.startsWith('https://') ? (
      <a key={i} href={part} target="_blank" rel="noopener noreferrer" className={styles.fieldLink}>
        {part}
      </a>
    ) : (
      <Fragment key={i}>{part}</Fragment>
    ),
  );
}

/**
 * A ping's details as label and value, two columns, only those set: FC, Formup (its EVE name; a
 * click centres the map on it, the name copies), Type, Comms (its links open), Doctrine.
 */
export function PingDetails({
  ping,
  systemName,
  onFormup,
}: {
  ping: Ping;
  /** How the map names a system, when it is on the map; else its EVE name is looked up. */
  systemName?: (solarSystemId: number) => { shown: string; name: string } | null;
  /** Centres the map on the Formup system; without it the system is only named. */
  onFormup?: (solarSystemId: number) => void;
}) {
  const formup = ping.fields?.formup;
  const universe = useUniverseSystems(formup ? [formup] : []);
  const named = (id: number) => systemName?.(id) ?? null;
  const rows = pingFieldRows(
    ping.fields,
    ping.level,
    (id) => named(id)?.name ?? universe.get(id)?.name ?? null,
  );
  if (rows.length === 0) return null;
  return (
    <dl className={styles.fields}>
      {rows.map((row) => (
        <Fragment key={row.key}>
          <dt>{row.label}</dt>
          <dd data-field={row.key} data-level={row.key === 'type' ? (ping.level ?? 'peacetime') : undefined}>
            {row.key === 'formup' ? (
              <span className={styles.fieldSystem}>
                {onFormup ? (
                  <button type="button" onClick={() => onFormup(row.solarSystemId)}>
                    {named(row.solarSystemId)?.shown ?? row.value}
                  </button>
                ) : (
                  <span>{row.value}</span>
                )}
                {/^\d+$/.test(row.value) ? null : <CopySystemName name={row.value} tooltipSide="bottom" />}
              </span>
            ) : row.key === 'comms' ? (
              <CommsText text={row.value} />
            ) : (
              row.value
            )}
          </dd>
        </Fragment>
      ))}
    </dl>
  );
}

/** "Sent by <character> · 13:01 EVE": who sent a ping and when, in EVE time. */
export function SentBy({ ping, now }: { ping: Pick<NotificationDto, 'author' | 'createdAt'>; now: number }) {
  return (
    <span>
      Sent by {ping.author ?? 'someone'} ·{' '}
      <time
        dateTime={new Date(ping.createdAt).toISOString()}
        title={new Date(ping.createdAt).toLocaleString()}
      >
        {eveTime(ping.createdAt, now)} EVE
      </time>
    </span>
  );
}
