'use client';

import { memo, type CSSProperties, type MouseEvent, type PointerEvent } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import {
  WORMHOLE_DESTINATION_LABEL,
  WORMHOLE_EFFECTS,
  wormholeDestination,
  type ChatReportDto,
  type LabelDto,
  type LinkedMapDto,
  type MapSystemDto,
  standingTone,
  type SystemIntelDto,
  type SystemLabelDto,
  type UniverseSystemDto,
  type WormholeTypeDto,
} from '@darkbeacon/shared';
import { cssVar } from '@darkbeacon/theme-sdk';
import { Layers, Lock, MapPin, MessageSquareText, Pin, Users } from 'lucide-react';
import { staticFacts, useWormholeTypes } from '../lib/wormholes';
import { PluginSlot } from '../plugins/PluginSlot';
import { useToast } from '../ui';
import {
  classPill,
  nearestHubTitle,
  nodeTint,
  ROUTE_SPACE_COLOR,
  STANDING_LABEL,
  STATUS_LABEL,
  type NearestHub,
} from './nodeFacts';
import { HOVER_DELAY_MS, mapPopups, PEEK_LINGER_MS, peekKey, type PeekPopup } from './mapPopups';
import {
  EffectDot,
  isCamped,
  NodeHint,
  NodeKills,
  NodePopup,
  NodeSovereignty,
  nodeThreats,
  NodeReports,
  NodeThreats,
  ShatteredMark,
} from './NodeIntel';
import { destinationToken } from './WormholeFacts';
import { lockedText } from './sharing/chain';
import styles from './SystemNode.module.css';

const NO_REPORTS: readonly ChatReportDto[] = [];

export interface SystemNodeData extends Record<string, unknown> {
  mapId: string;
  system: MapSystemDto;
  /** Static data; undefined while loading. */
  info: UniverseSystemDto | undefined;
  /** The system's Labels (WH1...), resolved from the map's list in its order (first above the node). */
  systemLabels: SystemLabelDto[];
  /** The system's Tags, resolved from the map's list (last above the node). */
  tags: LabelDto[];
  /** Tracked characters currently in the system. */
  characters: number;
  /** Bookmark label above the system (see `bookmarkLabel` in shared); null for none. */
  bookmark?: string | null;
  /** For an exit to known space: the nearest hub, from the routing API (shown below the node). */
  hub?: NearestHub | null;
  /**
   * For an exit to known space: how far each system I pinned is from here as the autopilot flies
   * (the shortest way over stargates only), next to the nearest hub.
   */
  pinnedWays?: readonly PinnedWay[];
  /** One of the viewer's own characters is here: the pilot count is in the accent colour. */
  mine?: boolean;
  /** Sovereignty and kills of the last hour (system intel); undefined while loading. */
  intel?: SystemIntelDto;
  /**
   * How the viewer stands towards the holder (contacts, -10..+10): colours the sovereignty ticker,
   * and an unmarked system takes its status from it.
   */
  standing?: number | null;
  /** What in-game intel channels said about it in the last minutes. */
  reports?: readonly ChatReportDto[] | undefined;
  /** A kill just came in: the node rings softly for a moment. */
  pulse?: boolean;
  /** The viewer reads the map with an account (not a public view): killmail lists, wormhole facts. */
  withAccount?: boolean;
  /** The pilots counted on the node, listed when hovering the count (mine first). */
  pilots?: ReadonlyArray<{ id: number; name: string; ship: string | null; mine: boolean }>;
  /** A route hub of the map or of the viewer: a small pin in the corner. */
  routeHub?: 'map' | 'personal' | null;
  /** The other maps the viewer may open that show this system too (merged maps left out). */
  elsewhere?: readonly LinkedMapDto[] | undefined;
}

export type SystemNodeType = Node<SystemNodeData, 'system'>;

/** A pinned system's distance from an exit; `jumps` null while asked or without a way. */
export interface PinnedWay {
  solarSystemId: number;
  name: string;
  jumps: number | null;
  /** The way takes a Thera or Turnur hole first. */
  hole: 'thera' | 'turnur' | null;
}

const SIDES = [Position.Top, Position.Right, Position.Bottom, Position.Left];

/** What the node calls the system: its custom name, else a temporary name, else the real name. */
export function systemDisplayName(system: MapSystemDto, info: UniverseSystemDto | undefined): string {
  return system.customName || system.temporaryName || info?.name || String(system.solarSystemId);
}

/**
 * The name on the node: a custom name, else the real one. A temporary name is shown as the
 * bookmark label above the node instead (see `bookmarkLabel`).
 */
export function nodeName(system: MapSystemDto, info: UniverseSystemDto | undefined): string {
  return system.customName || info?.name || String(system.solarSystemId);
}

/** The pilot count; hovering lists who is there and in what (when the map shares pilots). */
function NodePilots({
  count,
  mine,
  pilots,
}: {
  count: number;
  mine: boolean;
  pilots: SystemNodeData['pilots'];
}) {
  const text = `${count} tracked pilot${count === 1 ? '' : 's'} here${mine ? ', you among them' : ''}`;
  const badge = (
    <span className={`${styles.pilots} nodrag`} data-mine={mine || undefined} aria-label={text} tabIndex={0}>
      <Users aria-hidden />
      {count}
    </span>
  );
  if (!pilots?.length) return badge;
  return (
    <NodePopup
      side="bottom"
      align="end"
      content={
        <ul className={styles.pilotList} aria-label="Pilots here">
          {pilots.map((p) => (
            <li key={p.id} data-mine={p.mine || undefined}>
              <span>{p.name}</span>
              <span className={styles.pilotShip}>{p.ship ?? 'ship unknown'}</span>
            </li>
          ))}
        </ul>
      }
    >
      {badge}
    </NodePopup>
  );
}

/**
 * The region of a known-space system on the node: resting the mouse on it opens the stations and
 * structures peek next to the node (drawn by the map; the pointer may move onto it), after the
 * usual hover delay. It is a popup of the map like any other: only one shows at a time.
 */
function RegionPeek({ solarSystemId, name, label }: { solarSystemId: number; name: string; label: string }) {
  const key = peekKey(solarSystemId);
  return (
    <span
      className={styles.region}
      data-popup=""
      onPointerEnter={(e: PointerEvent<HTMLElement>) => {
        if (e.pointerType !== 'mouse' || e.buttons !== 0) return;
        const node = e.currentTarget.closest('.react-flow__node') ?? e.currentTarget;
        const { left, right, top } = node.getBoundingClientRect();
        const peek: PeekPopup = { solarSystemId, name, rect: { left, right, top } };
        mapPopups.openLater(key, HOVER_DELAY_MS, peek);
      }}
      onPointerLeave={() => mapPopups.close(key, PEEK_LINGER_MS)}
    >
      {label}
    </span>
  );
}

/** K-space and Pochven: where the node names the region (wormholes show their statics instead). */
function isKnownSpace(info: UniverseSystemDto): boolean {
  const c = info.whClass;
  return !(c !== null && ((c >= 1 && c <= 6) || (c >= 12 && c <= 18)));
}

/** Everything the node leaves out, for its tooltip. */
export function systemTooltip(
  system: MapSystemDto,
  info: UniverseSystemDto | undefined,
  intel?: SystemIntelDto,
): string {
  const name = nodeName(system, info);
  const lines = [name === info?.name || !info ? name : `${name} (${info.name})`];
  if (system.temporaryName) lines.push(`Temporary name: ${system.temporaryName}`);
  // A wormhole's region and constellation are codes (C-R00014) that tell a pilot nothing.
  if (info && isKnownSpace(info))
    lines.push(`${info.regionName}, ${info.constellationName}, security ${info.security.toFixed(2)}`);
  lines.push(`Status: ${STATUS_LABEL[system.status]}`);
  if (info?.effect)
    lines.push(`${WORMHOLE_EFFECTS[info.effect].name}: ${WORMHOLE_EFFECTS[info.effect].summary}`);
  if (info?.shattered) lines.push('Shattered system');
  if (intel?.sovereignty?.holder.name)
    lines.push(
      `${intel.sovereignty.kind === 'faction' ? 'Faction space' : 'Sovereignty'}: ${intel.sovereignty.holder.name}`,
    );
  if (intel && intel.kills1h > 0) lines.push(`Kills in the last hour: ${intel.kills1h}`);
  if (info?.statics.length) lines.push(`Statics: ${info.statics.join(', ')}`);
  if (system.locked) lines.push(lockedText(system));
  if (!system.visible) lines.push('Hidden from the map');
  if (system.description.trim()) lines.push(`Notes: ${system.description.trim().slice(0, 200)}`);
  return lines.join('\n');
}

/** The Home tag (the default one, or one named Home): the map's anchor, drawn filled. */
export function isHomeTag(tag: { id: string; name: string }): boolean {
  return tag.id === 'home' || tag.name.trim().toLowerCase() === 'home';
}

/** What the shared-system mark says: the other maps the system is on. */
export function sharedTitle(maps: readonly LinkedMapDto[]): string {
  return `Also on ${maps.map((m) => m.name).join(', ')}`;
}

function PillContent({ info }: { info: UniverseSystemDto | undefined }) {
  const pill = classPill(info);
  const style =
    pill.kind === 'security'
      ? { background: pill.background, color: pill.color }
      : pill.kind === 'class'
        ? { background: cssVar(pill.token) }
        : undefined;
  return (
    <span className={styles.pill} data-kind={pill.kind} style={style}>
      {pill.label}
    </span>
  );
}

/** Statics as plain text: the hole type, then where it leads in that place's colour ("D845 HS"). */
function StaticsText({ statics, facts }: { statics: readonly string[]; facts: boolean }) {
  if (statics.length === 0) return null;
  return facts ? <StaticsWithFacts statics={statics} /> : <StaticsList statics={statics} types={NO_TYPES} />;
}

const NO_TYPES: ReadonlyMap<string, WormholeTypeDto> = new Map();

/** The wormhole catalogue needs an account; public views name only where statics lead. */
function StaticsWithFacts({ statics }: { statics: readonly string[] }) {
  return <StaticsList statics={statics} types={useWormholeTypes()} />;
}

/** The statics with their facts (mass, per-jump mass, lifetime) on hover. */
function StaticsList({
  statics,
  types,
}: {
  statics: readonly string[];
  types: ReadonlyMap<string, WormholeTypeDto>;
}) {
  return (
    <ul className={styles.statics} aria-label="Statics">
      {statics.map((type) => {
        const to = wormholeDestination(type);
        const where = to ? WORMHOLE_DESTINATION_LABEL[to] : null;
        return (
          <NodeHint key={type} text={staticFacts(type, types.get(type))}>
            <li>
              {/* Only where it leads on the card; the type code is in the tooltip and the details. */}
              {where ? (
                <span className={styles.to} style={{ color: cssVar(destinationToken(to)) }}>
                  {where}
                </span>
              ) : (
                <span className={styles.code}>{type}</span>
              )}
            </li>
          </NodeHint>
        );
      })}
    </ul>
  );
}

/**
 * The one system node, built for a glance: a box in a neutral hairline frame whose background the
 * status tints (Wanderer's way), as wide as its own content: the designation pill and the name;
 * the statics (or the region), the corner marks, the kills and the pilot count. Above it, left to
 * right: its Labels, its custom label, the bookmark code and its Tags. Below it: the nearest hub of
 * an exit on the left, who holds the system on the right. Everything else is in the tooltip.
 */
export const SystemNode = memo(function SystemNode({
  data,
  selected,
  isConnectable,
}: NodeProps<SystemNodeType>) {
  const {
    system,
    info,
    systemLabels,
    tags,
    characters,
    mapId,
    bookmark,
    hub,
    pinnedWays = [],
    mine,
    intel,
    reports = NO_REPORTS,
    standing,
    pulse,
    withAccount,
    pilots,
    routeHub,
    elsewhere,
  } = data;
  const toast = useToast();
  const name = nodeName(system, info);
  const kills = intel?.kills1h ?? 0;
  const threats = nodeThreats(intel?.threats);
  // With pinned systems or a kill tag the row under the node is long: the holder joins it.
  const sovInRow = pinnedWays.length > 0 || kills > 0 || threats.length > 0 || reports.length > 0;
  const sovereignty = (
    <NodeSovereignty
      intel={intel}
      className={sovInRow ? styles.sovInline : styles.sov}
      {...(standing != null ? { standing: standingTone(standing) } : {})}
    />
  );
  // A camped system looks like one marked as a warning for as long as the camp stands. Else a status
  // someone set wins; an unmarked system takes the game colour of the holder's standing.
  const tint = nodeTint(isCamped(threats) ? 'warning' : system.status, standing);

  const copyBookmark = (e: MouseEvent) => {
    e.stopPropagation();
    if (!bookmark) return;
    void navigator.clipboard?.writeText(bookmark).then(
      () => toast({ title: `Copied ${bookmark}`, tone: 'success', duration: 1800 }),
      () => toast({ title: 'Could not copy to the clipboard', tone: 'warning' }),
    );
  };
  const square = hub?.space ? ROUTE_SPACE_COLOR[hub.space] : undefined;

  // The node's tooltip: at once while a mouse is on the node, right under it, but not on a part
  // with a popup of its own (kills, pilots, the holder, the region's stations, a mark); one popup
  // on the map at a time, closed by a press, a drag, a pan or a zoom (see `mapPopups`).
  const tooltip =
    systemTooltip(system, info, intel) +
    (tint.tone ? `\nTinted by your standing towards the holder: ${STANDING_LABEL[tint.tone]}` : '');

  const box = (
    <div
      className={styles.node}
      data-selected={selected || undefined}
      data-hidden={!system.visible || undefined}
      data-status={system.status}
      data-standing-tint={tint.tone}
      data-pulse={pulse || undefined}
      style={{ '--node-tint-image': tint.image } as CSSProperties}
    >
      {SIDES.map((side) => (
        <Handle
          key={side}
          id={side}
          type="source"
          position={side}
          isConnectable={isConnectable}
          className={styles.handle}
        />
      ))}

      <div className={styles.above}>
        {(systemLabels.length > 0 || system.customLabel) && (
          <ul className={styles.labels} aria-label="Labels">
            {systemLabels.map((l) => (
              <NodeHint key={l.id} text={l.description ? `${l.name}: ${l.description}` : `Label ${l.name}`}>
                <li className={styles.systemLabel}>{l.name}</li>
              </NodeHint>
            ))}
            {system.customLabel && (
              <NodeHint text={`Custom label ${system.customLabel}`}>
                <li className={styles.systemLabel} data-custom>
                  {system.customLabel}
                </li>
              </NodeHint>
            )}
          </ul>
        )}
        {bookmark && (
          <NodeHint text={`Bookmark ${bookmark}: click to copy`}>
            <button type="button" className={`${styles.bookmark} nodrag nopan`} onClick={copyBookmark}>
              {bookmark}
            </button>
          </NodeHint>
        )}
        {tags.length > 0 && (
          <ul className={styles.labels} aria-label="Tags">
            {tags.map((t) => (
              <NodeHint key={t.id} text={t.description ? `${t.name}: ${t.description}` : t.name}>
                <li
                  className={styles.label}
                  data-home={isHomeTag(t) || undefined}
                  style={{ '--label-color': t.color } as CSSProperties}
                >
                  {t.name}
                </li>
              </NodeHint>
            ))}
          </ul>
        )}
        <span className={styles.badges}>
          <PluginSlot slot="nodeBadge" props={{ mapId, solarSystemId: system.solarSystemId }} />
        </span>
      </div>

      <div className={styles.row}>
        <PillContent info={info} />
        <span className={styles.name}>{name}</span>
        <EffectDot effect={info?.effect} />
        <ShatteredMark shattered={info?.shattered} />
      </div>

      <div className={styles.line}>
        <StaticsText statics={info?.statics ?? []} facts={withAccount !== false} />
        {info &&
          !system.customName &&
          isKnownSpace(info) &&
          (withAccount !== false ? (
            <RegionPeek
              solarSystemId={system.solarSystemId}
              name={info.name}
              label={info.whClass === 25 ? info.constellationName : info.regionName}
            />
          ) : (
            <NodeHint text={`${info.regionName} › ${info.constellationName}`}>
              <span className={styles.region}>
                {info.whClass === 25 ? info.constellationName : info.regionName}
              </span>
            </NodeHint>
          ))}
        <span className={styles.end}>
          {system.description.trim() && (
            <NodeHint text={`Notes: ${system.description.trim().slice(0, 200)}`}>
              <span className={styles.lock} data-notes>
                <MessageSquareText aria-label="Has notes" />
              </span>
            </NodeHint>
          )}
          {elsewhere && elsewhere.length > 0 && (
            <NodeHint text={sharedTitle(elsewhere)}>
              <span className={styles.lock} data-elsewhere>
                <Layers aria-label={sharedTitle(elsewhere)} />
              </span>
            </NodeHint>
          )}
          {routeHub && (
            <NodeHint text={routeHub === 'map' ? "One of the map's route hubs" : 'One of your route hubs'}>
              <span className={styles.lock} data-hub={routeHub}>
                <MapPin aria-label="Route hub" />
              </span>
            </NodeHint>
          )}
          {system.locked && (
            <NodeHint text={`${lockedText(system)}: cannot be moved or removed`}>
              <span className={styles.lock} data-locked={system.lockedBy ?? 'here'}>
                <Lock aria-label={lockedText(system)} />
              </span>
            </NodeHint>
          )}
          {/* The live count sits in a fixed slot, so a count going 3 -> 12 never resizes the node. */}
          {characters > 0 && (
            <span className={styles.slot} data-slot="pilots">
              <NodePilots count={characters} mine={!!mine} pilots={pilots} />
            </span>
          )}
        </span>
      </div>

      {(hub || pinnedWays.length > 0 || kills > 0 || threats.length > 0 || reports.length > 0) && (
        <span className={styles.hubs}>
          <NodeThreats threats={threats} className={styles.hub} />
          <NodeReports reports={reports} className={styles.hub} />
          <NodeKills
            mapId={mapId}
            solarSystemId={system.solarSystemId}
            kills={kills}
            pods={intel?.podKills1h}
            list={withAccount !== false}
            className={styles.hub}
          />
          {hub && (
            <NodeHint text={nearestHubTitle(hub, info?.name ?? name)}>
              <span className={styles.hub}>
                {hub.name} {hub.jumps}j
                {square && (
                  <span
                    className={styles.square}
                    data-space={hub.space}
                    style={{ background: square }}
                    aria-hidden
                  />
                )}
              </span>
            </NodeHint>
          )}
          {pinnedWays.map((w) => (
            <NodeHint
              key={w.solarSystemId}
              text={
                w.jumps === null
                  ? `Pinned: ${w.name}, no way by stargates from ${info?.name ?? name}`
                  : `Pinned: ${w.name}, ${w.jumps} jump${w.jumps === 1 ? '' : 's'} from ${info?.name ?? name}` +
                    ', by stargates only'
              }
            >
              <span className={styles.hub} data-pinned>
                <Pin aria-hidden />
                {w.name} {w.jumps === null ? '–' : `${w.jumps}j`}
              </span>
            </NodeHint>
          ))}
          {/* In a long row the holder follows it instead of overlapping it. */}
          {sovInRow && sovereignty}
        </span>
      )}

      {!sovInRow && sovereignty}
    </div>
  );

  return (
    <NodeHint side="bottom" whole text={tooltip}>
      {box}
    </NodeHint>
  );
});
