import type { NewEvent } from '@darkbeacon/core';
import type { Connection } from './map.js';

/**
 * One account told that a connection it set to notify when EOL turned end of life or critical
 * mass: in its own bell, and as a Discord direct message with Discord linked. Never a channel.
 */
export interface EolNotice {
  mapId: string;
  accountId: string;
  connectionId: string;
  what: 'eol' | 'critical';
  source: number;
  target: number;
}

/**
 * The notices a batch of events stands for: each change of a connection into end of life, and
 * into critical mass, once for each account that asked for it. Only a change counts, so the same
 * state written again tells nobody twice.
 */
export function eolNotices(events: readonly NewEvent[]): EolNotice[] {
  const notices: EolNotice[] = [];
  for (const event of events) {
    if (event.type !== 'connection.updated' || !event.before) continue;
    const next = event.data as Connection;
    const before = event.before as Partial<Connection>;
    const accounts = [...new Set(next.notifyEolBy ?? [])];
    if (accounts.length === 0) continue;
    const changes: Array<EolNotice['what']> = [];
    if (next.timeStatus === 'eol' && before.timeStatus !== 'eol') changes.push('eol');
    if (next.massStatus === 'critical' && before.massStatus !== 'critical') changes.push('critical');
    for (const what of changes)
      for (const accountId of accounts)
        notices.push({
          mapId: next.mapId,
          accountId,
          connectionId: next.id,
          what,
          source: next.source,
          target: next.target,
        });
  }
  return notices;
}

/** What the notice says, with the systems' names. */
export function eolNoticeText(
  notice: EolNotice,
  name: (solarSystemId: number) => string,
): { title: string; body: string } {
  const pair = `${name(notice.source)} ↔ ${name(notice.target)}`;
  return notice.what === 'eol'
    ? { title: `End of life: ${pair}`, body: 'Less than 4 hours left.' }
    : { title: `Critical mass: ${pair}`, body: 'Less than 10% of its mass left.' };
}
