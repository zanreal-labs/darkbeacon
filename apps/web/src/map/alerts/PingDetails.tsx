'use client';

import { Fragment, type ReactNode } from 'react';
import { pingPlace, type NotificationDto } from '@darkbeacon/shared';
import { useUniverseSystems } from '../../lib/universe';
import { Button } from '../../ui';
import { CopySystemName } from '../copy/CopySystemName';
import { usePlaceMap } from './pingPlaces';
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
 * What is set on a ping, under its title and message, one piece to a line and no separators: the
 * place it is about (the Formup, else its system, written by `pingPlace`; a click centres the map
 * on it, with `copy` a Copy system name button right after it), its FC, Doctrine, Comms (its
 * links open), who sent it (always, apart from the FC), and last when, in EVE time, with the
 * map's name when it is not the one open. A long piece is cut short, never wrapped.
 */
export function PingMeta({
  ping,
  now,
  mapId,
  onSystem,
  copy = false,
  mapName,
}: {
  ping: Ping;
  now: number;
  /** The ping's map: while it is open, the place is written with the way from home. */
  mapId?: string;
  /** Centres the map on the system; without it the system is only named. */
  onSystem?: (solarSystemId: number) => void;
  /** Copy system name right after the system (the map's strategic card). */
  copy?: boolean;
  /** The map's name, when the ping is not on the map open now. */
  mapName?: string | null;
}) {
  const system = ping.fields?.formup ?? ping.solarSystemId ?? null;
  const universe = useUniverseSystems(system ? [system] : []);
  const placeMap = usePlaceMap(mapId);
  const realName = system ? (placeMap?.nameOf(system) ?? universe.get(system)?.name ?? null) : null;
  const fields = ping.fields ?? {};
  const lines: Array<{ key: string; node: ReactNode; long?: string }> = [];
  if (system && realName) {
    const place = pingPlace(system, placeMap, realName);
    lines.push({
      key: 'system',
      long: place,
      node: (
        <>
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
          {copy && <CopySystemName name={realName} tooltipSide="bottom" className={styles.metaCopy} />}
        </>
      ),
    });
  }
  if (fields.fc) lines.push({ key: 'fc', node: `FC ${fields.fc}` });
  if (fields.doctrine) lines.push({ key: 'doctrine', node: fields.doctrine, long: fields.doctrine });
  if (fields.comms) lines.push({ key: 'comms', node: <CommsText text={fields.comms} />, long: fields.comms });
  // Who sent it (the server's word, the sender's character), whoever leads the fleet.
  if (ping.author) lines.push({ key: 'by', node: `Sent by ${ping.author}` });
  lines.push({
    key: 'time',
    node: (
      <>
        <time
          dateTime={new Date(ping.createdAt).toISOString()}
          title={new Date(ping.createdAt).toLocaleString()}
        >
          {pingTime(ping.createdAt, now)} EVE
        </time>
        {mapName && ` on ${mapName}`}
      </>
    ),
  });
  return (
    <span className={styles.metaLines}>
      {lines.map((line) => (
        <span key={line.key} className={styles.metaPart} title={line.long}>
          {line.node}
        </span>
      ))}
    </span>
  );
}
