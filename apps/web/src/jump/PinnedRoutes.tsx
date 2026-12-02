'use client';

import { useQueries } from '@tanstack/react-query';
import { Pin, X } from 'lucide-react';
import type { RoutePreferencesDto } from '@darkbeacon/shared';
import { routeQuery } from '../map/routes/api';
import { hoursLeft, routeSummary, shipSizeLabel, type RouteSummary } from './holes';
import type { StarModel } from './model';
import styles from './jump.module.css';

/** A pinned way is asked again this often (EVE-Scout's list changes every few minutes). */
const AGAIN_MS = 2 * 60_000;

/** "Thera hole in Hek (sig ABC-123, Battleship, 14 h left)": the first public hole of the way. */
function holeText(hole: NonNullable<RouteSummary['hole']>): string {
  const hub = hole.hub === 'thera' ? 'Thera' : 'Turnur';
  const inHub = hole.from === hub;
  const sig = inHub ? hole.hole.hubSignature : hole.hole.signature;
  const facts = [
    sig ? `sig ${sig}` : null,
    shipSizeLabel(hole.hole.maxShipSize),
    hoursLeft(hole.hole),
  ].filter(Boolean);
  const where = inHub ? `the hole to ${hole.to} in ${hub}` : `the ${hub} hole in ${hole.from}`;
  return `${where}${facts.length > 0 ? ` (${facts.join(', ')})` : ''}`;
}

/**
 * The systems I pinned a way to, as chips under the map's search: how many jumps from the start
 * (else where a character of mine is), over gates, the map's chain and Thera and Turnur holes as
 * my route options allow, asked again every two minutes as holes open and close. A click plans
 * the trip; × unpins.
 */
export function PinnedRoutes({
  model,
  mapId,
  from,
  fromName,
  targets,
  preferences,
  ready,
  onOpen,
  onUnpin,
}: {
  model: StarModel;
  /** The map whose chain (and route options) the way takes; null: none open, no way is asked. */
  mapId: string | null;
  /** Star map index the ways start from; null when there is no start and no character to start at. */
  from: number | null;
  /** Says where `from` is ("Amamake (Mercury)"). */
  fromName: string | null;
  /** EVE ids of the pinned systems, most recently pinned first. */
  targets: readonly number[];
  preferences: RoutePreferencesDto;
  /** My route options are read. */
  ready: boolean;
  onOpen(target: number): void;
  onUnpin(eveId: number): void;
}) {
  const pins = targets.flatMap((id) => {
    const at = model.indexById.get(id);
    return at === undefined ? [] : [{ id, at }];
  });
  const fromId = from === null ? null : model.ids[from]!;
  const answers = useQueries({
    queries: pins.map((p) => ({
      ...routeQuery(mapId ?? '', fromId ?? 0, p.id, preferences),
      enabled: mapId !== null && fromId !== null && ready && fromId !== p.id,
      refetchInterval: AGAIN_MS,
      retry: false,
    })),
  });
  if (pins.length === 0) return null;
  return (
    <ul className={styles.pinnedRoutes} aria-label="Pinned routes">
      {pins.map((p, k) => {
        const answer = answers[k]!;
        const name = model.names[p.at]!;
        const summary = answer.data ? routeSummary(answer.data) : null;
        let value: string;
        let title: string;
        if (mapId === null) {
          value = '–';
          title = `Ways to ${name} take a map's chain: open or join a map.`;
        } else if (fromId === null) {
          value = '–';
          title = `Pick a start (or log a character in) for the way to ${name}.`;
        } else if (fromId === p.id) {
          value = 'here';
          title = `${fromName ?? 'The start'} is ${name}.`;
        } else if (answer.isPending) {
          value = '…';
          title = `Looking for the way from ${fromName} to ${name}…`;
        } else if (answer.isError) {
          value = '!';
          title = `The way to ${name} could not be read. It is asked again in two minutes.`;
        } else if (!summary) {
          value = 'no way';
          title = `No way from ${fromName} to ${name} with your route options.`;
        } else {
          value = `${summary.jumps} j`;
          title =
            `From ${fromName}: ${summary.jumps} jumps to ${name}` +
            (summary.hole ? `, through ${holeText(summary.hole)}` : ', over stargates') +
            (summary.holes > 1 ? `; ${summary.holes} holes on the way` : '') +
            '. Click to plan it.';
        }
        const hub = summary?.hole?.hub ?? null;
        return (
          <li key={p.id} className={styles.pinnedRoute} title={title}>
            <button
              type="button"
              className={styles.pinnedRouteOpen}
              disabled={fromId === null || mapId === null}
              onClick={() => onOpen(p.at)}
              aria-label={`Plan the way to ${name}: ${title}`}
            >
              <Pin aria-hidden />
              <span>{name}</span>
              <b>{value}</b>
              {hub && <em data-hub={hub}>{hub === 'thera' ? 'Thera' : 'Turnur'}</em>}
            </button>
            <button
              type="button"
              className={styles.pinnedRouteUnpin}
              aria-label={`Unpin ${name}`}
              title={`Unpin ${name}`}
              onClick={() => onUnpin(p.id)}
            >
              <X aria-hidden />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
