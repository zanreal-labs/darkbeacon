'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from 'react';
import {
  Building2,
  Crosshair,
  Ellipsis,
  History,
  Info,
  Megaphone,
  MessagesSquare,
  Puzzle,
  Radar,
  Route,
  Users,
  Waypoints,
} from 'lucide-react';
import type {
  CharacterDto,
  ConnectionDto,
  LabelDto,
  MapSystemDto,
  SignatureDto,
  SystemLabelDto,
  UniverseSystemDto,
} from '@darkbeacon/shared';
import type { ChainPresenceLookup } from '../../lib/chain-presence';
import { useStandings } from '../../lib/intel';
import type { MapPermissions } from '../../lib/roles';
import { SlotItem } from '../../plugins/PluginSlot';
import type { SlotEntry } from '../../plugins/registry';
import type { MapState } from '../mapState';
import { RoutesWidget } from '../routes/RoutesSection';
import { SignatureSettingsMenu } from '../signatures/SignatureSettingsMenu';
import { systemDisplayName } from '../SystemNode';
import type { MapStore } from '../useMapStore';
import { CommentsSection } from './CommentsSection';
import { ConnectionsSection } from './ConnectionsSection';
import { HistorySection } from './HistorySection';
import { KillsSection, KillsSettingsMenu, useKillList, useKillsSettings } from './KillsSection';
import {
  CORE_WIDGETS,
  MAP_WIDGETS,
  pluginWidgetId,
  resolveBoxes,
  sideCover,
  type Area,
  type FitRoom,
} from './layout';
import {
  LocalMenu,
  LocalSection,
  localPilots,
  pilotStanding,
  useLocalOptions,
  usePresence,
} from './LocalSection';
import {
  RemoveMissing,
  type SignaturePaste,
  SignaturesSection,
  useSignaturePaste,
} from './SignaturesSection';
import { firstSightOfMotd, MotdWidget, type MotdState } from './MotdWidget';
import { Menu, MenuContent, MenuItem, MenuTrigger, PanelDrawer, usePhone } from '../../ui';
import { StructuresSection, useStructurePaste } from './StructuresSection';
import { usePasteWhere, type PasteChoices } from './PasteWhere';
import { useMapPaste } from './useMapPaste';
import { SystemInfoWidget } from './SystemDetails';
import type { WidgetsController } from './useWidgetsLayout';
import { WidgetHostContext, WidgetWindow, type WidgetBadge, type WidgetHost } from './WidgetWindow';
import styles from './widgets.module.css';
import win from './window.module.css';
import { visibleSignatures } from '../signatures/facts';
import { useSignaturePrefs, type SignaturePrefs } from '../signatures/prefs';

const ICONS: Record<string, ComponentType> = {
  motd: Megaphone,
  info: Info,
  signatures: Radar,
  local: Users,
  routes: Route,
  kills: Crosshair,
  structures: Building2,
  comments: MessagesSquare,
  connections: Waypoints,
  history: History,
};

/** The dock's short word for a widget. */
const SHORT: Record<string, string> = { motd: 'MOTD', info: 'System', signatures: 'Sigs' };

/** The most buttons the phone dock holds; past it, the last one is More. */
const DOCK_MAX = 5;

/** A window whose content got shorter waits this long before it shrinks (it may only be loading). */
const SHRINK_DELAY = 400;

/**
 * The Signatures title bar's count: every row its list shows (what the signature settings show).
 * And how many probed signatures are still unscanned (the phone dock's badge takes the warning
 * colour while any are).
 */
export function signaturesSummary(
  signatures: readonly SignatureDto[],
  prefs: SignaturePrefs,
): { count: number; unscanned: number } {
  const unscanned = signatures.filter(
    (s) => (s.kind ?? 'signature') === 'signature' && s.group === 'unknown',
  ).length;
  return { count: visibleSignatures(signatures, prefs).length, unscanned };
}

/** "1 EOL, 1 crit": connections of the system that are going away. */
export function connectionsSummary(connections: readonly ConnectionDto[]): string {
  const eol = connections.filter((c) => c.timeStatus === 'eol').length;
  const critical = connections.filter((c) => c.massStatus === 'critical').length;
  const reduced = connections.filter((c) => c.massStatus === 'reduced').length;
  return [eol > 0 && `${eol} EOL`, critical > 0 && `${critical} crit`, reduced > 0 && `${reduced} reduced`]
    .filter(Boolean)
    .join(', ');
}

/**
 * What the widgets cover for good: the windows on the right (the docked column and any dragged
 * there: how far in, and how far down from the top of the map view they reach), those dragged
 * to the left, or the dock at the bottom on phones.
 */
export interface WidgetCover {
  /** Windows standing in the left half of the map, from its left edge. */
  left: number;
  right: number;
  /** Where the windows on the right end, from the top of the map view; 0 without any. */
  rightBottom: number;
  bottom: number;
  /** The windows were measured on the map (or none are shown): the cover can be trusted. */
  measured: boolean;
}

type Store = Pick<
  MapStore,
  'updateSystem' | 'pasteSignatures' | 'updateSignature' | 'removeSignature' | 'seed' | 'updateConnection'
>;

interface Props {
  mapId: string;
  /** The system the widgets show: the selected one, else home; none (an empty map), no system widget shows. */
  system: MapSystemDto | undefined;
  /** The map's message of the day (its window shows whether or not a system is selected). */
  motd?: MotdState;
  info: UniverseSystemDto | undefined;
  universe: Map<number, UniverseSystemDto>;
  /** The map's Tags (`labels` in the data). */
  labels: LabelDto[];
  /** The map's Labels (WH1...). */
  systemLabels?: readonly SystemLabelDto[];
  state: Pick<MapState, 'signatures' | 'connections' | 'characters' | 'has'> &
    Partial<Pick<MapState, 'systems'>>;
  can: MapPermissions;
  /** May ping the map (a signature's "Ping"). */
  canPing?: boolean;
  /** On a merged map: what the viewer may do with one connection (it may come from elsewhere). */
  connectionCan?(connection: ConnectionDto): MapPermissions;
  /** On a merged map: whether the viewer manages the map behind a source (lifts its locks). */
  managesSource?(sourceId: string): boolean;
  store: Store;
  myCharacters: CharacterDto[];
  /** Which of them are in game now (the Routes menu's "Set destination"); all while unknown. */
  onlineCharacterIds?: ReadonlySet<number>;
  plugins: readonly SlotEntry<'widget'>[];
  controller: WidgetsController;
  /** All windows shown, or all hidden for a moment (the widgets menu). */
  shown: boolean;
  /** What hides a widget as its switch in the widgets menu does (`widgetSwitches`), for its own menu. */
  hider?(id: string): (() => void) | undefined;
  onSelectSystem(solarSystemId: number): void;
  /** Opens Edit system for the selected system (System info's pencil). */
  onEdit?(solarSystemId: number): void;
  /** Pings about a system (System info's megaphone); absent for those who may not ping. */
  onPing?(solarSystemId: number): void;
  onCover(cover: WidgetCover): void;
  /** One quiet line in System info (where a merged system comes from). */
  note?: ReactNode;
  /** When systems were last in the chain from home (System info says it for the selected one). */
  chainPresence?: ChainPresenceLookup;
  /** Nothing is selected and the viewer is away from home: a paste asks which system it is for. */
  pasteChoices?: PasteChoices | null;
}

/**
 * The map widgets (Wanderer's): separate windows over the map, each with one job, all showing the
 * system the map shows (the selected one, home while none is), and none of those on an empty map;
 * the map's own (its message of the day) show either way, above them. On wide screens they stand
 * in a narrow column against the right edge, each as tall as its content, or float where someone
 * dragged them; on phones a dock lists them and one opens at a time in a sheet above it, as in
 * Wanderer's mobile layout.
 */
export function MapWidgets(props: Props) {
  const { controller, plugins, shown, onCover, system, motd } = props;
  // Pilots on the map (Local, the nodes' counts) whether or not a system is selected.
  const presence = usePresence(props.mapId, props.store);
  const phone = usePhone();
  const layerRef = useRef<HTMLDivElement>(null);
  const [area, setArea] = useState<Area | null>(null);
  const [layerTop, setLayerTop] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  // Phones: the panel sheet the widgets open in, and the last widget it showed (it keeps showing it
  // while it slides away).
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [shownInSheet, setShownInSheet] = useState(open);
  if (open && open !== shownInSheet) setShownInSheet(open);
  const [badges, setBadges] = useState<Record<string, WidgetBadge>>({});
  const [heights, setHeights] = useState<Record<string, number>>({});
  const heightsRef = useRef(heights);
  const shrinking = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const selected = system?.solarSystemId ?? null;

  const titles = useMemo(
    () =>
      new Map<string, string>([
        ...CORE_WIDGETS.map((w) => [w.id, w.title] as [string, string]),
        ...plugins.map((p) => [pluginWidgetId(p), p.title] as [string, string]),
      ]),
    [plugins],
  );
  // The map's own widgets first (top of the column, first in the dock), then the system's, which
  // only show while a system is selected.
  const mapWidgets = motd?.shown ? ['motd'] : [];
  const visible = [
    ...mapWidgets,
    ...(system ? controller.visible.filter((id) => titles.has(id) && !MAP_WIDGETS.has(id)) : []),
  ];

  // The map's size: windows are placed and kept inside it.
  useLayoutEffect(() => {
    const layer = layerRef.current;
    if (!layer) return;
    const measure = () => {
      const next = { width: layer.clientWidth, height: layer.clientHeight };
      if (next.width === 0 || next.height === 0) return;
      setLayerTop(layer.offsetTop);
      setArea((a) => (a && a.width === next.width && a.height === next.height ? a : next));
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(layer);
    return () => observer?.disconnect();
  }, [phone, shown]);

  // How tall each window's content is: taller at once, shorter only after a moment, so a list that
  // empties while the next system loads does not make the column jump twice.
  const reportHeight = useCallback((id: string, height: number) => {
    const pending = shrinking.current.get(id);
    if (pending) clearTimeout(pending);
    shrinking.current.delete(id);
    const apply = () => {
      if (heightsRef.current[id] === height) return;
      heightsRef.current = { ...heightsRef.current, [id]: height };
      setHeights(heightsRef.current);
    };
    const was = heightsRef.current[id];
    if (was === undefined || height >= was) apply();
    else shrinking.current.set(id, setTimeout(apply, SHRINK_DELAY));
  }, []);
  useEffect(() => {
    const timers = shrinking.current;
    return () => timers.forEach(clearTimeout);
  }, []);

  const resolved = area ? resolveBoxes(controller.layout, area, visible, heights) : null;

  // "Fit heights to content" gives Signatures the column's free height: what is shown, measured
  // (a column only on wide screens).
  const { measure } = controller;
  useEffect(() => {
    const room: FitRoom | null = area && !phone ? { area, ids: visible, natural: heights } : null;
    measure(() => room);
    return () => measure(null);
  });

  // System info keeps its height when another system is picked, so the column does not jump: the
  // first pick after it followed its content fixes the height it has, as a resize by hand does
  // (its content scrolls, its band stays at the bottom). Fit heights lets it follow its content
  // again; a resize by hand sets another height. Before the new system's content is measured.
  const shownSystem = useRef(selected);
  useLayoutEffect(() => {
    const before = shownSystem.current;
    if (before === selected) return;
    shownSystem.current = selected;
    if (before === null || selected === null || phone || !area || !resolved) return;
    const box = resolved.boxes.info;
    if (!box) return;
    if (resolved.docked.has('info')) {
      if (controller.layout.caps?.info === undefined) controller.resizeDocked('info', box, area);
    } else if (!controller.layout.boxes.info?.fixed) controller.place('info', box, area, { resized: true });
  }, [selected, phone, area, resolved, controller]);

  // What the canvas keeps clear: the windows on either side (docked or dragged), the dock on phones.
  const active = shown && visible.length > 0;
  const sides =
    !phone && active && resolved && area
      ? sideCover(Object.values(resolved.boxes), area)
      : { left: 0, right: 0, rightBottom: 0 };
  const { left, right } = sides;
  const rightBottom = sides.right > 0 ? sides.rightBottom + layerTop : 0;
  // The floating dock with its gap above the bottom edge (the safe area is added in CSS).
  const bottom = phone && active ? 66 : 0;
  const measured = !active || phone || resolved !== null;
  useEffect(() => {
    onCover({ left, right, rightBottom, bottom, measured });
  }, [left, right, rightBottom, bottom, measured, onCover]);

  // Phones: up to five buttons in the dock; with more widgets, the first four and More with the rest.
  const docked = visible.length > DOCK_MAX ? visible.slice(0, DOCK_MAX - 1) : visible;
  const more = visible.slice(docked.length);

  // A widget hidden while open in the sheet closes it.
  if (open && !visible.includes(open)) setOpen(null);

  // On phones a message of the day opens in the sheet the first time this phone sees it (and once
  // more whenever it changes), not at every visit; it stays a tap away in the bar.
  const motdKey = motd?.shown && !motd.editing ? `${props.mapId}\n${motd.text}` : null;
  const [motdOpened, setMotdOpened] = useState<string | null>(null);
  if (phone && shown && motdKey && motdOpened !== motdKey) {
    setMotdOpened(motdKey);
    if (firstSightOfMotd(props.mapId, motd!.text)) setOpen('motd');
  }

  const reportBadge = useCallback((id: string, badge: WidgetBadge) => {
    setBadges((current) => {
      const was = current[id];
      return was && was.count === badge.count && was.alert === badge.alert && was.danger === badge.danger
        ? current
        : { ...current, [id]: badge };
    });
  }, []);

  const host: WidgetHost = {
    mode: phone ? 'phone' : 'float',
    area: area ?? { width: 0, height: 0 },
    boxes: resolved?.boxes ?? {},
    docked: resolved?.docked ?? new Set(),
    order: controller.layout.order,
    controller,
    open,
    setOpen,
    sheet: { id: open ?? shownInSheet, slot },
    report: reportBadge,
    reportHeight,
    resetKey: selected,
    hider: props.hider,
  };

  if (!shown) return null;

  const content = (
    <>
      {motd?.shown && <MotdWidget motd={motd} />}
      {system && (
        <SystemWidgets
          {...props}
          system={system}
          visible={visible}
          phone={phone}
          refetchPresence={() => presence.refetch()}
        />
      )}
    </>
  );

  return (
    <WidgetHostContext.Provider value={host}>
      {phone ? (
        visible.length > 0 && (
          <>
            {/* The one sheet the widgets open in, under the pill: the map stays live behind it. */}
            <PanelDrawer
              open={open !== null}
              onOpenChange={(next) => {
                if (!next) setOpen(null);
              }}
              title={titles.get(open ?? shownInSheet ?? '') ?? 'Widget'}
              className={win.sheetDrawer}
            >
              <div ref={setSlot} className={win.sheetSlot} />
            </PanelDrawer>
            {content}
            {visible.length > 0 && (
              <ul className={win.dock} aria-label="Widgets">
                {docked.map((id) => {
                  const Icon = ICONS[id] ?? Puzzle;
                  const badge = badges[id];
                  const title = titles.get(id) ?? id;
                  return (
                    <li key={id}>
                      <button
                        type="button"
                        className={win.dockButton}
                        aria-pressed={open === id}
                        aria-label={badge?.count !== undefined ? `${title} ${badge.count}` : title}
                        onClick={() => setOpen((o) => (o === id ? null : id))}
                      >
                        <Icon aria-hidden />
                        <span aria-hidden>{SHORT[id] ?? title}</span>
                        {badge?.count ? (
                          <span
                            className={win.dockCount}
                            data-alert={badge.alert || undefined}
                            data-danger={badge.danger || undefined}
                            aria-hidden
                          >
                            {badge.count}
                          </span>
                        ) : null}
                      </button>
                    </li>
                  );
                })}
                {more.length > 0 && (
                  <li>
                    <Menu>
                      <MenuTrigger
                        className={win.dockButton}
                        aria-label="More"
                        aria-pressed={open !== null && more.includes(open)}
                      >
                        <Ellipsis aria-hidden />
                        <span aria-hidden>More</span>
                      </MenuTrigger>
                      <MenuContent
                        side="top"
                        align="end"
                        sideOffset={10}
                        // Focus goes to the sheet that opens, not back to More.
                        onCloseAutoFocus={(e) => e.preventDefault()}
                      >
                        {more.map((id) => {
                          const Icon = ICONS[id] ?? Puzzle;
                          return (
                            <MenuItem
                              key={id}
                              icon={<Icon />}
                              trailing={badges[id]?.count || undefined}
                              onSelect={() => setOpen(id)}
                            >
                              {titles.get(id) ?? id}
                            </MenuItem>
                          );
                        })}
                      </MenuContent>
                    </Menu>
                  </li>
                )}
              </ul>
            )}
          </>
        )
      ) : (
        // The layer stays while nothing is selected: it knows the map's size before a window shows.
        <div ref={layerRef} className={win.layer} data-widgets-layer>
          {area && content}
        </div>
      )}
    </WidgetHostContext.Provider>
  );
}

/** Every shown widget, for the selected system. */
function SystemWidgets({
  mapId,
  system,
  info,
  universe,
  state,
  can,
  canPing = false,
  connectionCan,
  managesSource,
  store,
  myCharacters,
  onlineCharacterIds,
  plugins,
  onSelectSystem,
  onEdit,
  onPing,
  note,
  chainPresence,
  pasteChoices = null,
  visible,
  phone,
  refetchPresence,
}: Props & {
  system: MapSystemDto;
  visible: readonly string[];
  phone: boolean;
  refetchPresence(): Promise<unknown>;
}) {
  const id = system.solarSystemId;
  const show = (widget: string) => visible.includes(widget);
  const signaturePaste = useSignaturePaste(mapId, id, store);
  const structurePaste = useStructurePaste(mapId, id);
  // Busy while either paste is on its way (the signatures' paste field shows it).
  const paste = useMemo<SignaturePaste>(
    () => ({ ...signaturePaste, busy: signaturePaste.busy || structurePaste.busy }),
    [signaturePaste, structurePaste],
  );
  const standings = useStandings();
  const [localOptions] = useLocalOptions();

  // Ctrl+V anywhere on the map goes where the clipboard belongs (see useMapPaste); with home shown
  // only because nothing is selected and the viewer elsewhere, it asks which system first and
  // selects the one picked.
  const pasteWhere = usePasteWhere(pasteChoices, onSelectSystem);
  useMapPaste({
    enabled: can.edit,
    solarSystemId: id,
    signatures: signaturePaste,
    structures: structurePaste,
    where: pasteWhere.ask,
  });

  const signatures = [...state.signatures.values()].filter((s) => s.solarSystemId === id);
  const signaturePrefs = useSignaturePrefs();
  const sigs = signaturesSummary(signatures, signaturePrefs);
  const here = [...state.characters.values()].filter((c) => c.solarSystemId === id);
  // Any hostile pilot in the list turns Local's count red; no words.
  const hostileHere = localPilots(here, localOptions.showOffline).some(
    (c) => (pilotStanding(c, standings) ?? 0) < 0,
  );
  const links = [...state.connections.values()].filter((c) => c.source === id || c.target === id);
  const linksText = connectionsSummary(links);
  const mine = new Set(myCharacters.map((c) => c.id));
  const tracked = new Set([...state.characters.values()].map((c) => c.characterId));
  const name = info?.name ?? 'this system';
  const systemName = (sid: number) => {
    const onMap = state.systems?.get(sid);
    return onMap ? systemDisplayName(onMap, universe.get(sid)) : (universe.get(sid)?.name ?? String(sid));
  };

  return (
    <>
      {pasteWhere.dialog}
      {show('info') && (
        <SystemInfoWidget
          mapId={mapId}
          system={system}
          info={info}
          canEdit={can.edit}
          onEdit={onEdit && (() => onEdit(id))}
          onPing={onPing && (() => onPing(id))}
          note={note}
          chain={chainPresence?.(id)}
        />
      )}
      {show('signatures') && (
        <WidgetWindow
          id="signatures"
          title="Signatures"
          count={sigs.count}
          alert={sigs.unscanned > 0}
          actions={
            <>
              {can.edit && <RemoveMissing paste={signaturePaste} />}
              <SignatureSettingsMenu can={can} />
            </>
          }
        >
          <SignaturesSection
            key={id}
            mapId={mapId}
            solarSystemId={id}
            signatures={signatures}
            streamed={state.has.signatures}
            connections={state.connections}
            universe={universe}
            can={can}
            store={store}
            paste={paste}
            onSelectSystem={onSelectSystem}
            systemName={systemName}
            pasteField={phone ? 'always' : 'empty'}
            mapSignatures={state.signatures}
            canPing={canPing}
          />
        </WidgetWindow>
      )}
      {show('local') && (
        <WidgetWindow
          id="local"
          title="Local"
          count={localPilots(here, false).length}
          danger={hostileHere}
          actions={
            <LocalMenu
              mapId={mapId}
              myCharacters={myCharacters}
              tracked={tracked}
              canTrack={can.edit}
              onChanged={refetchPresence}
            />
          }
        >
          <LocalSection
            here={here}
            mine={mine}
            expired={new Set(myCharacters.filter((c) => !c.tokenValid).map((c) => c.id))}
          />
        </WidgetWindow>
      )}
      {show('routes') && (
        <RoutesWidget
          mapId={mapId}
          solarSystemId={id}
          can={can}
          myCharacters={myCharacters}
          onlineCharacterIds={onlineCharacterIds}
          onMap={new Set(universe.keys())}
          onSelectSystem={onSelectSystem}
        />
      )}
      {show('kills') && <KillsWidget mapId={mapId} solarSystemId={id} name={name} universe={universe} />}
      {show('structures') && (
        <StructuresSection key={`structures:${id}`} mapId={mapId} solarSystemId={id} name={name} can={can} />
      )}
      {show('comments') && (
        <CommentsSection key={`comments:${id}`} mapId={mapId} solarSystemId={id} can={can} />
      )}
      {show('connections') && (
        <WidgetWindow
          id="connections"
          title="Connections"
          count={links.length}
          summary={linksText}
          alert={linksText !== ''}
        >
          <ConnectionsSection
            solarSystemId={id}
            connections={state.connections}
            universe={universe}
            can={can}
            connectionCan={connectionCan}
            managesSource={managesSource}
            store={store}
            onSelectSystem={onSelectSystem}
          />
        </WidgetWindow>
      )}
      {show('history') && (
        <HistorySection
          key={`history:${id}`}
          mapId={mapId}
          solarSystemId={id}
          universe={universe}
          can={can}
        />
      )}
      {plugins
        .filter((entry) => show(pluginWidgetId(entry)))
        .map((entry) => (
          <WidgetWindow key={entry.key} id={pluginWidgetId(entry)} title={entry.title}>
            <div className={styles.plugin}>
              <SlotItem entry={entry} props={{ mapId }} />
            </div>
          </WidgetWindow>
        ))}
    </>
  );
}

/**
 * Kills: the killmails, with the viewer's choices (this system or the whole map, holes only,
 * 4/12/24 h). The system's numbers (kills per hour and day, who kills here) are in System info.
 */
function KillsWidget({
  mapId,
  solarSystemId,
  name,
  universe,
}: {
  mapId: string;
  solarSystemId: number;
  name: string;
  universe: Map<number, UniverseSystemDto>;
}) {
  const [settings, update] = useKillsSettings(mapId);
  const kills = useKillList(mapId, solarSystemId, settings);
  return (
    <WidgetWindow
      id="kills"
      title="Kills"
      count={kills.kills.data ? kills.list.length : undefined}
      summary={`${settings.hours}h${settings.scope === 'all' ? ', map' : ''}`}
      alert={kills.list.length > 0}
      actions={
        <KillsSettingsMenu
          settings={settings}
          update={update}
          solarSystemId={solarSystemId}
          systemName={name}
        />
      }
    >
      <KillsSection mapId={mapId} solarSystemId={solarSystemId} settings={settings} universe={universe} />
    </WidgetWindow>
  );
}
