'use client';

import { Fragment, type ReactNode } from 'react';
import type { NotificationDto } from '@darkbeacon/shared';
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
 * A ping's one line under its title and message, only what is set: its system (the Formup, else
 * the system it is about; a click centres the map on it, with `copy` a Copy system name button
 * right after it), its FC (or who sent it when it has none), Doctrine, Comms (its links open),
 * and when, in EVE time. Each part stays whole; the line breaks only between them. `after` ends
 * it (the map's name in the bell, off that map).
 */
export function PingMeta({
  ping,
  now,
  systemName,
  onSystem,
  copy = false,
  after,
}: {
  ping: Ping;
  now: number;
  /** How the map names a system on it, and its EVE name; else its EVE name is looked up. */
  systemName?: (solarSystemId: number) => { shown: string; name: string } | null;
  /** Centres the map on the system; without it the system is only named. */
  onSystem?: (solarSystemId: number) => void;
  /** Copy system name right after the system (the map's strategic card). */
  copy?: boolean;
  after?: ReactNode;
}) {
  const system = ping.fields?.formup ?? ping.solarSystemId ?? null;
  const universe = useUniverseSystems(system ? [system] : []);
  const named = system ? systemName?.(system) : null;
  const realName = system ? (named?.name ?? universe.get(system)?.name ?? null) : null;
  const fields = ping.fields ?? {};
  const parts: Array<{ key: string; node: ReactNode; long?: string }> = [];
  if (system && realName)
    parts.push({
      key: 'system',
      node: (
        <>
          {onSystem ? (
            <button
              type="button"
              className={styles.metaSystem}
              title={`Centre the map on ${realName}`}
              onClick={() => onSystem(system)}
            >
              {named?.shown ?? realName}
            </button>
          ) : (
            <b className={styles.metaSystem}>{named?.shown ?? realName}</b>
          )}
          {copy && <CopySystemName name={realName} tooltipSide="bottom" className={styles.metaCopy} />}
        </>
      ),
    });
  if (fields.fc) parts.push({ key: 'fc', node: `FC ${fields.fc}` });
  else if (ping.author) parts.push({ key: 'by', node: `by ${ping.author}` });
  if (fields.doctrine) parts.push({ key: 'doctrine', node: fields.doctrine, long: fields.doctrine });
  if (fields.comms) parts.push({ key: 'comms', node: <CommsText text={fields.comms} />, long: fields.comms });
  parts.push({
    key: 'time',
    node: (
      <time
        dateTime={new Date(ping.createdAt).toISOString()}
        title={new Date(ping.createdAt).toLocaleString()}
      >
        {pingTime(ping.createdAt, now)} EVE
      </time>
    ),
  });
  if (after) parts.push({ key: 'after', node: after });
  return (
    <span className={styles.meta}>
      {parts.map((part, i) => (
        <Fragment key={part.key}>
          {i > 0 && <span aria-hidden> · </span>}
          <span className={styles.metaPart} title={part.long}>
            {part.node}
          </span>
        </Fragment>
      ))}
    </span>
  );
}
