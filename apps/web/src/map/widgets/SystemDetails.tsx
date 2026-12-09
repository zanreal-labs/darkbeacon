'use client';

import { useContext, useEffect, useId, useState, type ReactNode } from 'react';
import { ChevronDown, Lock, Map as MapIcon, Megaphone, Orbit, Pencil, Skull, Telescope } from 'lucide-react';
import {
  WORMHOLE_DESTINATION_LABEL,
  WORMHOLE_EFFECTS,
  wormholeDestination,
  type MapSystemDto,
  type SystemStatus,
  type UniverseSystemDto,
  type WormholeEffect,
} from '@darkbeacon/shared';
import { cssVar } from '@darkbeacon/theme-sdk';
import { AccessPrompt } from '../../components/AccessPrompt';
import { Markdown } from '../../components/Markdown';
import { chainPresenceText, type ChainPresence } from '../../lib/chain-presence';
import { citadelSummary, structureLabel, useKnownStructures } from '../../lib/known-structures';
import { IconButton, Tooltip } from '../../ui';
import { NodeHint } from '../NodeIntel';
import { classPill, shownSecurity } from '../nodeFacts';
import { destinationToken } from '../WormholeFacts';
import {
  BusiestFact,
  Fact,
  HolderFact,
  LastHourFact,
  LastKillFact,
  ThreatLine,
  TopKillersFact,
  useKillIntel,
} from './ActivitySection';
import { EffectTable } from './EffectTable';
import { WidgetHostContext, WidgetWindow } from './WidgetWindow';
import { lockedText } from '../sharing/chain';
import styles from './widgets.module.css';
import { CopySystemName } from '../copy/CopySystemName';

/** Wormhole space as Anoikis lists it: classes 1-6, Thera, the shattered C13s and drifter holes. */
export function isWormholeSpace(info: Pick<UniverseSystemDto, 'whClass'> | undefined): boolean {
  const c = info?.whClass ?? null;
  return c !== null && ((c >= 1 && c <= 6) || (c >= 12 && c <= 18));
}

/** "Class 3 wormhole", "High-sec 0.95": what kind of space, in words. */
export function spaceText(info: UniverseSystemDto): string {
  const c = info.whClass;
  if (c !== null && c >= 1 && c <= 6) return `Class ${c} wormhole`;
  if (c === 12) return 'Thera';
  if (c === 13) return 'Shattered wormhole';
  if (c !== null && c >= 14 && c <= 18) return 'Drifter wormhole';
  if (c === 25) return 'Pochven';
  const shown = shownSecurity(info.security);
  const band = shown >= 0.5 ? 'High-sec' : shown > 0 ? 'Low-sec' : 'Null-sec';
  return `${band} ${info.security.toFixed(2)}`;
}

/**
 * The node's designation pill: class or security, in its EVE colour. The space in words is what
 * screen readers hear and its hint in the app's tooltip: one of the map's popups by default, a
 * plain tooltip below it with `tooltip` (System info).
 */
export function DesignationPill({
  info,
  tooltip = false,
}: {
  info: UniverseSystemDto | undefined;
  tooltip?: boolean;
}) {
  const pill = classPill(info);
  const style =
    pill.kind === 'security'
      ? { background: pill.background, color: pill.color }
      : pill.kind === 'class'
        ? { background: cssVar(pill.token) }
        : undefined;
  const words = info ? spaceText(info) : undefined;
  const element = (
    <span className={styles.pill} data-kind={pill.kind} style={style}>
      <span aria-hidden={words ? true : undefined}>{pill.label}</span>
      {words && <span className="sr-only">{words}</span>}
    </span>
  );
  if (!words) return element;
  return tooltip ? (
    <Tooltip content={words} side="bottom" align="start">
      {element}
    </Tooltip>
  ) : (
    <NodeHint text={words}>{element}</NodeHint>
  );
}

/** Statics as the node writes them: the hole type, then where it leads in that place's colour. */
export function StaticsLine({ statics }: { statics: readonly string[] }) {
  if (statics.length === 0) return null;
  return (
    <ul className={styles.statics} aria-label="Statics">
      {statics.map((type) => {
        const to = wormholeDestination(type);
        const where = to ? WORMHOLE_DESTINATION_LABEL[to] : null;
        return (
          <Tooltip key={type} content={where ? `Static ${type} to ${where}` : `Static ${type}`}>
            <li>
              <span className={styles.staticCode}>{type}</span>
              {where && <span style={{ color: cssVar(destinationToken(to)) }}>{where}</span>}
            </li>
          </Tooltip>
        );
      })}
    </ul>
  );
}

function Effect({ effect, whClass }: { effect: WormholeEffect; whClass: number | null }) {
  const { name, summary } = WORMHOLE_EFFECTS[effect];
  return (
    <Tooltip content={<EffectTable effect={effect} whClass={whClass} />} side="bottom" align="start">
      <span className={styles.effect} tabIndex={0} aria-label={`${name}: ${summary}`}>
        <Orbit aria-hidden />
        {name}
      </span>
    </Tooltip>
  );
}

export const statusColor = (s: SystemStatus) =>
  s === 'unknown' ? 'var(--dbk-color-border-strong)' : cssVar(`status-${s}`);

/** Opens a page of another site in a new tab, from a button. */
const openOut = (href: string) => () => void window.open(href, '_blank', 'noopener,noreferrer');

/** zKillboard, Dotlan and (in wormhole space) Anoikis: buttons in System info's band. */
export function SystemLinks({ info }: { info: UniverseSystemDto }) {
  const dotlan = `https://evemaps.dotlan.net/system/${encodeURIComponent(info.name.replace(/ /g, '_'))}`;
  return (
    <span className={styles.links}>
      <IconButton
        size="sm"
        label="zKillboard"
        icon={<Skull />}
        onClick={openOut(`https://zkillboard.com/system/${info.id}/`)}
      />
      <IconButton size="sm" label="Dotlan" icon={<MapIcon />} onClick={openOut(dotlan)} />
      {isWormholeSpace(info) && (
        <IconButton
          size="sm"
          label="Anoikis"
          icon={<Telescope />}
          onClick={openOut(`https://anoik.is/systems/${encodeURIComponent(info.name)}`)}
        />
      )}
    </span>
  );
}

/**
 * When the map last had a way to the system from home, as one of System info's facts: "Last in
 * our chain" over "3 d ago" (the moment itself in the tooltip) or "Never". A system in the chain
 * now says when it was there before this time ("Never before" when this is its first).
 */
export function ChainPresenceLine({ presence }: { presence: ChainPresence }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const { text, title } = chainPresenceText(presence, now);
  const when = text.startsWith('Last in our chain ')
    ? text.slice('Last in our chain '.length)
    : text.endsWith(' before')
      ? 'Never before'
      : 'Never';
  const value = (
    <span className={styles.chainPresence} data-testid="chain-presence" tabIndex={title ? 0 : undefined}>
      {when}
    </span>
  );
  return (
    <Fact label="Last in our chain">
      {title ? (
        <Tooltip content={title} align="start">
          {value}
        </Tooltip>
      ) : (
        value
      )}
    </Fact>
  );
}

/**
 * The citadels of a known-space system as EVE lists them (public ones and those my characters may
 * use), biggest first: "Keepstar, 2 Fortizar, Astrahus", names and owners in the tooltip. Without
 * a character that grants the Citadels access EVE tells nothing, and the line grants it ("Grant
 * access" to the main's Access page with it ticked); a system with none says nothing. `fact`: as
 * one of System info's facts, labelled Citadels.
 */
export function CitadelsLine({
  solarSystemId,
  name,
  fact = false,
}: {
  solarSystemId: number;
  name: string;
  fact?: boolean;
}) {
  const known = useKnownStructures([solarSystemId]);
  const kinds = citadelSummary(known.bySystem.get(solarSystemId) ?? []);
  const wrap = (line: ReactNode) => (fact ? <Fact label="Citadels">{line}</Fact> : line);
  if (kinds.length === 0) {
    if (known.access !== 'scope') return null;
    return wrap(
      <AccessPrompt extra="structures" className={styles.citadels}>
        <span data-testid="citadels">Citadels here need Citadels access.</span>
      </AccessPrompt>,
    );
  }
  return wrap(
    <p className={styles.citadels} data-testid="citadels">
      {kinds.map((k, i) => (
        <span key={k.kind}>
          {i > 0 && ', '}
          <Tooltip
            content={
              <span className={styles.citadelNames}>
                {k.structures.map((s) => (
                  <span key={s.id}>
                    {structureLabel(s, name)}
                    {s.owner ? ` [${s.owner.ticker ?? s.owner.name ?? s.owner.id}]` : ''}
                  </span>
                ))}
              </span>
            }
            align="start"
          >
            <span className={styles.citadelKind} tabIndex={0}>
              {k.count > 1 ? `${k.count} ` : ''}
              <strong data-kind={k.kind}>{k.kind}</strong>
            </span>
          </Tooltip>
        </span>
      ))}
    </p>,
  );
}

/**
 * The System info widget: what a pilot reads at a glance, nothing to edit. The title bar is the
 * system: its pill, the whole name (never cut), and under it the real name of a custom one or
 * where it is, and its lock. Always in view: the effect and the statics, and the kills of the
 * last hour and day with the day as bars. One More holds the rest: who holds it, its citadels,
 * the last kill, the busiest hours, the last hour's jumps and NPC kills, when it was last in the
 * chain from home (not on a home system, the chain's start), who kills here most and the notes.
 * The band at the bottom holds its buttons: copy and the links out, then edit and Ping, last.
 * Editing is the Edit system dialog (the pencil, the context menu, a double-click on the system).
 */
export function SystemInfoWidget({
  mapId,
  system,
  info,
  canEdit,
  onEdit,
  onPing,
  note,
  chain,
}: {
  mapId: string;
  system: MapSystemDto;
  info: UniverseSystemDto | undefined;
  canEdit: boolean;
  onEdit?(): void;
  /** "Ping": the ping dialog with this system chosen. */
  onPing?(): void;
  /** One quiet line (where a merged system comes from), under More. */
  note?: ReactNode;
  /** Where the system stands in the chain from home; absent: not shown. */
  chain?: ChainPresence;
}) {
  const realName = info?.name ?? 'Unknown system';
  const custom = system.customName;
  const known = info && !isWormholeSpace(info);
  const band = info || onPing || (canEdit && onEdit);
  const k = useKillIntel(mapId, system.solarSystemId);
  // More stays open or closed from one system to the next.
  const [more, setMore] = useState(false);
  const moreId = useId();
  const locked = system.locked ? lockedText(system) : null;
  const host = useContext(WidgetHostContext);
  return (
    <WidgetWindow
      id="info"
      title="System info"
      heading={
        <span className={styles.heading} data-identity>
          <DesignationPill info={info} tooltip />
          <h2 className={styles.systemName}>{custom || realName}</h2>
          {(custom || known || locked) && (
            <span className={styles.subLine}>
              {custom && <span className={styles.realName}>{realName}</span>}
              {known && (
                <span className={styles.place}>
                  {info.regionName} › {info.constellationName}
                </span>
              )}
              {locked && (
                <Tooltip content={locked}>
                  <span className={styles.lockMark} role="img" aria-label={locked} tabIndex={0}>
                    <Lock aria-hidden />
                  </span>
                </Tooltip>
              )}
            </span>
          )}
        </span>
      }
      footer={
        band ? (
          <>
            {info && <CopySystemName name={info.name} />}
            {info && <SystemLinks info={info} />}
            <span className={styles.bandGap} aria-hidden />
            {canEdit && onEdit && (
              <IconButton size="sm" label="Edit system" icon={<Pencil />} onClick={onEdit} />
            )}
            {/* Filled like the top bar's Ping: the band's one primary action, always last. */}
            {onPing && (
              <IconButton size="sm" variant="inverse" label="Ping" icon={<Megaphone />} onClick={onPing} />
            )}
          </>
        ) : undefined
      }
    >
      {info && (info.effect || info.statics.length > 0) && (
        <div className={styles.where}>
          {info.effect && <Effect effect={info.effect} whClass={info.whClass} />}
          <StaticsLine statics={info.statics} />
        </div>
      )}
      <ThreatLine k={k} />
      <div className={styles.more} data-open={more || undefined}>
        <button
          type="button"
          className={styles.moreToggle}
          aria-expanded={more}
          aria-controls={moreId}
          onClick={() => {
            setMore((m) => !m);
            // Opened or closed, the window follows its content again (as Fit heights does); the
            // next system keeps that height.
            if (host?.mode === 'float') host.controller.fit('info');
          }}
        >
          More
          <ChevronDown aria-hidden />
        </button>
        <div id={moreId} className={styles.moreBody} hidden={!more}>
          <HolderFact k={k} />
          {known && <CitadelsLine solarSystemId={system.solarSystemId} name={realName} fact />}
          <LastKillFact k={k} />
          <BusiestFact k={k} />
          <LastHourFact k={k} />
          {chain && system.status !== 'home' && <ChainPresenceLine presence={chain} />}
          <TopKillersFact k={k} />
          {system.description && (
            <Fact label="Notes">
              <Markdown key={system.solarSystemId} text={system.description} className={styles.infoNotes} />
            </Fact>
          )}
          {note}
        </div>
      </div>
    </WidgetWindow>
  );
}
