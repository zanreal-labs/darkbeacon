import type { ScanRankingRowDto } from '@darkbeacon/shared';
import { asFields } from './diff.js';
import type { StoredEvent } from './entries.js';

/** The changes a scan ranking reads. */
export const SCAN_TYPES = ['signature.added', 'signature.updated'] as const;

/**
 * Who scanned how much, from a map's signature changes: a wormhole counts for whoever identified
 * it (added it as a wormhole, or changed its group to one), a signature for whoever added it.
 * Only people count, by the character they used: reverts (an undo puts back what was there),
 * imports, plugins and the server's own work are left out.
 */
export function scanRanking(rows: readonly StoredEvent[]): ScanRankingRowDto[] {
  const people = new Map<string, ScanRankingRowDto>();
  for (const { event, audit } of rows) {
    if (!audit || audit.revertOf || audit.actor.kind === 'system') continue;
    if (audit.channel.kind === 'system' || audit.channel.kind === 'plugin') continue;
    const { actor } = audit;
    const key = actor.characterId
      ? `c:${actor.characterId}`
      : actor.accountId
        ? `a:${actor.accountId}`
        : null;
    if (!key) continue;
    const added = event.type === 'signature.added';
    const data = asFields(event.data) ?? {};
    const group = audit.diff.group;
    const identified =
      data.group === 'wormhole' &&
      (added || (group !== undefined && group.after === 'wormhole' && group.before !== 'wormhole'));
    if (!added && !identified) continue;
    const row = people.get(key) ?? {
      accountId: actor.accountId,
      characterId: actor.characterId,
      name: actor.characterName ?? actor.accountName ?? 'Unknown pilot',
      wormholes: 0,
      signatures: 0,
    };
    if (identified) row.wormholes += 1;
    if (added) row.signatures += 1;
    people.set(key, row);
  }
  return [...people.values()].sort(
    (a, b) => b.wormholes - a.wormholes || b.signatures - a.signatures || a.name.localeCompare(b.name),
  );
}
