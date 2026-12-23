'use client';

import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { useReactFlow } from '@xyflow/react';
import {
  POCHVEN_MAP,
  mayPing,
  pingPlace,
  SYSTEM_NODE_CENTRE,
  SYSTEM_PLACEMENT,
  type ConnectionDto,
  type LinkedMapDto,
  type MapDto,
  type MapSummaryDto,
  type PlaceMap,
  type StreamSnapshotDto,
  type UniverseSystemDto,
} from '@darkbeacon/shared';
import { AlertTriangle, Eye, Import, PanelRight, Plus, Radio, Waypoints } from 'lucide-react';
import Link from 'next/link';
import { ContextMenu, type MenuItem } from '../components/ContextMenu';
import { useOnlineCharacterIds } from '../lib/characters';
import { chainPresenceHint, useChainPresence } from '../lib/chain-presence';
import { useMapPresence } from '../lib/presence';
import { useMaps } from '../lib/maps';
import { mapPermissions } from '../lib/roles';
import { useMe } from '../lib/session';
import { track } from '../lib/telemetry';
import { useUniverseSystems } from '../lib/universe';
import { useMapSettings } from '../lib/useMapSettings';
import { usePageView } from '../lib/useTelemetry';
import { PinnedSystemsBar } from '../map/routes/PinnedSystemsBar';
import { useSystemMarks } from '../jump/marks';
import { AddSystemSearch, type OnMapEntry } from '../map/AddSystemSearch';
import { OnlyTrackedGate, untrackedOf } from '../map/OnlyTrackedGate';
import { useMapIntel as useSystemIntel, useSetStanding, useStandingsQuery } from '../lib/intel';
import { MapCanvas, type FocusRequest, type MenuTarget } from '../map/MapCanvas';
import { useMapCharacters } from '../map/characters/useMapCharacters';
import type { HolderStanding } from '../map/menus/intel';
import { connectionMenu, paneMenu, statusOptions, systemMenu } from '../map/menus';
import { selectionMenu } from '../map/menus/selection';
import { keptText, planRemoval } from '../map/selection/removal';
import { count } from '../map/undo/labels';
import type { CanvasSelection } from '../map/MapCanvas';
import { useHubMenu } from '../map/routes/api';
import { ConnectionSidebar } from '../map/connection/ConnectionSidebar';
import { useConnectionIntel, useLivePassages, useMapIntel } from '../map/connection/data';
import { LogJumpDialog } from '../map/connection/LogJumpDialog';
import { RollingCalculator } from '../map/connection/RollingCalculator';
import type { ConnectionTraffic } from '../map/ConnectionEdge';
import { systemDisplayName } from '../map/SystemNode';
import { homeSystem } from '../map/mapState';
import { useBookmarkLabels } from '../map/useBookmarkLabels';
import { mapPopups } from '../map/mapPopups';
import { useMapPreferences } from '../map/useMapPreferences';
import { useMapStore } from '../map/useMapStore';
import { useUndoShortcut } from '../map/undo/useUndoShortcut';
import { useSignatureUndoBridge } from '../map/undo/signatureBridge';
import { useSystemsClipboard } from '../map/clipboard/useSystemsClipboard';
import { useCanvasPrefs } from '../map/canvas/prefs';
import { TidyChainDialog } from '../map/TidyChainDialog';
import { useLinkedMaps } from '../map/linked/api';
import { LinkedMapPreview } from '../map/linked/LinkedMapPreview';
import { usePingCommands, usePings } from '../map/pings/api';
import { AlertButton, type AlertSystem } from '../map/alerts/AlertComposer';
import { usePickSystem } from '../map/alerts/PickSystem';
import { useShowPlaceMap } from '../map/alerts/pingPlaces';
import { PingBanners } from '../map/alerts/PingBanners';
import { CENTRE_SYSTEM_EVENT, openAlertComposer, useIsFc } from '../map/alerts/api';
import { EditSystemDialog } from '../map/widgets/EditSystemDialog';
import { PresenceActivityContext } from '../map/presence/activity';
import { MapWidgets, type WidgetCover } from '../map/widgets/MapWidgets';
import type { PasteChoices } from '../map/widgets/PasteWhere';
import { usePhone } from '../map/widgets/storage';
import { useWidgetsLayout } from '../map/widgets/useWidgetsLayout';
import { useMotd } from '../map/widgets/MotdWidget';
import { WidgetsMenu } from '../map/widgets/WidgetsMenu';
import { widgetMenuItems, widgetSwitches } from '../map/widgets/widgetSwitches';
import { useViews } from '../map/views/useViews';
import { QuickViewButtons, useViewMenu } from '../map/views/ViewSwitcher';
import { SignatureLayer } from '../map/signatures/SignatureLayer';
import {
  filterableSources,
  lockedHere,
  lockView,
  permissionsFor,
  sourceManager,
  withoutSources,
} from '../map/sharing/chain';
import { ProvenanceLine, provenanceText } from '../map/sharing/ProvenanceLine';
import { SourceFilter, useHiddenSources } from '../map/sharing/SourceFilter';
import { useSlot } from '../plugins/PluginSlot';
import { provideMapCounts } from '../lib/support';
import { Badge, Button, EmptyState, IconButton, Spinner, useToast } from '../ui';
import { MapToolDialogs } from '../map/MapToolDialogs';
import { IntelChannelsSheet } from '../map/chat/IntelChannelsSheet';
import { useChatReports, useFreshReports } from '../map/chat/reports';
import { pingFrom, useChatReader } from '../map/chat/useChatReader';
import { usePingNow } from '../map/alerts/usePingNow';
import { ChecksDialog } from '../map/checks/ChecksDialog';
import { siteMarks } from '../map/checks/sitesTag';
import { useSiteChecks } from '../map/checks/useSiteChecks';
import { MapNotice } from '../map/MapNotice';
import styles from './MapPage.module.css';

interface OpenMenu {
  target: MenuTarget;
  x: number;
  y: number;
}

type ConnectionDialog = { kind: 'log' | 'roll'; connectionId: string };

/** The rolling planner with the connection's intel (fetched, or shared with the open sidebar). */
function RollDialog({
  mapId,
  connectionId,
  merged,
  rolling,
  onRolling,
  onClose,
}: {
  mapId: string;
  connectionId: string;
  merged: boolean;
  rolling: boolean;
  onRolling?(rolling: boolean): void;
  onClose(): void;
}) {
  const intel = useConnectionIntel(mapId, connectionId, merged);
  return (
    <RollingCalculator
      open
      onOpenChange={(open) => !open && onClose()}
      mapId={mapId}
      connectionId={connectionId}
      intel={intel.data}
      rolling={rolling}
      {...(onRolling ? { onRolling } : {})}
    />
  );
}

function LogDialog({
  mapId,
  connection,
  names,
  merged,
  onClose,
}: {
  mapId: string;
  connection: ConnectionDto;
  names: { source: string; target: string };
  merged: boolean;
  onClose(): void;
}) {
  const intel = useConnectionIntel(mapId, connection.id, merged);
  return (
    <LogJumpDialog
      open
      onOpenChange={(open) => !open && onClose()}
      mapId={mapId}
      connection={connection}
      names={names}
      maxJumpMass={intel.data?.maxJumpMass ?? null}
    />
  );
}

/** The live map: canvas, search, the widgets, the connection panel, context menus. Browser only (React Flow). */
export function MapView({
  map,
  role,
  snapshot,
}: {
  map: MapDto;
  role: MapSummaryDto['role'];
  snapshot?: StreamSnapshotDto;
}) {
  // Undo labels name systems; the names arrive with the universe data, read when a label is made.
  const nameRef = useRef<(id: number) => string>(String);
  const store = useMapStore(map.id, snapshot, { nameOf: (id) => nameRef.current(id) });
  // On a map that merges others, a viewer may hide some of them (only in this browser).
  const sourceFilter = useHiddenSources(map.id);
  const state = useMemo(
    () => withoutSources(store.state, sourceFilter.hidden),
    [store.state, sourceFilter.hidden],
  );
  // A support ticket may include how big this map is (opt-in, counts only).
  const countsRef = useRef(state);
  useEffect(() => {
    countsRef.current = state;
  }, [state]);
  useEffect(() => {
    provideMapCounts(() => ({
      systems: countsRef.current.systems.size,
      connections: countsRef.current.connections.size,
      signatures: countsRef.current.signatures.size,
    }));
    return () => provideMapCounts(null);
  }, []);
  const me = useMe();
  const rf = useReactFlow();
  // Who else is here: cursors on the canvas.
  const presence = useMapPresence(`map:${map.id}`);
  const settings = useMapSettings();
  const toast = useToast();
  const can = mapPermissions(role);
  // The map's "only tracked characters" option: it opens once all of mine are tracked here.
  const untracked = untrackedOf(map, can, me.data?.characters ?? [], new Set(store.state.characters.keys()));
  // Only characters in game can have a route set: the route menus offer just those.
  const onlineCharacterIds = useOnlineCharacterIds(store.state.characters, !!me.data);
  const [selected, setSelected] = useState<number | null>(null);
  // A clicked connection takes the sidebar instead of a system.
  const [selectedConnection, setSelectedConnection] = useState<string | null>(null);
  const [connectionDialog, setConnectionDialog] = useState<ConnectionDialog | null>(null);
  const merged = !!state.sources;
  // A lock a merged map holds is lifted there by its managers: the viewer's roles on their maps.
  const myMaps = useMaps({ enabled: merged });
  const managesSource = useMemo(
    () => sourceManager(state.sources, myMaps.data),
    [state.sources, myMaps.data],
  );
  // The rolling planner marks its connection as rolling where the viewer may change it.
  const rollTarget =
    connectionDialog?.kind === 'roll' ? state.connections.get(connectionDialog.connectionId) : undefined;
  const rollCan = rollTarget ? permissionsFor(can, rollTarget.provenance) : null;
  const rollEditable =
    !!rollTarget &&
    !!rollCan?.edit &&
    rollTarget.type === 'wormhole' &&
    lockView(rollTarget, rollCan.manage, managesSource).canOverride;
  useLivePassages(map.id);
  const intel = useMapIntel(map.id);
  // What the viewer looks for here (site checks), counted from their home over the map as shown.
  const siteChecks = useSiteChecks({ mapId: map.id, state, intel: intel.data });
  // Their results: the Sites tag on the systems that have the sites.
  const siteTags = useMemo(() => siteMarks(siteChecks.results), [siteChecks.results]);
  const traffic = useMemo(
    () =>
      new Map<string, ConnectionTraffic>(
        (intel.data ?? []).map((c) => [c.connectionId, { passages: c.mass.passages, passed: c.mass.passed }]),
      ),
    [intel.data],
  );
  // The connection panel belongs to a selected connection: shown with each newly selected one;
  // the top bar's toggle hides it while the selection stays.
  const [panel, setPanel] = useState(true);
  const [tidying, setTidying] = useState(false);
  const [cover, setCover] = useState({ right: 0, bottom: 0 });
  const onCover = useCallback(
    (next: { right: number; bottom: number }) =>
      setCover((c) => (c.right === next.right && c.bottom === next.bottom ? c : next)),
    [],
  );
  // The widgets: always over the map, showing the selected system (Wanderer's windows).
  const widgets = useWidgetsLayout();
  // The map's message of the day: shown on entering the map, whatever is selected.
  const motd = useMotd(map.id, (store.state.map ?? map).motd, can.manage);
  const [widgetsShown, setWidgetsShown] = useState(true);
  const showWidgets = useCallback(() => setWidgetsShown(true), [setWidgetsShown]);
  const [widgetCover, setWidgetCover] = useState<WidgetCover>({
    left: 0,
    right: 0,
    rightBottom: 0,
    bottom: 0,
    measured: false,
  });
  const onWidgetCover = useCallback(
    (next: WidgetCover) =>
      setWidgetCover((c) =>
        (Object.keys(next) as Array<keyof WidgetCover>).every((k) => c[k] === next[k]) ? c : next,
      ),
    [],
  );
  // Edit system: the context menu's Edit…, a double-click on a system, System info's pencil.
  const [editing, setEditing] = useState<number | null>(null);
  const phone = usePhone();
  usePageView('map');
  useEffect(() => {
    if (widgetsShown && selected !== null) track('panel_opened', { panel: 'system' });
  }, [widgetsShown, selected]);
  useEffect(() => {
    if (panel && selectedConnection !== null) track('panel_opened', { panel: 'connections' });
  }, [panel, selectedConnection]);
  const [menu, setMenu] = useState<OpenMenu | null>(null);
  const [addAt, setAddAt] = useState<{ x: number; y: number } | null>(null);
  const [focus, setFocus] = useState({ search: 0 });
  const [focusNode, setFocusNode] = useState<FocusRequest | null>(null);
  const systemPlugins = useSlot('systemContextMenu', map.id);
  const connectionPlugins = useSlot('connectionContextMenu', map.id);
  const widgetPlugins = useSlot('widget', map.id);
  // Every widget's switch, for the layout menu, the map's right-click menu and each window's menu.
  const switches = widgetSwitches({
    controller: widgets,
    plugins: widgetPlugins,
    shown: widgetsShown,
    onShownChange: setWidgetsShown,
    motd,
  });
  const hubMenu = useHubMenu(map.id, can.edit, toast);
  // Pinned systems (Turnur...): chips in the top bar, jumps under every exit.
  const systemMarks = useSystemMarks();
  // Saved views: quick slots 1, 2, 3 and the Views menu, where the tracking button was.
  const views = useViews({
    mapId: map.id,
    views: (store.state.map ?? map).views,
    canPublish: can.manage,
    widgets,
    onApplied: showWidgets,
  });
  // Save the widgets into the view in use, right from the widgets menu.
  const activeView = views.slots.find((s) => s.slot === views.active)?.view;
  const activeViewSave = activeView
    ? {
        view: activeView.name,
        changed: views.modified,
        onSave: () =>
          void views.saveActive().then(
            () => toast({ title: `${activeView.name} saved`, tone: 'success', duration: 2000 }),
            () => toast({ title: 'The view did not change', tone: 'danger' }),
          ),
      }
    : undefined;
  // The views live in the layout menu with the widgets.
  const viewMenu = useViewMenu(views);
  // My characters on this map (from the avatar menu), follow mode; Tracking opens from there.
  const characters = useMapCharacters({
    map,
    can,
    state: store.state,
    select: (id) => select(id, true),
    openTracking: () => settings.show('tracking'),
    buttonClassName: styles.toolButton,
  });

  // Tags (`labels` in the data) and Labels (WH1...) of the map.
  const labels = (state.map ?? map).labels;
  const shownMap = state.map ?? map;
  // Who may ping: every member unless the map's admins keep it (or strategic pings) for more.
  // An FC of the map pings from member up (unless the map keeps pings for admins only).
  const isFc = useIsFc(map.id);
  // The admin view is read-only: no pings (the server refuses them too).
  const canPing = !map.adminView && mayPing(role, shownMap.settings.pings, 'peacetime', isFc);
  const canStrategic = !map.adminView && mayPing(role, shownMap.settings.pings, 'strategic', isFc);
  // In-game intel channels: what they said, and reading them from this computer's chat logs.
  const reports = useChatReports(map.id, map.kind === 'hub');
  const freshReports = useFreshReports(reports);
  const { send: pingNow } = usePingNow(map.id);
  const myNames = useMemo(() => me.data?.characters.map((c) => c.name) ?? [], [me.data]);
  const chatReader = useChatReader({
    mapId: map.id,
    enabled: can.edit,
    myNames,
    canPing,
    onPing: (ping, author) =>
      pingNow(pingFrom(ping, author, isFc), {
        onError: (description) => toast({ title: 'The ping did not go out', description, tone: 'danger' }),
      }),
  });
  const systemLabels = useMemo(() => shownMap.systemLabels ?? [], [shownMap]);
  const ids = useMemo(() => [...state.systems.keys()], [state.systems]);
  const universe = useUniverseSystems(ids);
  // When systems were last in the chain from home: System info and the search say it. The whole
  // chain counts, also the parts of maps this viewer hides here.
  const chainPresence = useChainPresence(map.id, store.state.systems, store.state.connections);
  const chainHint = useCallback(
    (solarSystemId: number) => chainPresenceHint(chainPresence(solarSystemId)),
    [chainPresence],
  );
  // While Edit system is open the others see "editing J014348" (named on their side) and the
  // system outlined.
  const reportActivity = presence.publish.activity;
  useEffect(() => {
    if (editing === null) return;
    reportActivity.begin('edit-system', { verb: 'editing', target: { kind: 'system', id: String(editing) } });
    return () => reportActivity.end('edit-system');
  }, [reportActivity, editing]);
  const onMap = useMemo(() => new Set(ids), [ids]);
  const system = selected !== null ? state.systems.get(selected) : undefined;
  // The widgets never go away: with nothing selected they show home.
  const home = useMemo(
    () => homeSystem(state.systems, state.connections),
    [state.systems, state.connections],
  );
  const widgetSystem = system ?? home;
  const connection = selectedConnection !== null ? state.connections.get(selectedConnection) : undefined;
  const endName = (id: number) => {
    const sys = state.systems.get(id);
    return sys ? systemDisplayName(sys, universe.get(id)) : (universe.get(id)?.name ?? 'Unknown system');
  };
  useEffect(() => {
    nameRef.current = endName;
  });
  // The search finds systems on the map by their other names, Labels and Tags too.
  const searchEntries = useMemo((): OnMapEntry[] => {
    const labelName = new Map(systemLabels.map((l) => [l.id, l.name]));
    const tagName = new Map(labels.map((t) => [t.id, t.name]));
    return [...state.systems.values()].map((s) => {
      const info = universe.get(s.solarSystemId);
      const aliases: Array<{ text: string; what: string }> = [];
      const name = systemDisplayName(s, info);
      if (info && name !== info.name) aliases.push({ text: info.name, what: 'real name' });
      if (s.temporaryName) aliases.push({ text: s.temporaryName, what: 'temp name' });
      if (s.tag) aliases.push({ text: s.tag, what: 'tag' });
      if (s.customLabel) aliases.push({ text: s.customLabel, what: 'label' });
      for (const id of s.systemLabelIds) {
        const name = labelName.get(id);
        if (name) aliases.push({ text: name, what: 'label' });
      }
      for (const id of s.labelIds) {
        const name = tagName.get(id);
        if (name) aliases.push({ text: name, what: 'tag' });
      }
      return { id: s.solarSystemId, name, info, aliases };
    });
  }, [state.systems, universe, systemLabels, labels]);
  // Undo reverts this map's own history; a map that merges others writes to its sources'.
  const canUndo = can.edit && map.kind !== 'composite';
  const undo = useUndoShortcut(store.undo, toast, canUndo);
  // One stack for Ctrl+Z: removed signatures join it while they can be put back.
  useSignatureUndoBridge(map.id, store, endName);

  const closeMenu = useCallback(() => setMenu(null), []);
  const panelCover = connection && !system && panel ? cover : { right: 0, bottom: 0 };
  // On phones the connection's sheet takes the bottom; the widgets' dock steps aside meanwhile.
  const widgetsOn = widgetsShown && !(phone && connection && !system && panel);
  const covered = {
    right: panelCover.right,
    bottom: Math.max(panelCover.bottom, widgetsOn ? widgetCover.bottom : 0),
  };
  // The canvas also keeps the chain clear of the widget windows, on the right and on the left.
  const canvasCover = {
    left: widgetsOn ? widgetCover.left : 0,
    right: Math.max(covered.right, widgetsOn ? widgetCover.right : 0),
    // Views wait for the windows to be measured, so the map opens centred on what they leave free.
    ready: !widgetsOn || widgetCover.measured,
    // The column reaches this far down; a panel on the right covers the whole height.
    rightBottom: covered.right > 0 || !widgetsOn ? Infinity : widgetCover.rightBottom,
    bottom: covered.bottom,
  };

  const select = (solarSystemId: number, center = false) => {
    setSelectedConnection(null);
    setSelected(solarSystemId);
    setPanel(true);
    setFocusNode((f) => ({ id: solarSystemId, center, n: (f?.n ?? 0) + 1 }));
  };

  // System intel for the system menu: who holds a system and how the viewer stands towards it.
  const systemIntel = useSystemIntel(map.id);
  const standings = useStandingsQuery();
  const setStanding = useSetStanding();
  const holderOf = (solarSystemId: number): { holder?: HolderStanding } => {
    const sov = systemIntel.systems.get(solarSystemId)?.sovereignty;
    if (sov?.kind !== 'alliance' || !standings.data) return {};
    const id = sov.holder.id;
    return {
      holder: {
        holder: sov.holder,
        standing: standings.data.standings.find((s) => s.id === id)?.standing ?? null,
        overridden: standings.data.overrides.includes(id),
        set: (standing) =>
          void setStanding(id, standing).catch(() =>
            toast({ title: 'Standing did not change', tone: 'danger' }),
          ),
      },
    };
  };

  const deselect = () => {
    setSelectedConnection(null);
    setFocusNode((f) => ({ id: null, center: false, n: (f?.n ?? 0) + 1 }));
  };

  // A right click only opens the menu: it does not select the system or open the panel.
  const openMenu = (target: MenuTarget, x: number, y: number) => setMenu({ target, x, y });

  // "Also on <map>": the other maps the system is on, asked when its menu opens.
  const linked = useLinkedMaps(
    map.id,
    menu?.target.kind === 'system' && map.kind !== 'composite' ? menu.target.solarSystemId : null,
  );
  const [preview, setPreview] = useState<{ linked: LinkedMapDto; solarSystemId: number } | null>(null);

  const prefs = useCanvasPrefs();
  const myAccount = me.data?.account.id;
  const myCharacters = useMemo(() => new Set(me.data?.characters.map((c) => c.id)), [me.data]);
  // Rallies are gone from the screen (pings replace them); one the API or a Wanderer import still
  // keeps holds its system on the map, so its menu offers to cancel it.
  const { pings, pinged } = usePings(map.id);
  const pingCommands = usePingCommands(map.id, toast);
  // Who may alert the map picks among its systems by the names the map shows, sends the real one.
  const alertSystems = useMemo(
    (): AlertSystem[] =>
      [...state.systems.values()]
        .filter((s) => s.visible)
        .map((s) => ({
          solarSystemId: s.solarSystemId,
          label: systemDisplayName(s, universe.get(s.solarSystemId)),
          name: universe.get(s.solarSystemId)?.name ?? String(s.solarSystemId),
        }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    [state.systems, universe],
  );

  // The bell's Formup of a ping on this map centres it on that system.
  const onCentre = useEffectEvent((e: Event) => {
    const { mapId, solarSystemId } = (e as CustomEvent<{ mapId: string; solarSystemId: number }>).detail;
    if (mapId === map.id && state.systems.has(solarSystemId)) select(solarSystemId, true);
  });
  useEffect(() => {
    window.addEventListener(CENTRE_SYSTEM_EVENT, onCentre);
    return () => window.removeEventListener(CENTRE_SYSTEM_EVENT, onCentre);
  }, []);

  // Pings name their place with the way from home, in the labels the map shows (the bell too).
  const { preferences: mapPreferences } = useMapPreferences(map.id);
  const bookmarkLabels = useBookmarkLabels({ state, universe, systemLabels, preferences: mapPreferences });
  const placeMap = useMemo(
    (): PlaceMap => ({
      systems: [...state.systems.values()],
      connections: [...state.connections.values()],
      systemLabels,
      nameOf: (id) => universe.get(id)?.name,
      bookmarkOf: (id) => bookmarkLabels.get(id),
    }),
    [state.systems, state.connections, systemLabels, universe, bookmarkLabels],
  );
  useShowPlaceMap(map.id, placeMap);

  // A ping's system picked with a click on the map (the composer steps aside meanwhile).
  const {
    start: startPick,
    picking,
    attach: attachPick,
    bar: pickBar,
  } = usePickSystem(alertSystems, searchEntries);

  // Nothing selected shows home; while the viewer's characters are online elsewhere on the map, a
  // paste asks whether it is for home or for where they are.
  const pasteChoices = useMemo((): PasteChoices | null => {
    if (system || !home) return null;
    const here = new Set<number>();
    for (const c of state.characters.values()) {
      if (!c.online || c.solarSystemId === null || c.solarSystemId === home.solarSystemId) continue;
      if (!(c.accountId === myAccount || myCharacters.has(c.characterId))) continue;
      if (state.systems.get(c.solarSystemId)?.visible) here.add(c.solarSystemId);
    }
    if (here.size === 0) return null;
    const choice = (id: number) => ({ solarSystemId: id, label: pingPlace(id, placeMap) });
    return { home: choice(home.solarSystemId), here: [...here].map(choice) };
  }, [system, home, state.characters, state.systems, myAccount, myCharacters, placeMap]);

  // "Select the system you jump into": a jump of one of the viewer's characters selects where it lands.
  const lastSeen = useRef(new Map<number, number | null>());
  useEffect(() => {
    const seen = lastSeen.current;
    for (const c of state.characters.values()) {
      if (!(c.accountId === myAccount || myCharacters.has(c.characterId))) continue;
      const before = seen.get(c.characterId);
      seen.set(c.characterId, c.solarSystemId);
      if (
        prefs.selectJumped &&
        before !== undefined &&
        c.solarSystemId !== null &&
        before !== c.solarSystemId &&
        state.systems.has(c.solarSystemId)
      )
        select(c.solarSystemId, true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when characters move
  }, [state.characters, prefs.selectJumped, myAccount, myCharacters]);

  /** Delete on a selection, or "Remove" in its menu: what may go goes, in one gesture. */
  const removeSelection = (selected: CanvasSelection) => {
    const plan = planRemoval(selected, state, can, pinged);
    const kept = keptText(plan, endName);
    const label =
      plan.systems.length === 1 && plan.connections.length === 0
        ? `Removed ${endName(plan.systems[0]!)}`
        : plan.systems.length === 0
          ? `Removed ${count(plan.connections.length, 'connection')}`
          : `Removed ${count(plan.systems.length, 'system')}`;
    if (plan.systems.length + plan.connections.length > 0) {
      if (map.kind === 'composite')
        // A merged map writes through to its sources one change at a time.
        void store.gesture(label, (g) =>
          Promise.all([
            ...plan.connections.map((id) => store.removeConnection(id, {}, g)),
            ...plan.systems.map((id) => store.removeSystem(id, g)),
          ]),
        );
      else void store.removeMany({ systems: plan.systems, connections: plan.connections }, label);
      if (plan.systems.includes(selected.systems[0] ?? -1)) deselect();
    }
    if (kept)
      toast({
        title: plan.systems.length + plan.connections.length > 0 ? 'Some of it stays' : 'Nothing removed',
        description: kept,
        tone: 'warning',
      });
  };

  /** Applies one change to every system of a selection, as one gesture. */
  const updateSelection = (
    ids: readonly number[],
    patchOf: (
      system: NonNullable<ReturnType<typeof state.systems.get>>,
    ) => Parameters<typeof store.updateSystem>[1] | null,
    label: string,
  ) => {
    const patches = ids.flatMap((id) => {
      const sys = state.systems.get(id);
      const patch = sys ? patchOf(sys) : null;
      return patch ? [{ solarSystemId: id, patch }] : [];
    });
    if (map.kind === 'composite')
      void store.gesture(label, (g) =>
        Promise.all(patches.map((p) => store.updateSystem(p.solarSystemId, p.patch, g))),
      );
    else void store.updateMany(patches, label);
  };

  // Copy and paste of systems: at the pointer, else the middle of the visible canvas.
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const clipboard = useSystemsClipboard({
    map: state.map ?? map,
    role,
    state,
    systemLabels,
    tags: labels,
    store,
    toast,
    editable: map.kind !== 'composite',
    selected: () =>
      rf
        .getNodes()
        .filter((n) => n.selected)
        .map((n) => Number(n.id)),
    // At the pointer, else next to the selected system, else in the middle of the screen.
    pasteAt: () =>
      pointer.current ??
      (system ? { x: system.position.x + SYSTEM_PLACEMENT.x, y: system.position.y } : viewCentre()),
  });
  const copySelection = (ids: readonly number[]) => clipboard.copy(ids);

  // Built on every render, so toggles in an open menu show the current state.
  const menuContent = ((): { title?: string; note?: string; items: MenuItem[] } | null => {
    if (!menu) return null;
    const { target } = menu;
    if (target.kind === 'system') {
      const sys = state.systems.get(target.solarSystemId);
      if (!sys) return null;
      const name = systemDisplayName(sys, universe.get(sys.solarSystemId));
      return {
        title: name,
        items: systemMenu({
          mapId: map.id,
          system: sys,
          name,
          labels,
          systemLabels,
          can: permissionsFor(can, sys.provenance, map.kind === 'composite'),
          managesSource,
          store,
          onEdit: () => setEditing(sys.solarSystemId),
          plugins: systemPlugins,
          characters: me.data?.characters,
          onlineCharacterIds,
          notify: toast,
          onManageLabels: () => settings.show('labels'),
          routes: {
            ...hubMenu,
            pins: { has: systemMarks.isRoutePinned, toggle: systemMarks.togglePinnedRoute },
          },
          onManageTags: () => settings.show('tags'),
          ...holderOf(sys.solarSystemId),
          info: universe.get(sys.solarSystemId),
          dotlan: prefs.dotlan,
          linked: {
            maps: linked.data,
            open: (other) => setPreview({ linked: other, solarSystemId: sys.solarSystemId }),
          },
          ping: {
            canPing,
            onPing: () => openAlertComposer({ solarSystemId: sys.solarSystemId }),
            ...(map.kind === 'composite'
              ? {}
              : {
                  rally: pings.find((p) => p.solarSystemId === sys.solarSystemId),
                  onCancelRally: (pingId: string) => void pingCommands.cancel(pingId),
                }),
          },
        }),
      };
    }
    if (target.kind === 'selection') {
      const systems = target.selection.systems.flatMap((id) => state.systems.get(id) ?? []);
      if (systems.length === 0) return null;
      const ids = systems.map((s) => s.solarSystemId);
      const n = count(systems.length, 'system');
      const plan = planRemoval(target.selection, state, can, pinged);
      return {
        title: target.selection.connections.length
          ? `${n}, ${count(target.selection.connections.length, 'connection')}`
          : n,
        items: selectionMenu({
          systems,
          connections: plan.connections.length,
          can: map.kind === 'composite' ? { ...can, manage: false } : can,
          statusOptions,
          systemLabels,
          tags: labels,
          removable: plan.systems.length,
          onStatus: (status) =>
            updateSelection(
              ids,
              (s) => (s.status === status ? null : { status }),
              `Changed the status of ${n}`,
            ),
          onLabel: (labelId, on) =>
            updateSelection(
              ids,
              (s) =>
                s.systemLabelIds.includes(labelId) === on
                  ? null
                  : {
                      systemLabelIds: on
                        ? [...s.systemLabelIds, labelId]
                        : s.systemLabelIds.filter((l) => l !== labelId),
                    },
              `Changed the labels of ${n}`,
            ),
          onTag: (tagId, on) =>
            updateSelection(
              ids,
              (s) =>
                s.labelIds.includes(tagId) === on
                  ? null
                  : { labelIds: on ? [...s.labelIds, tagId] : s.labelIds.filter((l) => l !== tagId) },
              `Changed the tags of ${n}`,
            ),
          onLock: (locked) =>
            updateSelection(
              ids,
              (s) => (lockedHere(s) === locked ? null : { locked }),
              `${locked ? 'Locked' : 'Unlocked'} ${n}`,
            ),
          ...(clipboard.canCopy ? { onCopy: () => copySelection(ids) } : {}),
          onRemove: () => removeSelection(target.selection),
        }),
      };
    }
    if (target.kind === 'connection') {
      const connection = state.connections.get(target.connectionId);
      if (!connection) return null;
      const end = (id: number) => {
        const sys = state.systems.get(id);
        return sys ? systemDisplayName(sys, universe.get(id)) : String(id);
      };
      return {
        title: `${end(connection.source)} ↔ ${end(connection.target)}`,
        // On a merged map: which maps hold it and whose change is the newest.
        ...(connection.provenance && state.sources
          ? { note: provenanceText(connection.provenance, state.sources) }
          : {}),
        items: connectionMenu({
          mapId: map.id,
          connection,
          names: { source: end(connection.source), target: end(connection.target) },
          can: permissionsFor(can, connection.provenance),
          managesSource,
          accountId: myAccount ?? null,
          store,
          plugins: connectionPlugins,
          onLogJump: () => setConnectionDialog({ kind: 'log', connectionId: connection.id }),
          onPlanRoll: () => setConnectionDialog({ kind: 'roll', connectionId: connection.id }),
        }),
      };
    }
    return {
      items: paneMenu({
        can,
        onAddSystem: () => {
          setAddAt(target.flow);
          setFocus((f) => ({ ...f, search: f.search + 1 }));
        },
        onFitChain: target.fitChain,
        onCenterOnMe: target.centerOnMe,
        undoLabel: canUndo ? store.undoLabel : null,
        onUndo: undo,
        ...(clipboard.canPaste ? { onPaste: () => void clipboard.pasteFromClipboard(target.flow) } : {}),
        ...(can.manage ? { onTidy: () => setTidying(true) } : {}),
        widgets: widgetMenuItems(switches),
        onSiteChecks: () => siteChecks.setOpen(true),
      }),
    };
  })();
  // The menu is the map's one popup while it is open: a hover card closes, none opens meanwhile.
  const menuShown = !!menu && !!menuContent && menuContent.items.length > 0;
  useLayoutEffect(() => {
    mapPopups.setMenu(menuShown);
    return () => {
      if (menuShown) mapPopups.setMenu(false);
    };
  }, [menuShown]);

  /** `here`: on a composite, kept on this map alone instead of the map new systems go to. */
  const addSystem = (picked: UniverseSystemDto, here = false) => {
    if (onMap.has(picked.id)) return select(picked.id, true);
    // The server places it by the map's rule: next to the selected system (the one it was found
    // from), else around the spot clicked or the middle of the screen.
    const point = addAt ?? (system ? null : viewCentre());
    setAddAt(null);
    void store.addSystem(picked.id, {
      ...(point
        ? { around: { x: point.x - SYSTEM_NODE_CENTRE.x, y: point.y - SYSTEM_NODE_CENTRE.y } }
        : { near: system!.solarSystemId }),
      ...(here ? { here: true } : {}),
    });
    select(picked.id);
  };

  /** The middle of the part of the canvas no window covers, in map coordinates. */
  const viewCentre = () => {
    const bounds = document.querySelector('.react-flow')?.getBoundingClientRect();
    if (!bounds) return { x: 0, y: 0 };
    return rf.screenToFlowPosition({
      x: bounds.left + canvasCover.left + (bounds.width - canvasCover.left - canvasCover.right) / 2,
      y: bounds.top + (bounds.height - covered.bottom) / 2,
    });
  };

  return (
    <PresenceActivityContext.Provider value={reportActivity}>
      <div
        ref={attachPick}
        className={styles.page}
        data-picking={picking || undefined}
        data-immersive
        style={
          {
            '--covered-right': `${covered.right}px`,
            // What the phone's floating dock covers, up to its top: it sits above the home
            // indicator (window.module.css, .dock), which the reported height leaves out.
            '--covered-bottom': covered.bottom
              ? `calc(${covered.bottom - 10}px + env(safe-area-inset-bottom, 0px) + 10px)`
              : '0px',
          } as CSSProperties
        }
      >
        <MapCanvas
          mapId={map.id}
          state={state}
          loaded={store.loaded}
          labels={labels}
          systemLabels={systemLabels}
          universe={universe}
          can={can}
          store={store}
          onSelect={(id) => {
            if (id !== null && id !== selected) setPanel(true);
            if (id !== null) setSelectedConnection(null);
            setSelected(id);
          }}
          onSelectConnection={(id) => {
            if (id === null) return setSelectedConnection(null);
            if (id !== selectedConnection) setPanel(true);
            setSelected(null);
            setSelectedConnection(id);
          }}
          traffic={traffic}
          focus={focusNode}
          onMenu={openMenu}
          onDeleteSelection={removeSelection}
          onPointerAt={(p) => {
            pointer.current = p;
          }}
          presence={presence}
          whole={map.kind === 'hub' && map.name === POCHVEN_MAP}
          coveredLeft={canvasCover.left}
          coveredRight={canvasCover.right}
          coveredRightBottom={canvasCover.rightBottom}
          coverReady={canvasCover.ready}
          onEditSystem={(id) => {
            const sys = state.systems.get(id);
            if (sys && permissionsFor(can, sys.provenance, map.kind === 'composite').edit) setEditing(id);
          }}
          coveredBottom={covered.bottom}
          siteMarks={siteTags}
          reports={freshReports}
        />

        <div className={styles.topbar}>
          <AddSystemSearch
            onMap={onMap}
            onPick={(picked) => addSystem(picked)}
            onPickHere={
              map.kind === 'composite' && can.edit ? (picked) => addSystem(picked, true) : undefined
            }
            hereLabel="Only on this map"
            entries={searchEntries}
            onFind={(id) => select(id, true)}
            chainHint={chainHint}
            canAdd={can.edit}
            focusToken={focus.search}
            placeholder={addAt ? 'Add a system at the pointer' : phone ? 'Search' : undefined}
            pins={{ has: systemMarks.isRoutePinned, toggle: systemMarks.togglePinnedRoute }}
          />
          <PinnedSystemsBar
            mapId={map.id}
            fromId={widgetSystem?.solarSystemId ?? null}
            onMap={onMap}
            onSelectSystem={(id) => select(id, true)}
            buttonClassName={styles.toolButton}
          />
          {/* An instance admin without an access rule here: the server shows the map read-only. */}
          {map.adminView && (
            <Badge
              variant="outline"
              icon={<Eye />}
              className={styles.adminView}
              title="Viewing as instance admin, read-only"
            >
              <span className={styles.adminViewText}>Viewing as instance admin, read-only</span>
            </Badge>
          )}
          {store.pendingCount > 0 && (
            <span className={styles.saving} role="status">
              <Spinner label="Saving" />
              Saving
            </span>
          )}
          <span className={styles.spacer} />
          <SourceFilter
            sources={filterableSources(store.state.sources)}
            hidden={sourceFilter.hidden}
            onToggle={sourceFilter.toggle}
            className={styles.toolButton}
          />
          {canPing && (
            <AlertButton
              mapId={map.id}
              mapName={shownMap.name}
              systems={alertSystems}
              selected={selected}
              canStrategic={canStrategic}
              isFc={isFc}
              pickSystem={startPick}
              className={styles.toolButton}
            />
          )}
          {characters.onMap}
          {/* Desktop: the quick views next to the layout menu; on a phone they are in it. */}
          {!phone && <QuickViewButtons views={views} className={styles.toolButton} />}
          <WidgetsMenu
            controller={widgets}
            switches={switches}
            save={activeViewSave}
            viewMenu={viewMenu}
            onMapView={() => settings.show('view')}
            className={styles.toolButton}
          />
          {viewMenu.dialogs}
          {connection && !system && (
            <IconButton
              variant="secondary"
              className={styles.toolButton}
              label={panel ? 'Hide connection panel' : 'Show connection panel'}
              aria-pressed={panel}
              icon={<PanelRight />}
              onClick={() => setPanel((p) => !p)}
            />
          )}
        </div>

        {store.loaded && state.systems.size === 0 && (
          <div className={styles.overlayCard}>
            <EmptyState
              icon={<Waypoints />}
              title="This map is empty"
              description={
                map.kind === 'composite'
                  ? 'It shows the maps shared with it, merged into one chain. Accept their offers under Sharing.'
                  : can.edit
                    ? 'Search for a system to start the chain, or track a character and the map follows as you jump.'
                    : 'Nobody has mapped anything here yet.'
              }
              actions={
                map.kind === 'composite'
                  ? can.admin && (
                      <Button variant="primary" onClick={() => settings.show('sharing')}>
                        Open Sharing
                      </Button>
                    )
                  : can.edit && (
                      <>
                        <Button
                          variant="primary"
                          icon={<Plus />}
                          onClick={() => setFocus((f) => ({ ...f, search: f.search + 1 }))}
                        >
                          Add a system
                        </Button>
                        <Button icon={<Radio />} onClick={() => settings.show('tracking')}>
                          Track a character
                        </Button>
                        {can.manage && (
                          <Button asChild icon={<Import />}>
                            <Link href={`/import?into=${encodeURIComponent(map.slug)}`}>
                              Import from Wanderer
                            </Link>
                          </Button>
                        )}
                      </>
                    )
              }
            />
          </div>
        )}
        {!store.loaded && (
          <div className={styles.center} role="status">
            <Spinner label="Loading systems" />
            <span>Loading systems</span>
          </div>
        )}
        {store.loaded && store.state.has.characters && untracked.length > 0 && (
          <OnlyTrackedGate map={map} can={can} untracked={untracked} />
        )}
        {store.streamError && (
          <div className={styles.streamError} role="alert">
            <AlertTriangle aria-hidden />
            {store.streamError}
          </div>
        )}

        {characters.panel}

        {pickBar}

        <PingBanners mapId={map.id} onSelectSystem={(id) => select(id, true)} />

        <MapWidgets
          mapId={map.id}
          system={widgetSystem}
          motd={motd}
          info={widgetSystem ? universe.get(widgetSystem.solarSystemId) : undefined}
          universe={universe}
          labels={labels}
          systemLabels={systemLabels}
          state={state}
          can={widgetSystem ? permissionsFor(can, widgetSystem.provenance, map.kind === 'composite') : can}
          canPing={canPing}
          connectionCan={(c) => permissionsFor(can, c.provenance)}
          managesSource={managesSource}
          store={store}
          myCharacters={me.data?.characters ?? []}
          onlineCharacterIds={onlineCharacterIds}
          plugins={widgetPlugins}
          controller={widgets}
          shown={widgetsOn}
          hider={switches.hider}
          onEdit={setEditing}
          {...(canPing ? { onPing: (id: number) => openAlertComposer({ solarSystemId: id }) } : {})}
          onSelectSystem={(id) => select(id, true)}
          onCover={onWidgetCover}
          note={
            widgetSystem && <ProvenanceLine provenance={widgetSystem.provenance} sources={state.sources} />
          }
          chainPresence={chainPresence}
          pasteChoices={pasteChoices}
        />

        <EditSystemDialog
          system={editing !== null ? state.systems.get(editing) : undefined}
          info={editing !== null ? universe.get(editing) : undefined}
          labels={labels}
          systemLabels={systemLabels}
          can={(() => {
            const sys = editing !== null ? state.systems.get(editing) : undefined;
            return sys ? permissionsFor(can, sys.provenance, map.kind === 'composite') : can;
          })()}
          managesSource={managesSource}
          store={store}
          onManageLabels={() => {
            setEditing(null);
            settings.show('labels');
          }}
          onManageTags={() => {
            setEditing(null);
            settings.show('tags');
          }}
          onClose={() => setEditing(null)}
        />

        <SignatureLayer mapId={map.id} state={state} universe={universe} store={store} canEdit={can.edit} />
        {connection && !system && (
          <ConnectionSidebar
            mapId={map.id}
            connection={connection}
            names={{ source: endName(connection.source), target: endName(connection.target) }}
            universe={universe}
            can={permissionsFor(can, connection.provenance)}
            store={store}
            merged={merged}
            open={panel}
            onClose={deselect}
            onSelectSystem={(id) => select(id, true)}
            onCover={onCover}
            onLogJump={() => setConnectionDialog({ kind: 'log', connectionId: connection.id })}
            onPlanRoll={() => setConnectionDialog({ kind: 'roll', connectionId: connection.id })}
            note={<ProvenanceLine provenance={connection.provenance} sources={state.sources} />}
          />
        )}

        {connectionDialog?.kind === 'roll' && (
          <RollDialog
            mapId={map.id}
            connectionId={connectionDialog.connectionId}
            merged={merged}
            rolling={state.connections.get(connectionDialog.connectionId)?.rolling === true}
            {...(rollEditable
              ? {
                  onRolling: (rolling: boolean) =>
                    void store.updateConnection(connectionDialog.connectionId, { rolling }),
                }
              : {})}
            onClose={() => setConnectionDialog(null)}
          />
        )}
        {connectionDialog?.kind === 'log' && state.connections.get(connectionDialog.connectionId) && (
          <LogDialog
            mapId={map.id}
            connection={state.connections.get(connectionDialog.connectionId)!}
            names={{
              source: endName(state.connections.get(connectionDialog.connectionId)!.source),
              target: endName(state.connections.get(connectionDialog.connectionId)!.target),
            }}
            merged={merged}
            onClose={() => setConnectionDialog(null)}
          />
        )}

        <MapToolDialogs mapId={map.id} can={can} onSelectSystem={(id) => select(id, true)} />
        <IntelChannelsSheet
          mapId={map.id}
          reports={reports}
          reader={chatReader}
          canSend={can.edit}
          canPing={canPing}
          onSelectSystem={(id) => select(id, true)}
        />
        <ChecksDialog
          checks={siteChecks}
          state={state}
          universe={universe}
          loaded={store.loaded}
          map={map}
          canAdmin={can.admin}
        />
        {tidying && (
          <TidyChainDialog mapId={map.id} open={tidying} onOpenChange={setTidying} nameOf={endName} />
        )}

        {preview && (
          <LinkedMapPreview
            linked={preview.linked}
            solarSystemId={preview.solarSystemId}
            onClose={() => setPreview(null)}
          />
        )}

        <MapNotice mapId={map.id} returnTo={`/m/${map.slug}`} />

        {menuShown && menu && menuContent && (
          <ContextMenu x={menu.x} y={menu.y} {...menuContent} onClose={closeMenu} />
        )}
      </div>
    </PresenceActivityContext.Provider>
  );
}
