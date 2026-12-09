'use client';

import type { ReactNode } from 'react';
import {
  killHeat,
  standingTone,
  type ActiveGroupDto,
  type ActivityHourDto,
  type KillmailDto,
  type SovereigntyDto,
  type SystemActivityDto,
} from '@darkbeacon/shared';
import {
  ago,
  groupLabel,
  holderStanding,
  images,
  useStandings,
  useStandingsQuery,
  useSystemActivity,
  zkill,
} from '../../lib/intel';
import { hereForReturn } from '../../lib/scope-health';
import { eveLinkHref } from '../../shell/AccountMenu';
import { Avatar, Tooltip } from '../../ui';
import { StandingTag } from '../NodeIntel';
import { STANDING_LABEL } from '../nodeFacts';
import styles from './intel.module.css';

function sum(hours: readonly ActivityHourDto[], pick: (h: ActivityHourDto) => number | null): number | null {
  const known = hours.map(pick).filter((v): v is number => v !== null);
  return known.length === 0 ? null : known.reduce((a, b) => a + b, 0);
}

/** Ships and pods destroyed in an hour: ESI's figure, else zKillboard's killmails (wormholes). */
const shipAndPod = (h: ActivityHourDto) =>
  h.shipKills === null ? h.killmails : Math.max(h.shipKills + (h.podKills ?? 0), h.killmails ?? 0);

/** 24 bars, one per hour, oldest left; an hour ESI said nothing about is a gap. */
export function Sparkline({
  hours,
  pick,
  label,
  width = 96,
  height = 20,
}: {
  hours: readonly ActivityHourDto[];
  pick: (h: ActivityHourDto) => number | null;
  label: string;
  width?: number;
  height?: number;
}) {
  const values = hours.map(pick);
  const max = Math.max(1, ...values.map((v) => v ?? 0));
  const step = width / Math.max(values.length, 1);
  return (
    <svg
      className={styles.spark}
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={label}
    >
      {values.map((v, i) =>
        v === null ? null : (
          <rect
            key={i}
            x={i * step + 0.5}
            y={height - Math.max(1, (v / max) * height)}
            width={Math.max(1, step - 1)}
            height={Math.max(1, (v / max) * height)}
            rx={0.5}
          />
        ),
      )}
    </svg>
  );
}

/**
 * The three hours with the most killmails among those known, from three of them on, in the
 * viewer's own time zone: "20–23". Counted on EVE (UTC) hours, shown on the local clock (with the
 * minutes when the zone is not a whole hour off UTC). Null when there are too few to say.
 */
export function peakHours(
  kills: readonly Pick<KillmailDto, 'time'>[],
  now: Date = new Date(),
): string | null {
  if (kills.length < 3) return null;
  const perHour = Array.from({ length: 24 }, () => 0);
  for (const k of kills) perHour[new Date(k.time).getUTCHours()]! += 1;
  let best = 0;
  let bestCount = -1;
  for (let h = 0; h < 24; h++) {
    const count = perHour[h]! + perHour[(h + 1) % 24]! + perHour[(h + 2) % 24]!;
    if (count > bestCount) [best, bestCount] = [h, count];
  }
  const local = (utcHour: number) => {
    const at = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), utcHour % 24));
    const h = String(at.getHours()).padStart(2, '0');
    return at.getMinutes() === 0 ? h : `${h}:${String(at.getMinutes()).padStart(2, '0')}`;
  };
  return `${local(best)}–${local(best + 3)}`;
}

/** Who kills here most: groups with kills in the window, most first. */
export function topKillers(groups: readonly ActiveGroupDto[], count = 4): ActiveGroupDto[] {
  return groups
    .filter((g) => g.kills > 0)
    .sort((a, b) => b.kills - a.kills || b.losses - a.losses)
    .slice(0, count);
}

/**
 * Who holds the system: the holder's logo, standing, name and ticker (the claiming corporation
 * only in the tooltip); unclaimed null-sec, the region's main holder.
 */
export function SovereigntyLine({
  intel,
  standing,
}: {
  intel: SystemActivityDto['intel'] | undefined;
  /** The viewer's standing towards the holder: its game tag before the name. */
  standing?: number | null;
}) {
  const sov: SovereigntyDto | null | undefined = intel?.sovereignty;
  const region = intel?.regionHolder;
  if (sov) {
    const faction = sov.kind === 'faction';
    const name = sov.holder.name ?? (faction ? 'Faction' : 'Alliance');
    const claimed = sov.corporation
      ? `, claimed by ${sov.corporation.name ?? 'a corporation'}${sov.corporation.ticker ? ` [${sov.corporation.ticker}]` : ''}`
      : '';
    return (
      <p className={styles.holder}>
        <Avatar
          src={faction ? images.corporation(sov.holder.id) : images.alliance(sov.holder.id)}
          name={name}
          size={16}
          shape="rounded"
        />
        {!faction && <StandingMark standing={standing} />}
        <Tooltip content={`${faction ? 'Faction space' : 'Sovereignty'}: ${name}${claimed}`} align="start">
          <a
            href={faction ? zkill.system(intel!.solarSystemId) : zkill.alliance(sov.holder.id)}
            target="_blank"
            rel="noreferrer"
          >
            {name}
            {!faction && sov.holder.ticker ? (
              <span className={styles.ticker}> {sov.holder.ticker}</span>
            ) : null}
          </a>
        </Tooltip>
      </p>
    );
  }
  if (region) {
    const name = region.holder.name ?? 'Alliance';
    return (
      <p className={styles.holder}>
        <Avatar src={images.alliance(region.holder.id)} name={name} size={16} shape="rounded" />
        <Tooltip
          content={`Unclaimed; ${region.region} is held by ${name} (${region.held}/${region.total})`}
          align="start"
        >
          <a href={zkill.alliance(region.holder.id)} target="_blank" rel="noreferrer">
            {name}
            {region.holder.ticker ? <span className={styles.ticker}> {region.holder.ticker}</span> : null}
          </a>
        </Tooltip>
        <span className={styles.muted}>holds the region</span>
      </p>
    );
  }
  return null;
}

/**
 * The game's standing tag for a name or ticker (a square in the game colour with a sign, see
 * StandingTag), named in the app's tooltip; nothing for neutral or unknown, as the game shows no
 * tag for them by default.
 */
export function StandingMark({ standing }: { standing: number | null | undefined }) {
  const tone = standingTone(standing);
  if (tone === 'neutral') return null;
  return (
    <Tooltip content={`Your standing: ${STANDING_LABEL[tone]}`}>
      <span className={styles.mark}>
        <StandingTag standing={tone} hint={false} />
      </span>
    </Tooltip>
  );
}

/**
 * The selected system's kill intel, read once for System info: kills in the last hour and day
 * (ships and pods) and the day as 24 bars; the last kill and the busiest hours; ESI's NPC kills
 * and jumps; who kills here most this week, coloured by the viewer's standings; who holds it.
 */
export function useKillIntel(mapId: string, solarSystemId: number) {
  const activity = useSystemActivity(mapId, solarSystemId);
  const standingsQuery = useStandingsQuery();
  const standings = useStandings();
  const data = activity.data;
  const intel = data?.intel;
  const hours = data?.hours ?? [];
  return {
    intel,
    hours,
    day: data ? sum(hours, shipAndPod) : null,
    heat: intel ? killHeat(intel.kills1h) : ('none' as const),
    last: intel?.lastKillAt ?? null,
    lastShip: data?.kills[0]?.victim.ship?.name ?? null,
    peak: data ? peakHours(data.kills) : null,
    killers: data ? topKillers(data.groups['7d']) : [],
    anyKills: hours.some((h) => (shipAndPod(h) ?? 0) > 0),
    standings,
    /** Held by an alliance and the contacts were never asked for: the standings need a relink. */
    relink: intel?.sovereignty?.kind === 'alliance' && !!standingsQuery.data?.missingScopes,
  };
}

export type KillIntel = ReturnType<typeof useKillIntel>;

/** One fact under System info's More: a quiet label over its value. */
export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={styles.fact}>
      <p className={styles.factLabel}>{label}</p>
      <div className={styles.factValue}>{children}</div>
    </div>
  );
}

/** Always in view: kills in the last hour and the last day, and the day as 24 bars. */
export function ThreatLine({ k }: { k: KillIntel }) {
  return (
    <div className={styles.threat} role="group" aria-label="Kill intel">
      <span className={styles.figures}>
        <span className={styles.figure} data-heat={k.heat}>
          <b>{k.intel?.kills1h ?? '–'}</b> <span className={styles.what}>kills last hour</span>
        </span>
        <span className={styles.figure}>
          <b>{k.day ?? '–'}</b> <span className={styles.what}>last 24h</span>
        </span>
      </span>
      {k.anyKills && (
        <Sparkline
          hours={k.hours}
          pick={shipAndPod}
          label="Kills per hour, last 24 hours"
          width={64}
          height={14}
        />
      )}
    </div>
  );
}

/** Who holds it, and the way to the standings when the contacts were never asked for. */
export function HolderFact({ k }: { k: KillIntel }) {
  if (!k.intel?.sovereignty && !k.intel?.regionHolder) return null;
  return (
    <Fact label="Sovereignty">
      <SovereigntyLine intel={k.intel} standing={holderStanding(k.intel, k.standings)} />
      {k.relink && (
        <p className={styles.relink}>
          <a href={eveLinkHref(hereForReturn())}>Link your characters again</a> for standings
        </p>
      )}
    </Fact>
  );
}

/** "3h ago, Vargur": the newest killmail known here. */
export function LastKillFact({ k }: { k: KillIntel }) {
  if (k.last === null) return null;
  const when = ago(k.last);
  return (
    <Fact label="Last kill">
      {when === 'now' ? 'Just now' : `${when} ago`}
      {k.lastShip ? `, ${k.lastShip}` : ''}
    </Fact>
  );
}

/** The three busiest hours on the viewer's clock. */
export function BusiestFact({ k }: { k: KillIntel }) {
  if (!k.peak) return null;
  return <Fact label="Busiest hours">{k.peak} your time</Fact>;
}

/** ESI's jumps and NPC kills in the last hour (known space). */
export function LastHourFact({ k }: { k: KillIntel }) {
  const jumps = k.intel?.jumps1h;
  const npc = k.intel?.npcKills1h;
  const parts = [
    ...(jumps != null ? [`${jumps} jump${jumps === 1 ? '' : 's'}`] : []),
    ...(npc != null ? [`${npc} NPC kill${npc === 1 ? '' : 's'}`] : []),
  ];
  if (parts.length === 0) return null;
  return <Fact label="Last hour">{parts.join(', ')}</Fact>;
}

/** Who kills here most this week: a row per group, its kills on the right. */
export function TopKillersFact({ k }: { k: KillIntel }) {
  if (k.killers.length === 0) return null;
  return (
    <Fact label="Top killers, last 7 days">
      <ul className={styles.killers} aria-label="Most kills here, last 7 days">
        {k.killers.map((g) => (
          <li key={`${g.kind}:${g.entity.id}`}>
            <span className={styles.killer}>
              <StandingMark standing={k.standings.get(g.entity.id)} />
              <Tooltip
                content={`${g.entity.name ?? groupLabel(g.entity)}${g.losses ? `, ${g.losses} loss${g.losses === 1 ? '' : 'es'} here` : ''}`}
                align="start"
              >
                <a
                  href={g.kind === 'alliance' ? zkill.alliance(g.entity.id) : zkill.corporation(g.entity.id)}
                  target="_blank"
                  rel="noreferrer"
                >
                  {g.entity.ticker ?? g.entity.name ?? groupLabel(g.entity)}
                </a>
              </Tooltip>
            </span>
            <span className={styles.count}>
              <b>{g.kills}</b> kill{g.kills === 1 ? '' : 's'}
            </span>
          </li>
        ))}
      </ul>
    </Fact>
  );
}
