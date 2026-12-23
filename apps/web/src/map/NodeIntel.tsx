'use client';

import {
  cloneElement,
  createContext,
  useContext,
  useEffect,
  useId,
  type CSSProperties,
  type FocusEvent,
  type HTMLAttributes,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
} from 'react';
import { Skull, Sparkle } from 'lucide-react';
import {
  killHeat,
  THREAT_LABELS,
  type StandingTone,
  type SystemIntelDto,
  type ChatReportDto,
  type ThreatDto,
  type WormholeEffect,
} from '@darkbeacon/shared';
import { cssVar, type TokenName } from '@darkbeacon/theme-sdk';
import { ago, formatIsk, groupLabel, groupOf, useMapKills } from '../lib/intel';
import { ThreatFacts } from '../lib/threats';
import { cx, Popover, PopoverContent, PopoverTrigger, Tooltip } from '../ui';
import { HOVER_DELAY_MS, mapPopups, usePopupOpen } from './mapPopups';
import { STANDING_COLOR, STANDING_LABEL } from './nodeFacts';
import styles from './NodeIntel.module.css';

/** Focus that came from the keyboard (a click focuses a button too, and shows nothing). */
function keyboardFocus(el: Element): boolean {
  try {
    return el.matches(':focus-visible');
  } catch {
    return true;
  }
}

type Trigger = ReactElement<HTMLAttributes<HTMLElement> & { 'data-popup'?: string }>;

const InPopup = createContext(false);

/**
 * Content of a map popup that is open (the stations peek). Its own hints belong to it: they show in
 * the app's tooltip on hover without closing it, instead of taking its place in `mapPopups`.
 */
export function InsideMapPopup({ children }: { children: ReactNode }) {
  return <InPopup.Provider value>{children}</InPopup.Provider>;
}

/**
 * A popup on the map node or a part of it, in the app's tooltip; only one shows on the map at a
 * time (`mapPopups`). A part's popup opens after the usual hover delay while a mouse rests on it,
 * or at once on keyboard focus; touch has no hover. `whole` is the node itself: its popup shows at
 * once while the mouse is on the node but not on a part with a popup of its own (`data-popup`).
 */
export function NodePopup({
  content,
  children,
  side,
  align,
  whole = false,
}: {
  content: ReactNode;
  /** One element that takes the pointer (a chip, a mark, the node). */
  children: Trigger;
  side?: 'top' | 'bottom';
  align?: 'start' | 'center' | 'end';
  whole?: boolean;
}) {
  const key = useId();
  const open = usePopupOpen(key);
  const nested = useContext(InPopup);
  useEffect(() => () => mapPopups.close(key), [key]);
  if (nested) {
    return (
      <Tooltip side={side} align={align} content={content}>
        {children}
      </Tooltip>
    );
  }
  const own = children.props;
  const mouse = (e: PointerEvent<HTMLElement>) => e.pointerType === 'mouse' && e.buttons === 0;
  const trigger = cloneElement(children, {
    'data-popup': '',
    ...(whole
      ? {
          onPointerMove: (e: PointerEvent<HTMLElement>) => {
            own.onPointerMove?.(e);
            if (!mouse(e)) return;
            const part = (e.target as Element).closest('[data-popup]');
            if (part && part !== e.currentTarget) mapPopups.close(key);
            else if (!open) mapPopups.open(key);
          },
        }
      : {
          onPointerEnter: (e: PointerEvent<HTMLElement>) => {
            own.onPointerEnter?.(e);
            if (mouse(e)) mapPopups.openLater(key, HOVER_DELAY_MS);
          },
        }),
    onPointerLeave: (e: PointerEvent<HTMLElement>) => {
      own.onPointerLeave?.(e);
      mapPopups.close(key);
    },
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      own.onPointerDown?.(e);
      mapPopups.clear();
    },
    onFocus: (e: FocusEvent<HTMLElement>) => {
      own.onFocus?.(e);
      if (e.target === e.currentTarget && keyboardFocus(e.currentTarget)) mapPopups.open(key);
    },
    onBlur: (e: FocusEvent<HTMLElement>) => {
      own.onBlur?.(e);
      if (e.target === e.currentTarget) mapPopups.close(key);
    },
  });
  return (
    <Tooltip side={side} align={align} open={open} content={content}>
      {trigger}
    </Tooltip>
  );
}

/** A hint in words on the node or a part of it, one fact a line (the map shows no native titles). */
export function NodeHint({
  text,
  children,
  side,
  whole,
}: {
  text: string;
  children: Trigger;
  side?: 'top' | 'bottom';
  whole?: boolean;
}) {
  return (
    <NodePopup side={side} whole={whole} content={<span className={styles.hint}>{text}</span>}>
      {children}
    </NodePopup>
  );
}

/** "3 kills in the last hour", with ships and pods when the source split them ("2 ships, 1 pod"). */
export function killsText(kills: number, pods?: number | null): string {
  const total = `${kills} kill${kills === 1 ? '' : 's'} in the last hour`;
  if (pods === null || pods === undefined || pods > kills) return total;
  const ships = kills - pods;
  return `${total}: ${ships} ship${ships === 1 ? '' : 's'}, ${pods} pod${pods === 1 ? '' : 's'}`;
}

/**
 * What of a system's threats its node shows: a gate camp or an eviction. A battle is in its kills
 * already.
 */
export function nodeThreats(threats: readonly ThreatDto[] | undefined): ThreatDto[] {
  return (threats ?? []).filter((t) => t.kind !== 'battle');
}

/**
 * A camped system says so and looks like one marked as a warning, whatever its own status: kills on
 * a gate show the camp, or pilots reported somebody there in an intel channel.
 */
export function isCamped(threats: readonly ThreatDto[], reports: readonly ChatReportDto[]): boolean {
  return reports.length > 0 || threats.some((t) => t.kind === 'gate-camp');
}

/** A camp or an eviction in the system, as tags before its kills. A click tells more. */
export function NodeThreats({
  threats,
  reports,
  className,
}: {
  threats: readonly ThreatDto[];
  reports: readonly ChatReportDto[];
  className?: string;
}) {
  const camps = threats.filter((t) => t.kind === 'gate-camp');
  const evictions = threats.filter((t) => t.kind === 'eviction');
  return (
    <>
      {isCamped(threats, reports) && (
        <NodeTag
          label="CAMPED"
          content={
            <>
              <ThreatFacts threats={camps} />
              <Reports reports={reports} />
            </>
          }
          className={className}
        />
      )}
      {evictions.length > 0 && (
        <NodeTag
          label={THREAT_LABELS.eviction}
          content={<ThreatFacts threats={evictions} />}
          className={className}
        />
      )}
    </>
  );
}

/** The newest reports of a system, in the pilots' own words. */
function Reports({ reports }: { reports: readonly ChatReportDto[] }) {
  if (reports.length === 0) return null;
  return (
    <ul className={styles.reports} aria-label="Reports">
      {reports.slice(0, 5).map((r) => (
        <li key={r.id}>
          <strong>{r.text}</strong>
          <span>
            {r.author}, {ago(r.time) === 'now' ? 'just now' : `${ago(r.time)} ago`}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** An alert under the node: its details open on a click or a tap, and close when the map moves. */
function NodeTag({ label, content, className }: { label: string; content: ReactNode; className?: string }) {
  const key = useId();
  const open = usePopupOpen(key);
  useEffect(() => () => mapPopups.close(key), [key]);
  return (
    <Popover open={open} onOpenChange={(next) => (next ? mapPopups.open(key) : mapPopups.close(key))}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cx(className, styles.threat, 'nodrag nopan')}
          data-popup=""
          // The node closes what is open on a press; this press is the tag's own.
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          {label}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" aria-label={label} className={styles.details}>
        {content}
      </PopoverContent>
    </Popover>
  );
}

/**
 * The kills of the last hour as a tag under the node, in the row of the hub chip: a skull and the
 * count in the theme's kill orange, there only while the count is above zero. Hovering lists the
 * killmails behind it (public views show the count alone). `className` frames it like the node's
 * other chips.
 */
export function NodeKills({
  mapId,
  solarSystemId,
  kills,
  pods,
  list = true,
  className,
}: {
  mapId: string;
  solarSystemId: number;
  kills: number;
  /** Pods among them, when the source split them. */
  pods?: number | null | undefined;
  /** List the killmails on hover (needs map access; public views show the count alone). */
  list?: boolean;
  className?: string;
}) {
  if (kills <= 0) return null;
  const text = killsText(kills, pods);
  return (
    <NodePopup
      side="bottom"
      align="start"
      content={
        list ? <NodeKillList mapId={mapId} solarSystemId={solarSystemId} count={kills} title={text} /> : text
      }
    >
      <button
        type="button"
        className={cx(className, styles.kills, 'nodrag nopan')}
        data-heat={killHeat(kills)}
        aria-label={text}
        onClick={(e) => e.stopPropagation()}
      >
        <Skull aria-hidden />
        {kills}
      </button>
    </NodePopup>
  );
}

function NodeKillList({
  mapId,
  solarSystemId,
  count,
  title,
}: {
  mapId: string;
  solarSystemId: number;
  count: number;
  title: string;
}) {
  const kills = useMapKills(mapId, { hours: 1, systems: [solarSystemId], limit: Math.min(count, 10) });
  const list = kills.data?.kills ?? [];
  return (
    <div className={styles.killList}>
      <p className={styles.killListTitle}>{title}</p>
      {kills.isLoading && <p className={styles.killListMuted}>Loading killmails</p>}
      {!kills.isLoading && list.length === 0 && (
        <p className={styles.killListMuted}>ESI's hourly count; zKillboard has no killmails for it yet.</p>
      )}
      {!kills.isLoading && list.length > 0 && list.length < Math.min(count, 10) && (
        <p className={styles.killListMuted}>
          ESI counts {count} in its last hour; zKillboard has {list.length} of them.
        </p>
      )}
      <ul>
        {list.map((k) => (
          <li key={k.id}>
            <span className={styles.killTime}>{ago(k.time)}</span>
            <span className={styles.killShip}>{k.victim.ship?.name ?? 'Ship'}</span>
            <span className={styles.killGroup}>{groupLabel(groupOf(k.victim), '')}</span>
            <span className={styles.killValue}>{formatIsk(k.value)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * A standing as the game tags it: a small square in the game colour with a white plus (+5, +10),
 * minus (-5, -10) or equals sign (neutral), next to a name. The name keeps its own colour, since
 * the game's dark blue and red are not readable as text on a dark panel.
 */
export function StandingTag({ standing, className }: { standing: StandingTone; className?: string }) {
  const sign = standing === 'excellent' || standing === 'good' ? '+' : standing === 'neutral' ? '=' : '−';
  return (
    <span
      className={className ? `${styles.standingTag} ${className}` : styles.standingTag}
      data-standing={standing}
      style={{ background: cssVar(STANDING_COLOR[standing]) }}
      role="img"
      aria-label={`Standing ${STANDING_LABEL[standing]}`}
    >
      {sign}
    </span>
  );
}

/**
 * Who holds the system, as a chip below the node's right edge: the alliance ticker `[TICKER]`, the
 * chip filled with the game colour of the viewer's standing towards it in white text (neutral:
 * plain), or a faction's short name. `className` places and frames it like the node's other chips.
 */
export function NodeSovereignty({
  intel,
  standing,
  className,
}: {
  intel: SystemIntelDto | undefined;
  standing?: StandingTone;
  className?: string;
}) {
  const sov = intel?.sovereignty;
  if (!sov) return null;
  const faction = sov.kind === 'faction';
  const label = faction
    ? (sov.holder.ticker ?? sov.holder.name)
    : sov.holder.ticker
      ? `[${sov.holder.ticker}]`
      : null;
  if (!label) return null;
  const title = faction
    ? `Faction space: ${sov.holder.name ?? label}`
    : `Sovereignty: ${sov.holder.name ?? 'an alliance'}${sov.holder.ticker ? ` [${sov.holder.ticker}]` : ''}`;
  const coloured = standing && standing !== 'neutral';
  const style = coloured ? ({ '--sov-color': cssVar(STANDING_COLOR[standing]) } as CSSProperties) : undefined;
  return (
    <NodeHint text={coloured ? `${title}\nYour standing: ${STANDING_LABEL[standing]}` : title}>
      <span
        className={className ? `${styles.sov} ${className}` : styles.sov}
        data-kind={sov.kind}
        data-standing={standing}
        style={style}
      >
        {label}
      </span>
    </NodeHint>
  );
}

const EFFECT_TOKEN: Record<WormholeEffect, TokenName> = {
  blackHole: 'effect-black-hole',
  cataclysmicVariable: 'effect-cataclysmic-variable',
  magnetar: 'effect-magnetar',
  pulsar: 'effect-pulsar',
  redGiant: 'effect-red-giant',
  wolfRayet: 'effect-wolf-rayet',
};

/** A small square in the effect's colour next to the name (the name is in the node's tooltip). */
export function EffectDot({ effect }: { effect: WormholeEffect | null | undefined }) {
  if (!effect) return null;
  return (
    <span
      className={styles.effect}
      data-effect={effect}
      style={{ background: cssVar(EFFECT_TOKEN[effect]) }}
      aria-hidden
    />
  );
}

/** A shattered system (the SDE's shattered overlay): a small muted star after the name. */
export function ShatteredMark({ shattered }: { shattered: boolean | undefined }) {
  if (!shattered) return null;
  return (
    <NodeHint text="Shattered system">
      <span className={styles.shattered} data-shattered>
        <Sparkle aria-label="Shattered" />
      </span>
    </NodeHint>
  );
}
