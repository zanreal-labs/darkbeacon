'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  Background,
  BackgroundVariant,
  ConnectionMode,
  ReactFlow,
  SelectionMode,
  useEdgesState,
  useNodesState,
  useReactFlow,
  useStoreApi,
  type OnSelectionChangeParams,
  type Viewport,
} from '@xyflow/react';
import { useQueryClient } from '@tanstack/react-query';
import '@xyflow/react/dist/style.css';
import {
  type LabelDto,
  type PresencePeerDto,
  type SystemLabelDto,
  type UniverseSystemDto,
} from '@darkbeacon/shared';
import { holderStanding, useMapIntel, useRouteHubs, useStandings } from '../lib/intel';
import { useSharedSystems } from './linked/api';
import { bubbleSpots } from './signatures/bubbleSpots';
import { isKnownSpaceSystem, prefetchKnownStructures } from '../lib/known-structures';
import type { MapPermissions } from '../lib/roles';
import { useMe, useProviders } from '../lib/session';
import { track } from '../lib/telemetry';
import { useTheme } from '../theme/ThemeProvider';
import { useToast } from '../ui';
import { ConnectionEdge, type ConnectionEdgeType, type ConnectionTraffic } from './ConnectionEdge';
import type { PresencePublisher } from '../lib/presence';
import { CanvasMinimap } from './canvas/CanvasMinimap';
import { PresenceCursors } from './presence/PresenceCursors';
import { BACKGROUND_DOT_GAP, SNAP_GRID, useCanvasPrefs } from './canvas/prefs';
import { boundsOf, fitViewport, neighbourhood, type Point, type Rect } from './geometry';
import { MapControls } from './MapControls';
import { DEFAULT_ZOOM, FIT_MIN_ZOOM, mapTypeVars, PHONE_MIN_ZOOM } from './mapType';
import { homeSystem, type MapState } from './mapState';
import { exitChips } from './nodeFacts';
import { useViewerExits } from './routes/api';
import { StructuresPeek } from './StructuresPeek';
import { usePinnedWays } from './routes/pinnedWays';
import { SystemNode, systemDisplayName, type PinnedWay, type SystemNodeType } from './SystemNode';
import { exitSystems, withExit } from './exitTag';
import { useBookmarkLabels } from './useBookmarkLabels';
import { useMapPreferences } from './useMapPreferences';
import type { MapStore } from './useMapStore';
import styles from './MapCanvas.module.css';

const nodeTypes = { system: SystemNode };
const edgeTypes = { connection: ConnectionEdge };
const LONG_PRESS_MS = 500;
/** How long the pointer rests on a system before its structures are looked up. */
const HOVER_LOOKUP_MS = 400;
/** How long the stations peek stays after the pointer leaves its system (time to move onto it). */
const PEEK_LINGER_MS = 300;
const NO_WAYS: PinnedWay[] = [];
/** Systems added at once that are still looked up (more is an import). */
const ADDED_LOOKUPS = 3;

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 2;
const FIT_MAX_ZOOM = 1;
/** A map never opens closer than this, whatever view was saved: the chain comes first. */
const OPEN_MAX_ZOOM = 1.1;
/** How long the view rests before it is saved for this account. */
const SAVE_VIEW_AFTER_MS = 800;

const LEGEND_KEY = 'dbk-map-legend';

function readStored<T>(key: string, valid: (v: unknown) => v is T): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    const value: unknown = raw ? JSON.parse(raw) : null;
    return valid(value) ? value : null;
  } catch {
    return null;
  }
}

function writeStored(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage may be blocked; the map works without it.
  }
}

const isViewport = (v: Viewport | null): v is Viewport =>
  v !== null &&
  ['x', 'y', 'zoom'].every((k) => Number.isFinite(v[k as keyof Viewport])) &&
  v.zoom >= MIN_ZOOM;

/** Keys typed into a field are not shortcuts. */
function typing(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return !!el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));
}

/**
 * The system under where a connection being drawn was let go, by mouse or by finger: React Flow
 * links only on the small dots, so a drop on the rest of a system's box is found here.
 */
export function systemAtRelease(event: MouseEvent | TouchEvent, doc: Document = document): string | null {
  const point = 'changedTouches' in event ? event.changedTouches[0] : event;
  if (!point) return null;
  const node = doc.elementFromPoint(point.clientX, point.clientY)?.closest<HTMLElement>('.react-flow__node');
  return node?.dataset.id ?? null;
}

/**
 * Moves the selection to a node once it is rendered (it may still be on its way from the store);
 * `id: null` clears the selection.
 */
export interface FocusRequest {
  id: number | null;
  center: boolean;
  n: number;
}

/** What is selected on the canvas: systems and connections. */
export interface CanvasSelection {
  systems: number[];
  connections: string[];
}

export type MenuTarget =
  | { kind: 'system'; solarSystemId: number }
  | { kind: 'selection'; selection: CanvasSelection }
  | { kind: 'connection'; connectionId: string }
  | { kind: 'pane'; flow: { x: number; y: number }; fitChain(): void; centerOnMe(): void };

interface Props {
  mapId: string;
  state: MapState;
  loaded: boolean;
  /** The map's Tags (`labels` in the data). */
  labels: LabelDto[];
  /** The map's Labels (WH1...). */
  systemLabels: SystemLabelDto[];
  universe: Map<number, UniverseSystemDto>;
  can: MapPermissions;
  store: Pick<MapStore, 'moveSystems' | 'addConnection'>;
  onSelect(solarSystemId: number | null): void;
  /** A connection was clicked (selected) or let go. */
  onSelectConnection?(connectionId: string | null): void;
  /** Passages and mass used per connection, for the hover card. */
  traffic?: ReadonlyMap<string, ConnectionTraffic>;
  focus: FocusRequest | null;
  onMenu(target: MenuTarget, x: number, y: number): void;
  /** Pixels on the left covered by widget windows; views centre on what is left. */
  coveredLeft?: number;
  /** Pixels on the right covered by the widget panel; views keep systems out from under it. */
  coveredRight?: number;
  /** The covers are measured: the first view waits for it (true when nothing covers the map). */
  coverReady?: boolean;
  /** How far down from the top the right-hand cover reaches (the widgets' column); all the way by default. */
  coveredRightBottom?: number;
  /** A double-click on a system: Edit system. */
  onEditSystem?(solarSystemId: number): void;
  /** Pixels at the bottom covered by the widget sheet (phones). */
  coveredBottom?: number;
  /**
   * A view without an account (public links): nothing moves, connects or opens a menu, no
   * preferences are read or saved, and the opening view does not look for the viewer's character.
   */
  readOnly?: boolean;
  /** The public link a read-only view comes through: intel is read through it. */
  publicToken?: string;
  /** Delete or Backspace with something selected. */
  onDeleteSelection?(selection: CanvasSelection): void;
  /** Where the mouse points on the map (map coordinates); null when it leaves the canvas. */
  onPointerAt?(point: Point | null): void;
  /** Others on the map (their cursors are drawn) and where this tab shares its own. */
  presence?: { peers: readonly PresencePeerDto[]; publish: PresencePublisher };
  /** Read-only previews: systems and connections drawn as selected (the way in). */
  highlight?: { systems: ReadonlySet<number>; connections: ReadonlySet<string> };
  /** Read-only previews: the system the view opens on, instead of the whole chain. */
  openOn?: number;
  /**
   * A way to show (a site check's result): its systems and connections stand out, everything
   * else fades, and the view fits it once each time `key` changes.
   */
  path?: MapPath | null;
}

/** A way across the map to show, home first. */
export interface MapPath {
  key: string;
  systems: ReadonlySet<number>;
  connections: ReadonlySet<string>;
}

/**
 * Where the map opens: the viewer's last view of it, else the whole chain when it fits at the
 * readable zoom, else their own location, else home, else the system changed last, at that zoom.
 * The whole chain is never fitted on open on a desktop (chains get huge); "Fit chain" does that on
 * demand. A phone opens fitted to the chain down to its readable zoom (`PHONE_MIN_ZOOM`); a chain
 * too big for that shows the whole systems around home that fit (home being the system this returns
 * for a phone; a view saved on a desktop would land somewhere in the middle of the chain).
 */
export function openingFocus({
  mine,
  home,
  latest,
  phone = false,
}: {
  mine: number | null;
  home: number | null;
  latest: number | null;
  phone?: boolean;
}): number | null {
  return phone ? (home ?? mine ?? latest) : (mine ?? home ?? latest);
}

/** Canvases narrower than this are a phone's. */
const PHONE_WIDTH = 760;

/**
 * What a fitted view keeps clear on a phone: the controls row above, the map tools button and the
 * widget dock below (`coveredBottom`, the home indicator's inset on top of it).
 */
const phonePadding = (coveredBottom: number) => ({
  top: 64,
  right: 16,
  bottom: 72 + coveredBottom,
  left: 16,
});

export function MapCanvas({
  mapId,
  state,
  loaded,
  labels,
  systemLabels,
  universe,
  can,
  store,
  onSelect,
  onSelectConnection,
  traffic,
  focus,
  onMenu,
  coveredLeft = 0,
  coveredRight = 0,
  coverReady = true,
  coveredRightBottom = Infinity,
  onEditSystem,
  coveredBottom = 0,
  readOnly = false,
  publicToken,
  onDeleteSelection,
  onPointerAt,
  presence,
  highlight,
  openOn,
  path = null,
}: Props) {
  const { theme } = useTheme();
  const demo = useProviders({ enabled: !readOnly }).data?.demo ?? false;
  const toast = useToast();
  const me = useMe({ enabled: !readOnly });
  const {
    preferences,
    settled,
    update: updatePreferences,
  } = useMapPreferences(mapId, { enabled: !readOnly });
  const editable = can.edit && !readOnly;
  // Public views draw the defaults: a visitor's browser settings are not asked for.
  const ownPrefs = useCanvasPrefs();
  const prefs = readOnly ? { ...ownPrefs, minimap: 'off' as const, dragSelects: false } : ownPrefs;
  // A right drag pans in the drag-to-select mode; its release must not open the pane menu.
  const rightDrag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const rf = useReactFlow<SystemNodeType, ConnectionEdgeType>();
  const flow = useStoreApi<SystemNodeType, ConnectionEdgeType>();
  const [nodes, setNodes, onNodesChange] = useNodesState<SystemNodeType>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<ConnectionEdgeType>([]);
  const opened = useRef(false);
  /** The view the canvas showed last, so it shows it again after being hidden (see below). */
  const lastView = useRef<Viewport | null>(null);
  const handledFocus = useRef(0);
  const canvasRef = useRef<HTMLDivElement>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const press = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number } | null>(null);
  // A read-only view has intel only through its public link.
  const intel = useMapIntel(mapId, publicToken, !readOnly || publicToken !== undefined);
  const standings = useStandings(!readOnly);
  const routeHubs = useRouteHubs(mapId, !readOnly);
  const shared = useSharedSystems(mapId, !readOnly);
  // An exit's nearest-hub chip: the autopilot's way, the shortest over stargates only.
  const viewerExits = useViewerExits(mapId, !readOnly);
  // How far the systems I pinned (Turnur...) are from each exit to known space.
  const exitIds = useMemo(
    () => [
      ...new Set(
        (viewerExits.data?.exits ?? []).filter((e) => e.kind === 'connected').map((e) => e.solarSystemId),
      ),
    ],
    [viewerExits.data],
  );
  const pinnedWays = usePinnedWays(mapId, exitIds, !readOnly);
  const chips = useMemo(
    () => exitChips(viewerExits.data?.exits, state.exits, readOnly || viewerExits.isError),
    [viewerExits.data, viewerExits.isError, readOnly, state.exits],
  );

  // The viewer's own character on the map: their main first, then any other one that is online.
  const myLocation = useMemo(() => {
    const account = me.data?.account;
    if (!account) return null;
    const own = new Set(me.data?.characters.map((c) => c.id));
    const here = [...state.characters.values()].filter(
      (c) =>
        (c.accountId === account.id || own.has(c.characterId)) &&
        c.online &&
        c.solarSystemId !== null &&
        state.systems.has(c.solarSystemId),
    );
    const pick = here.find((c) => c.characterId === account.mainCharacterId) ?? here[0];
    return pick
      ? { characterId: pick.characterId, name: pick.name, solarSystemId: pick.solarSystemId! }
      : null;
  }, [me.data, state.characters, state.systems]);

  const bookmarks = useBookmarkLabels({ state, universe, systemLabels, preferences });

  // Looking a system up (hovering it, someone adding it) keeps the structures my characters may
  // use there, so the jump planner can land at them.
  const queryClient = useQueryClient();
  const signedIn = !readOnly && Boolean(me.data?.account);
  const hoverLookup = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The stations and structures of the known-space system under the pointer, once it rests there.
  const [peek, setPeek] = useState<{
    solarSystemId: number;
    name: string;
    rect: { left: number; right: number; top: number };
  } | null>(null);
  // Leaving the node keeps the peek a moment, so the pointer can move onto it (and stay there).
  const peekHide = useRef<ReturnType<typeof setTimeout> | null>(null);
  const keepPeek = () => {
    if (peekHide.current) clearTimeout(peekHide.current);
    peekHide.current = null;
  };
  const leaveNode = () => {
    if (hoverLookup.current) clearTimeout(hoverLookup.current);
    hoverLookup.current = null;
    keepPeek();
    peekHide.current = setTimeout(() => setPeek(null), PEEK_LINGER_MS);
  };
  const lookUpLater = (target: { solarSystemId: number; name: string; element: Element | null } | null) => {
    if (hoverLookup.current) clearTimeout(hoverLookup.current);
    hoverLookup.current = null;
    keepPeek();
    setPeek(null);
    if (!signedIn || !target || !isKnownSpaceSystem(target.solarSystemId)) return;
    hoverLookup.current = setTimeout(() => {
      prefetchKnownStructures(queryClient, target.solarSystemId);
      const box = target.element?.getBoundingClientRect();
      if (box) setPeek({ solarSystemId: target.solarSystemId, name: target.name, rect: box });
    }, HOVER_LOOKUP_MS);
  };
  useEffect(
    () => () => {
      if (hoverLookup.current) clearTimeout(hoverLookup.current);
      if (peekHide.current) clearTimeout(peekHide.current);
    },
    [],
  );
  const seenSystems = useRef<Set<number> | null>(null);
  useEffect(() => {
    const ids = [...state.systems.keys()];
    const seen = seenSystems.current;
    seenSystems.current = new Set(ids);
    // The map as it opened is not looked up; an import adding many at once is not either.
    if (!seen || !signedIn) return;
    const added = ids.filter((id) => !seen.has(id));
    if (added.length <= ADDED_LOOKUPS) for (const id of added) prefetchKnownStructures(queryClient, id);
  }, [state.systems, signedIn, queryClient]);

  // Store -> React Flow, keeping what React Flow owns: measurements, selection, a drag in progress.
  useEffect(() => {
    const here = new Map<number, number>();
    const pilotsHere = new Map<
      number,
      Array<{ id: number; name: string; ship: string | null; mine: boolean }>
    >();
    const own = new Set(me.data?.characters.map((c) => c.id));
    for (const c of state.characters.values()) {
      if (c.online && c.solarSystemId !== null) {
        here.set(c.solarSystemId, (here.get(c.solarSystemId) ?? 0) + 1);
        const list = pilotsHere.get(c.solarSystemId) ?? [];
        list.push({ id: c.characterId, name: c.name, ship: c.shipName, mine: own.has(c.characterId) });
        pilotsHere.set(c.solarSystemId, list);
      }
    }
    for (const list of pilotsHere.values())
      list.sort((a, b) => Number(b.mine) - Number(a.mine) || a.name.localeCompare(b.name));
    const hubs = chips;
    const tagById = new Map(labels.map((l) => [l.id, l]));
    // A known-space system a wormhole leads into is an exit while that connection is on the map.
    const exits = exitSystems(state.connections.values());
    setNodes((prev) => {
      const previous = new Map(prev.map((n) => [n.id, n]));
      return [...state.systems.values()].map((system): SystemNodeType => {
        const id = String(system.solarSystemId);
        const old = previous.get(id);
        const info = universe.get(system.solarSystemId);
        return {
          ...old,
          id,
          type: 'system',
          position: old?.dragging ? old.position : system.position,
          draggable: editable && !system.locked,
          className:
            (path && (path.systems.has(system.solarSystemId) ? styles.onPath : styles.offPath)) || undefined,
          ...(highlight ? { selected: highlight.systems.has(system.solarSystemId) } : {}),
          data: {
            mapId,
            system,
            info,
            // Labels in the map's order; Tags in the order they were set.
            systemLabels: systemLabels.filter((l) => system.systemLabelIds.includes(l.id)),
            tags: withExit(
              system.labelIds.flatMap((l) => tagById.get(l) ?? []),
              exits.has(system.solarSystemId),
              labels,
            ),
            characters: here.get(system.solarSystemId) ?? 0,
            bookmark: bookmarks.get(system.solarSystemId) ?? null,
            hub: hubs.get(system.solarSystemId) ?? null,
            pinnedWays: pinnedWays.get(system.solarSystemId) ?? NO_WAYS,
            mine: myLocation?.solarSystemId === system.solarSystemId,
            intel: intel.systems.get(system.solarSystemId),
            standing: holderStanding(intel.systems.get(system.solarSystemId), standings),
            pulse: intel.pulses.has(system.solarSystemId),
            withAccount: !readOnly,
            pilots: pilotsHere.get(system.solarSystemId) ?? [],
            routeHub: routeHubs.map.has(system.solarSystemId)
              ? 'map'
              : routeHubs.personal.has(system.solarSystemId)
                ? 'personal'
                : null,
            elsewhere: shared.get(system.solarSystemId),
          },
        };
      });
    });
  }, [
    intel,
    standings,
    readOnly,
    routeHubs,
    shared,
    me.data,
    state.systems,
    state.connections,
    state.characters,
    chips,
    pinnedWays,
    labels,
    systemLabels,
    universe,
    editable,
    mapId,
    setNodes,
    bookmarks,
    myLocation,
    highlight,
    path,
  ]);

  const holes = useMemo(
    () => bubbleSpots(state.signatures.values(), state.connections).onEdges,
    [state.signatures, state.connections],
  );

  useEffect(() => {
    const name = (id: number) => {
      const system = state.systems.get(id);
      return system ? systemDisplayName(system, universe.get(id)) : undefined;
    };
    setEdges((prev) => {
      const selected = new Set(prev.filter((e) => e.selected).map((e) => e.id));
      return [...state.connections.values()]
        .filter((c) => state.systems.has(c.source) && state.systems.has(c.target))
        .map((c) => ({
          id: c.id,
          type: 'connection',
          source: String(c.source),
          target: String(c.target),
          selected: highlight ? highlight.connections.has(c.id) : selected.has(c.id),
          className: path ? (path.connections.has(c.id) ? styles.onPath : styles.offPath) : undefined,
          data: {
            mapId,
            connection: c,
            sourceName: name(c.source),
            targetName: name(c.target),
            traffic: traffic?.get(c.id),
            holes: holes.get(c.id),
          },
        }));
    });
  }, [state.connections, state.systems, universe, mapId, setEdges, traffic, highlight, holes, path]);

  /** Rectangles of the given nodes (all when omitted), as React Flow measured them. */
  const rectsOf = useCallback(
    (ids?: ReadonlySet<string>): Rect[] =>
      rf
        .getNodes()
        .filter((n) => !ids || ids.has(n.id))
        .map((n) => ({
          x: n.position.x,
          y: n.position.y,
          width: n.measured?.width ?? 230,
          height: n.measured?.height ?? 90,
        })),
    [rf],
  );

  /** The part of the canvas no panel or widget window covers, from the canvas's left edge. */
  const visibleBox = useCallback(() => {
    const box = canvasRef.current?.getBoundingClientRect();
    if (!box) return null;
    return {
      x: coveredLeft,
      width: Math.max(1, box.width - coveredLeft - coveredRight),
      height: Math.max(1, box.height - coveredBottom),
    };
  }, [coveredLeft, coveredRight, coveredBottom]);

  /** Puts `point` (flow coordinates) in the middle of the visible canvas at `zoom`. */
  const centerOn = useCallback(
    (point: Point, zoom: number, animate: boolean) => {
      const box = visibleBox();
      if (!box) return;
      void rf.setViewport(
        { x: box.x + box.width / 2 - point.x * zoom, y: box.height / 2 - point.y * zoom, zoom },
        animate ? { duration: 250 } : undefined,
      );
    },
    [rf, visibleBox],
  );

  const centerOfSystem = useCallback(
    (solarSystemId: number): Point | null => {
      const rect = rectsOf(new Set([String(solarSystemId)]))[0];
      return rect ? { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 } : null;
    },
    [rectsOf],
  );

  // Next.js keeps a route the viewer left (the jump planner, say) mounted but hidden, and shows it
  // again on the way back. Hiding runs the effects' cleanups, and React Flow's resets its store:
  // the view falls back to the origin, far from any real chain, and the map looked empty. Hidden,
  // the canvas counts as not opened; shown again, it opens anew, on the view it had.
  useEffect(
    () => () => {
      opened.current = false;
    },
    [],
  );

  /** Shows the view the canvas had before it was hidden; false the first time it opens. */
  const reopen = useCallback(() => {
    if (!lastView.current) return false;
    void rf.setViewport(lastView.current);
    return true;
  }, [rf]);

  // First view, once systems are measured and the saved view is known.
  useEffect(() => {
    if (readOnly || opened.current || !loaded || !settled || !coverReady || nodes.length === 0) return;
    if (!nodes.every((n) => n.measured?.width)) return; // runs again once React Flow measured them
    opened.current = true;
    if (reopen()) return;
    const phone = (canvasRef.current?.getBoundingClientRect().width ?? Infinity) < PHONE_WIDTH;
    if (!phone && isViewport(preferences.viewport)) {
      // Saved as the point in the middle of the view, so it fits a phone and a desktop alike. A
      // saved view that shows none of the map's systems (they were hidden, moved or imported since)
      // is not restored: the map opens as if nothing was saved.
      const { x, y, zoom } = preferences.viewport;
      const box = visibleBox();
      const at = Math.min(zoom, OPEN_MAX_ZOOM);
      const view = box && {
        x: x - box.width / 2 / at,
        y: y - box.height / 2 / at,
        width: box.width / at,
        height: box.height / at,
      };
      const showsSystems =
        !view ||
        rectsOf().some(
          (r) =>
            r.x < view.x + view.width &&
            r.x + r.width > view.x &&
            r.y < view.y + view.height &&
            r.y + r.height > view.y,
        );
      if (showsSystems) {
        centerOn({ x, y }, at, false);
        return;
      }
    }
    const bounds = boundsOf(rectsOf());
    const systems = [...state.systems.values()];
    const id = openingFocus({
      phone,
      mine: myLocation?.solarSystemId ?? null,
      home: homeSystem(state.systems, state.connections)?.solarSystemId ?? null,
      latest:
        systems.reduce<(typeof systems)[number] | null>(
          (best, s) => (!best || s.updatedAt > best.updatedAt ? s : best),
          null,
        )?.solarSystemId ?? null,
    });
    // A phone fits the chain when it fits as far out as its text reads, else the whole systems
    // around home that do: never the middle of a big chain with cards cut at the edges.
    const canvas = canvasRef.current?.getBoundingClientRect();
    if (phone && bounds && canvas) {
      const padding = phonePadding(coveredBottom);
      const room = {
        width: (canvas.width - padding.left - padding.right) / PHONE_MIN_ZOOM,
        height: (canvas.height - padding.top - padding.bottom) / PHONE_MIN_ZOOM,
      };
      const home = id !== null ? rectsOf(new Set([String(id)]))[0] : undefined;
      const fits = bounds.width <= room.width && bounds.height <= room.height;
      const area = fits || !home ? bounds : neighbourhood(rectsOf(), home, room);
      void rf.setViewport(
        fitViewport(area, canvas, padding, { minZoom: PHONE_MIN_ZOOM, maxZoom: DEFAULT_ZOOM }),
      );
      return;
    }
    // A chain that fits on screen at the readable zoom opens centred as a whole.
    const visible = visibleBox();
    if (
      !phone &&
      bounds &&
      visible &&
      bounds.width * DEFAULT_ZOOM <= visible.width - 96 &&
      bounds.height * DEFAULT_ZOOM <= visible.height - 160
    ) {
      centerOn({ x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }, DEFAULT_ZOOM, false);
      return;
    }
    const at = id !== null ? centerOfSystem(id) : null;
    if (at) centerOn(at, DEFAULT_ZOOM, false);
  }, [
    loaded,
    settled,
    coverReady,
    nodes,
    rf,
    preferences.viewport,
    state.systems,
    state.connections,
    myLocation,
    centerOfSystem,
    centerOn,
    readOnly,
    rectsOf,
    visibleBox,
    reopen,
    coveredBottom,
  ]);

  const fitChain = useCallback(() => {
    const bounds = boundsOf(rectsOf());
    const box = canvasRef.current?.getBoundingClientRect();
    if (!bounds || !box) return;
    const phone = box.width < PHONE_WIDTH;
    const viewport = fitViewport(
      bounds,
      box,
      phone
        ? phonePadding(coveredBottom)
        : { top: 80, right: coveredRight + 48, bottom: 56, left: Math.max(72, coveredLeft + 24) },
      { minZoom: FIT_MIN_ZOOM, maxZoom: phone ? DEFAULT_ZOOM : FIT_MAX_ZOOM },
    );
    void rf.setViewport(viewport, { duration: 250 });
  }, [rf, rectsOf, coveredLeft, coveredRight, coveredBottom]);

  // A public view has no saved view and no "me": visitors see the whole shared chain first.
  useEffect(() => {
    if (!readOnly || opened.current || !loaded || nodes.length === 0) return;
    if (!nodes.every((n) => n.measured?.width)) return;
    opened.current = true;
    if (reopen()) return;
    // A preview opens on what it is about: the marked way, else its system, at a readable zoom.
    const marked =
      highlight && highlight.systems.size > 1
        ? boundsOf(rectsOf(new Set([...highlight.systems].map(String))))
        : null;
    const box = canvasRef.current?.getBoundingClientRect();
    if (marked && box) {
      void rf.setViewport(
        fitViewport(
          marked,
          box,
          { top: 48, right: 48, bottom: 48, left: 72 },
          { minZoom: FIT_MIN_ZOOM, maxZoom: DEFAULT_ZOOM },
        ),
      );
      return;
    }
    const at = openOn !== undefined ? centerOfSystem(openOn) : null;
    if (at) centerOn(at, DEFAULT_ZOOM, false);
    else fitChain();
  }, [readOnly, loaded, nodes, fitChain, openOn, centerOfSystem, centerOn, highlight, rectsOf, rf, reopen]);

  // A way someone asked to see (a site check's result): fitted once per way, kept clear of the
  // widgets, never closer than the opening zoom.
  const fittedPath = useRef<string | null>(null);
  useEffect(() => {
    if (!path) {
      fittedPath.current = null;
      return;
    }
    if (fittedPath.current === path.key || !loaded) return;
    const bounds = boundsOf(rectsOf(new Set([...path.systems].map(String))));
    const box = canvasRef.current?.getBoundingClientRect();
    if (!bounds || !box) return;
    fittedPath.current = path.key;
    const phone = box.width < PHONE_WIDTH;
    void rf.setViewport(
      fitViewport(
        bounds,
        box,
        phone
          ? phonePadding(coveredBottom)
          : { top: 80, right: coveredRight + 48, bottom: 56, left: Math.max(72, coveredLeft + 24) },
        { minZoom: FIT_MIN_ZOOM, maxZoom: DEFAULT_ZOOM },
      ),
      { duration: 250 },
    );
  }, [path, loaded, rectsOf, rf, coveredLeft, coveredRight, coveredBottom]);

  const centerOnMe = useCallback(() => {
    const at = myLocation ? centerOfSystem(myLocation.solarSystemId) : null;
    if (!at) {
      toast({
        title: 'None of your characters is on this map',
        description: 'Track a character and the map follows as you jump.',
        tone: 'info',
      });
      return;
    }
    centerOn(at, Math.max(rf.getZoom(), DEFAULT_ZOOM), true);
  }, [myLocation, centerOfSystem, centerOn, rf, toast]);

  // A panel that opens over the canvas must not hide the selected system, nor may a system picked
  // at the panel's edge stay under it: pan it into view (never while it is being dragged).
  const [selectedId, setSelectedId] = useState<string | null>(null);
  useEffect(() => {
    const box = canvasRef.current?.getBoundingClientRect();
    const node = selectedId === null ? undefined : rf.getNode(selectedId);
    if (!box || !node || node.dragging || (coveredLeft === 0 && coveredRight === 0 && coveredBottom === 0))
      return;
    const { x, y, zoom } = rf.getViewport();
    const left = x + node.position.x * zoom;
    const right = x + (node.position.x + (node.measured?.width ?? 230)) * zoom;
    const top = y + node.position.y * zoom;
    const bottom = y + (node.position.y + (node.measured?.height ?? 90)) * zoom;
    // The column on the right covers the system only if the system is beside it, not below it.
    const beside = top < coveredRightBottom + 8;
    const underRight = beside ? Math.max(0, right - (box.width - coveredRight - 24)) : 0;
    const dx = underRight > 0 ? underRight : Math.min(0, left - (coveredLeft + 24));
    const dy = Math.max(0, bottom - (box.height - coveredBottom - 24));
    if (dx !== 0 || dy > 0) void rf.setViewport({ x: x - dx, y: y - dy, zoom }, { duration: 250 });
  }, [coveredLeft, coveredRight, coveredRightBottom, coveredBottom, selectedId, rf]);

  // The same for a selected connection: its middle stays out from under the panel.
  const [selectedEdge, setSelectedEdge] = useState<string | null>(null);
  useEffect(() => {
    const box = canvasRef.current?.getBoundingClientRect();
    const edge = selectedEdge === null ? undefined : rf.getEdge(selectedEdge);
    const a = edge ? rf.getNode(edge.source) : undefined;
    const b = edge ? rf.getNode(edge.target) : undefined;
    if (!box || !a || !b || (coveredRight === 0 && coveredBottom === 0)) return;
    const { x, y, zoom } = rf.getViewport();
    const mid = (n: typeof a) => ({
      x: n.position.x + (n.measured?.width ?? 230) / 2,
      y: n.position.y + (n.measured?.height ?? 90) / 2,
    });
    const px = x + ((mid(a).x + mid(b).x) / 2) * zoom;
    const py = y + ((mid(a).y + mid(b).y) / 2) * zoom;
    const dx = Math.max(0, px - (box.width - coveredRight - 80));
    const dy = Math.max(0, py - (box.height - coveredBottom - 80));
    if (dx > 0 || dy > 0) void rf.setViewport({ x: x - dx, y: y - dy, zoom }, { duration: 250 });
  }, [coveredRight, coveredBottom, selectedEdge, rf]);

  const [legend, setLegendState] = useState(false);
  useEffect(() => {
    // After hydration: the server cannot know this browser's choice.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (readStored(LEGEND_KEY, (v): v is boolean => v === true)) setLegendState(true);
  }, []);
  const setLegend = useCallback((open: boolean) => {
    setLegendState(open);
    writeStored(LEGEND_KEY, open);
  }, []);

  /** The selection as React Flow holds it (pending connections left out). */
  const selection = useCallback(
    (): CanvasSelection => ({
      systems: rf
        .getNodes()
        .filter((n) => n.selected)
        .map((n) => Number(n.id)),
      connections: rf
        .getEdges()
        .filter((e) => e.selected && !e.id.startsWith('pending:'))
        .map((e) => e.id),
    }),
    [rf],
  );

  // F fits the chain, C centres on me, L toggles the legend, Delete removes the selection.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || typing(e.target)) return;
      const key = e.key.toLowerCase();
      if ((key === 'delete' || key === 'backspace') && editable && onDeleteSelection) {
        const selected = selection();
        if (selected.systems.length + selected.connections.length === 0) return;
        e.preventDefault();
        track('shortcut_used', { shortcut: 'delete_selection' });
        onDeleteSelection(selected);
        return;
      }
      if (key === 'f') fitChain();
      else if (key === 'c' && !readOnly) centerOnMe();
      else if (key === 'l') setLegend(!legend);
      else return;
      e.preventDefault();
      track('shortcut_used', {
        shortcut: key === 'f' ? 'fit_chain' : key === 'c' ? 'center_on_me' : 'legend',
      });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fitChain, centerOnMe, setLegend, legend, readOnly, editable, onDeleteSelection, selection]);

  /** A system's menu, or the selection's when it is one of several selected systems. */
  const systemTarget = (id: number): MenuTarget => {
    const selected = selection();
    return selected.systems.length > 1 && selected.systems.includes(id)
      ? { kind: 'selection', selection: selected }
      : { kind: 'system', solarSystemId: id };
  };

  useEffect(
    () => () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    },
    [],
  );

  const saveViewport = (viewport: Viewport) => {
    // The demo account is shared by every visitor: one person's view must not become everyone's.
    if (readOnly || !opened.current || demo) return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      const box = visibleBox();
      if (!box) return;
      const rounded = {
        x: Math.round((box.x + box.width / 2 - viewport.x) / viewport.zoom),
        y: Math.round((box.height / 2 - viewport.y) / viewport.zoom),
        zoom: Math.round(viewport.zoom * 1000) / 1000,
      };
      updatePreferences({ viewport: rounded }).catch(() => {
        // Only a convenience: the next pan tries again.
      });
    }, SAVE_VIEW_AFTER_MS);
  };

  useEffect(() => {
    if (!focus || handledFocus.current === focus.n) return;
    if (focus.id === null) {
      handledFocus.current = focus.n;
      setNodes((ns) => ns.map((n) => (n.selected ? { ...n, selected: false } : n)));
      setEdges((es) => es.map((e) => (e.selected ? { ...e, selected: false } : e)));
      return;
    }
    const id = String(focus.id);
    const node = nodes.find((n) => n.id === id);
    if (!node) return; // not rendered yet; runs again when the nodes change
    handledFocus.current = focus.n;
    setNodes((ns) => ns.map((n) => (!!n.selected === (n.id === id) ? n : { ...n, selected: n.id === id })));
    setEdges((es) => es.map((e) => (e.selected ? { ...e, selected: false } : e)));
    if (focus.center) {
      // In the middle of what the widgets leave free, not of the whole canvas.
      centerOn(
        {
          x: node.position.x + (node.measured?.width ?? 230) / 2,
          y: node.position.y + (node.measured?.height ?? 90) / 2,
        },
        rf.getZoom(),
        true,
      );
    }
  }, [focus, nodes, rf, setNodes, setEdges, centerOn]);

  const cancelPress = () => {
    if (press.current) clearTimeout(press.current.timer);
    press.current = null;
  };

  // Touch has no right click: a long press opens the same context menu.
  const onPointerDown = (e: ReactPointerEvent) => {
    if (e.pointerType === 'mouse') {
      rightDrag.current = e.button === 2 ? { x: e.clientX, y: e.clientY, moved: false } : null;
      return;
    }
    if (readOnly) return;
    cancelPress();
    const target = e.target as Element;
    const { clientX: x, clientY: y } = e;
    press.current = {
      x,
      y,
      timer: setTimeout(() => {
        press.current = null;
        openMenuAt(target, x, y);
      }, LONG_PRESS_MS),
    };
  };

  const onPointerMove = (e: ReactPointerEvent) => {
    if (press.current && Math.hypot(e.clientX - press.current.x, e.clientY - press.current.y) > 10)
      cancelPress();
    const drag = rightDrag.current;
    if (drag && !drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 4) drag.moved = true;
    if (e.pointerType === 'mouse' && (onPointerAt || presence)) {
      const at = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
      onPointerAt?.(at);
      // Remembered; the others see it only while this tab changes something (see ActivePresence).
      presence?.publish.cursor({ x: Math.round(at.x), y: Math.round(at.y) });
    }
  };

  const openMenuAt = (target: Element, x: number, y: number) => {
    const node = target.closest<HTMLElement>('.react-flow__node');
    if (node?.dataset.id) return onMenu(systemTarget(Number(node.dataset.id)), x, y);
    if (target.closest('.react-flow__nodesselection')) {
      const selected = selection();
      if (selected.systems.length > 0) return onMenu({ kind: 'selection', selection: selected }, x, y);
    }
    const edge = target.closest<SVGElement>('.react-flow__edge');
    if (edge?.dataset.id) return onMenu({ kind: 'connection', connectionId: edge.dataset.id }, x, y);
    if (target.closest('.react-flow__pane')) {
      onMenu({ kind: 'pane', flow: rf.screenToFlowPosition({ x, y }), fitChain, centerOnMe }, x, y);
    }
  };

  // Others see this tab's cursor only while it changes something: a drag, a connection drawn.
  const pointerOf = (e: MouseEvent | TouchEvent) => {
    const point = 'touches' in e ? e.touches[0] : e;
    if (!point) return null;
    const at = rf.screenToFlowPosition({ x: point.clientX, y: point.clientY });
    return { x: Math.round(at.x), y: Math.round(at.y) };
  };
  const shareDrag = (e: MouseEvent | TouchEvent, dragged: SystemNodeType[]) => {
    if (!presence) return;
    const at = pointerOf(e);
    if (at) presence.publish.cursor(at);
    presence.publish.drag({
      systems: dragged.slice(0, 50).map((n) => ({
        solarSystemId: Number(n.id),
        x: Math.round(n.position.x),
        y: Math.round(n.position.y),
      })),
    });
  };

  const onSelectionChange = ({ nodes: selected, edges: edgesSelected }: OnSelectionChangeParams) => {
    // A selection is not shared: selecting a system says nothing about changing it.
    setSelectedId(selected.length === 1 ? selected[0]!.id : null);
    // A click on a connection selects it alone; the sidebar then shows the connection.
    const edge = selected.length === 0 && edgesSelected.length === 1 ? edgesSelected[0]!.id : null;
    setSelectedEdge(edge);
    if (edge && !edge.startsWith('pending:')) {
      onSelectConnection?.(edge);
      return;
    }
    onSelectConnection?.(null);
    onSelect(selected.length === 1 ? Number(selected[0]!.id) : null);
  };

  return (
    <div
      ref={canvasRef}
      className={styles.canvas}
      data-soft={prefs.softBackground || undefined}
      style={mapTypeVars}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={cancelPress}
      onPointerCancel={cancelPress}
      onPointerLeave={() => {
        onPointerAt?.(null);
        presence?.publish.cursor(null);
      }}
    >
      <ReactFlow<SystemNodeType, ConnectionEdgeType>
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onSelectionChange={onSelectionChange}
        onMoveStart={() => lookUpLater(null)}
        onMove={(_, viewport) => {
          // Only once opened: while hidden and shown again React Flow is back at its default view.
          if (opened.current) lastView.current = viewport;
        }}
        onMoveEnd={(_, viewport) => saveViewport(viewport)}
        onNodeDragStart={(e, node, dragged) => {
          lookUpLater(null);
          presence?.publish.activity.begin('drag', {
            verb: 'moving',
            target: { kind: 'system', id: node.id },
          });
          shareDrag(e, dragged);
        }}
        onNodeDrag={(e, _, dragged) => shareDrag(e, dragged)}
        onNodeDragStop={(_, __, dragged) => {
          presence?.publish.drag(null);
          presence?.publish.activity.end('drag');
          void store.moveSystems(
            dragged.map((n) => ({
              solarSystemId: Number(n.id),
              x: Math.round(n.position.x),
              y: Math.round(n.position.y),
            })),
          );
        }}
        onConnectStart={(_, { nodeId }) =>
          presence?.publish.activity.begin('link', {
            verb: 'linking',
            target: nodeId ? { kind: 'system', id: nodeId } : null,
          })
        }
        onConnectEnd={(event, connection) => {
          presence?.publish.activity.end('link');
          const from = connection.fromNode?.id;
          // Let go on a dot of another system: onConnect below has linked them already.
          if (!from || (connection.isValid && connection.toNode?.id !== from)) return;
          // Let go anywhere else on a system: the same link, as if on its dot.
          const to = systemAtRelease(event);
          if (to && to !== from && rf.getNode(to)) void store.addConnection(Number(from), Number(to));
        }}
        onConnect={({ source, target }) => {
          if (source !== target) void store.addConnection(Number(source), Number(target));
        }}
        onNodeClick={(_, node) => {
          // A dot tapped, then anywhere on another system (a tap on its dot links on its own).
          const from = flow.getState().connectionClickStartHandle?.nodeId;
          if (!from || from === node.id) return;
          flow.setState({ connectionClickStartHandle: null });
          void store.addConnection(Number(from), Number(node.id));
        }}
        onNodeMouseEnter={(e, node) =>
          lookUpLater({
            solarSystemId: Number(node.id),
            name: node.data.info?.name ?? node.id,
            element: (e.target as Element).closest('.react-flow__node'),
          })
        }
        onNodeMouseLeave={leaveNode}
        onNodeDoubleClick={readOnly || !onEditSystem ? undefined : (_, node) => onEditSystem(Number(node.id))}
        onNodeContextMenu={
          readOnly
            ? undefined
            : (e, node) => {
                e.preventDefault();
                onMenu(systemTarget(Number(node.id)), e.clientX, e.clientY);
              }
        }
        onSelectionContextMenu={
          readOnly
            ? undefined
            : (e, picked) => {
                e.preventDefault();
                const selected = selection();
                if (picked.length === 0 && selected.systems.length === 0) return;
                onMenu({ kind: 'selection', selection: selected }, e.clientX, e.clientY);
              }
        }
        onEdgeContextMenu={
          readOnly
            ? undefined
            : (e, edge) => {
                e.preventDefault();
                onMenu({ kind: 'connection', connectionId: edge.id }, e.clientX, e.clientY);
              }
        }
        onPaneContextMenu={
          readOnly
            ? undefined
            : (e) => {
                e.preventDefault();
                // The end of a right-drag pan, not a click.
                if (rightDrag.current?.moved) return;
                const flow = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
                onMenu({ kind: 'pane', flow, fitChain, centerOnMe }, e.clientX, e.clientY);
              }
        }
        connectionMode={ConnectionMode.Loose}
        nodesConnectable={editable}
        nodesDraggable={editable}
        nodeDragThreshold={4}
        snapToGrid={prefs.snapToGrid}
        snapGrid={SNAP_GRID}
        // Pathfinder's way: a left drag selects, the right (or middle) button pans.
        {...(prefs.dragSelects
          ? { selectionOnDrag: true, panOnDrag: [1, 2], selectionMode: SelectionMode.Partial }
          : {})}
        // Dragging moves a system without selecting it: the panel opening mid-drag shifted the
        // view under the pointer and threw the system across the map.
        selectNodesOnDrag={false}
        // Double click is not a zoom: it jumped the view in close in the middle of work.
        zoomOnDoubleClick={false}
        deleteKeyCode={null}
        colorMode={theme.colorScheme}
        defaultViewport={{ x: 0, y: 0, zoom: DEFAULT_ZOOM }}
        minZoom={MIN_ZOOM}
        maxZoom={MAX_ZOOM}
        proOptions={{ hideAttribution: true }}
      >
        {prefs.background !== 'none' && (
          // Wanderer's canvas: a fine grid of 1 px dots (or lines) under the systems, in the
          // theme's `color-canvas-grid`. Dots every half snap step, lines every snap step, so a
          // dragged system always lands on the grid.
          <Background
            gap={prefs.background === 'lines' ? SNAP_GRID : BACKGROUND_DOT_GAP}
            size={1}
            variant={prefs.background === 'lines' ? BackgroundVariant.Lines : BackgroundVariant.Dots}
          />
        )}
        {prefs.minimap !== 'off' && <CanvasMinimap corner={prefs.minimap} />}
        {presence && <PresenceCursors peers={presence.peers} />}
        <MapControls
          mapId={mapId}
          can={can}
          onFit={fitChain}
          onCenterMe={centerOnMe}
          located={myLocation !== null}
          legend={legend}
          onLegend={setLegend}
          readOnly={readOnly}
        />
      </ReactFlow>
      {peek && (
        <StructuresPeek key={peek.solarSystemId} {...peek} onEnter={keepPeek} onLeave={() => setPeek(null)} />
      )}
    </div>
  );
}
