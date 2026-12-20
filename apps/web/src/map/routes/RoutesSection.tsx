'use client';

import { useEffect, useState, type MouseEvent, type ReactNode } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import { Bell, Menu as MenuIcon, Pin, PinOff, Plus, X } from 'lucide-react';
import {
  routes,
  type CharacterDto,
  type HubRouteDto,
  type HubRoutesDto,
  type RoutesByEntryDto,
  type RoutesByKind,
  type RouteDto,
  type RouteStepDto,
  type UniverseSystemDto,
} from '@darkbeacon/shared';
import { ContextMenu, type MenuItem } from '../../components/ContextMenu';
import { api } from '../../lib/api';
import type { MapPermissions } from '../../lib/roles';
import { useMe } from '../../lib/session';
import { track } from '../../lib/telemetry';
import {
  Button,
  Checkbox,
  IconButton,
  Segmented,
  Select,
  SearchPicker,
  type PickerOption,
  usePhone,
  useToast,
} from '../../ui';
import { hubMenu, stationsMenu, waypointMenu } from '../menus/routes';
import { NodeHint } from '../NodeIntel';
import { useSystemMarks } from '../../jump/marks';
import { WidgetWindow } from '../widgets/WidgetWindow';
import { readStored, writeStored } from '../widgets/storage';
import {
  useHubRoutes,
  useHubs,
  useHubToggle,
  useRoutePreferences,
  useRouteRefresh,
  useRoutesBy,
  useRouteWatches,
  useStations,
  useViewerExits,
  routeQuery,
} from './api';
import { optionsSummary, RouteSettingsMenu } from './RouteSettingsMenu';
import { RouteStrip } from './RouteStrip';
import { AlertPopover, RowBell, WatchChips, type WatchTarget } from './RouteWatches';
import styles from './routes.module.css';

type Tab = 'map' | 'personal' | 'by' | 'exits' | 'alerts';
const TAB_KEY = 'dbk-routes-tab';
const isTab = (v: unknown): v is Tab =>
  v === 'map' || v === 'personal' || v === 'by' || v === 'exits' || v === 'alerts';

/** The system the Exits tab looks for ways to, kept between visits; Turnur until another is picked. */
export interface WayTarget {
  solarSystemId: number;
  name: string;
}
const TARGET_KEY = 'dbk-routes-target';
const TURNUR_TARGET: WayTarget = { solarSystemId: 30002086, name: 'Turnur' };
const isWayTarget = (v: unknown): v is WayTarget =>
  typeof v === 'object' &&
  v !== null &&
  Number.isSafeInteger((v as WayTarget).solarSystemId) &&
  typeof (v as WayTarget).name === 'string';

/** The ways out are asked again this often: EVE-Scout's holes and the chain change. */
const WAYS_AGAIN_MS = 2 * 60_000;

const BY_KINDS: ReadonlyArray<{ value: RoutesByKind; label: string }> = [
  { value: 'blueLoot', label: 'Blue loot buyers' },
  { value: 'redLoot', label: 'Red loot buyers' },
  { value: 'securityOffice', label: 'Security offices' },
  { value: 'tradeHubs', label: 'Trade hubs' },
  { value: 'thera', label: 'Thera holes' },
  { value: 'turnur', label: 'Turnur holes' },
];

interface MenuTarget {
  solarSystemId: number;
  name: string;
  x: number;
  y: number;
  /** Stations already known (Routes By); otherwise they are loaded. */
  stations?: RoutesByEntryDto['stations'];
  /** A known-space system: a route alert can lead there. */
  known: boolean;
}

interface Props {
  mapId: string;
  /** The selected system: every route starts there. */
  solarSystemId: number;
  can: MapPermissions;
  myCharacters: readonly CharacterDto[];
  /** Which of them are in game now: "Set destination" offers only those (all while unknown). */
  onlineCharacterIds?: ReadonlySet<number>;
  /** Systems on the map (a click on one of them selects and centres it). */
  onMap: ReadonlySet<number>;
  onSelectSystem(solarSystemId: number): void;
}

/**
 * The Routes widget: from the selected system to every map hub, to the viewer's own hubs, or to
 * the nearest places of a kind (Wanderer's Routes, User Routes and Routes By in one window), each
 * with its jump count and the systems on the way. The three lists are small tabs in the title
 * bar and adding a hub is a button there, so the content is only rows: the map's five default
 * hubs fit without scrolling. Options live in its menu and follow the viewer.
 */
export function RoutesWidget(props: Props) {
  const { mapId, can } = props;
  const prefs = useRoutePreferences();
  const [tab, setTabState] = useState<Tab>(() =>
    typeof window === 'undefined' ? 'map' : (readStored(TAB_KEY, isTab) ?? 'map'),
  );
  const [adding, setAdding] = useState(false);
  /** The Alerts tab's alert popover is open, for this system when one was picked from a menu. */
  const [watching, setWatching] = useState<{ target: WatchTarget | null } | null>(null);
  const setTab = (next: Tab) => {
    setTabState(next);
    setAdding(false);
    writeStored(TAB_KEY, next);
  };
  const hubs = useHubs(mapId);
  const watches = useRouteWatches(mapId, can.edit);
  const myId = useMe().data?.account.id ?? null;
  const counts = {
    map: hubs.data?.map.length ?? 0,
    personal: hubs.data?.personal.length ?? 0,
    // Only the viewer's own: others' alerts are theirs alone.
    alerts: (watches.data?.watches ?? []).filter((w) => w.accountId === myId).length,
  };
  const canAdd = tab === 'personal' || (tab === 'map' && can.edit);
  // On a phone the tabs are the app's segmented control as it is, across the sheet.
  const phone = usePhone();
  useEffect(() => {
    track('panel_opened', { panel: 'routes' });
  }, []);
  return (
    <WidgetWindow
      id="routes"
      title="Routes"
      tabs={
        <Segmented
          className={phone ? styles.tabsFill : styles.tabs}
          aria-label="Routes to"
          value={tab}
          onValueChange={(v) => setTab(v as Tab)}
          options={[
            { value: 'map', label: <TabLabel name="Map" count={counts.map} /> },
            { value: 'personal', label: <TabLabel name="Mine" count={counts.personal} /> },
            { value: 'by', label: 'Nearest' },
            { value: 'exits', label: 'Exits' },
            ...(can.edit
              ? [{ value: 'alerts', label: <TabLabel name="Alerts" count={counts.alerts} /> }]
              : []),
          ]}
        />
      }
      actions={
        <>
          {canAdd && (
            <IconButton
              size="sm"
              label={tab === 'map' ? 'Add a map hub' : 'Add a hub of mine'}
              tooltipSide="left"
              icon={<Plus />}
              aria-pressed={adding}
              onClick={() => setAdding((on) => !on)}
            />
          )}
          <RouteSettingsMenu
            preferences={prefs.preferences}
            characters={props.myCharacters}
            onChange={prefs.update}
          />
        </>
      }
    >
      <RoutesBody
        key={mapId}
        {...props}
        tab={tab}
        adding={adding && canAdd}
        onAddDone={() => setAdding(false)}
        watching={can.edit ? watching : null}
        onWatch={(target) => {
          setTab('alerts');
          setWatching({ target });
        }}
        onWatchDone={() => setWatching(null)}
        preferences={prefs.preferences}
      />
    </WidgetWindow>
  );
}

/** "Map 5": a tab's name and, when it has any, how many hubs it lists. */
function TabLabel({ name, count }: { name: string; count: number }) {
  return (
    <>
      {name}
      {count > 0 && <span className={styles.tabCount}>{` ${count}`}</span>}
    </>
  );
}

function RoutesBody({
  mapId,
  solarSystemId,
  can,
  myCharacters,
  onlineCharacterIds,
  onMap,
  onSelectSystem,
  preferences,
  tab,
  adding,
  onAddDone,
  watching,
  onWatch,
  onWatchDone,
}: Props & {
  preferences: ReturnType<typeof useRoutePreferences>['preferences'];
  tab: Tab;
  /** The hub search is open (the title bar's + button). */
  adding: boolean;
  onAddDone(): void;
  /** The Alerts tab's alert popover is open, for a system picked from a menu (or to pick one). */
  watching: { target: WatchTarget | null } | null;
  onWatch(target: WatchTarget | null): void;
  onWatchDone(): void;
}) {
  const toast = useToast();
  const me = useMe();
  const watches = useRouteWatches(mapId, can.edit);
  const [kind, setKind] = useState<RoutesByKind>('blueLoot');
  const [highsec, setHighsec] = useState(false);
  const [menu, setMenu] = useState<MenuTarget | null>(null);
  /** The row whose bell popover is open ("map:30002187"); one at a time. */
  const [bell, setBell] = useState<string | null>(null);
  const myId = me.data?.account.id ?? null;
  const mine = (watches.data?.watches ?? []).filter((w) => w.accountId === myId);
  /** A destination row's bell, for those who may set alerts and a system an alert can lead to. */
  const rowBell = (target: WatchTarget, jumps: number | null, known: boolean) => {
    if (!can.edit || !known) return null;
    const key = `${tab}:${target.solarSystemId}`;
    return (
      <RowBell
        mapId={mapId}
        target={{ solarSystemId: target.solarSystemId, name: target.name }}
        jumps={jumps}
        mine={mine}
        open={bell === key}
        onOpenChange={(on) => setBell(on ? key : null)}
      />
    );
  };
  useRouteRefresh(mapId);
  const hubs = useHubs(mapId);
  const toggleHub = useHubToggle(mapId, toast);
  const hubList = tab === 'personal' ? 'personal' : 'map';
  const hubRoutes = useHubRoutes(
    mapId,
    solarSystemId,
    hubList,
    preferences,
    tab === 'map' || tab === 'personal',
  );
  const by = useRoutesBy(mapId, solarSystemId, kind, highsec, preferences, tab === 'by');
  const optionsSet = optionsSummary(preferences) !== null;
  const counts = { map: hubs.data?.map.length ?? 0, personal: hubs.data?.personal.length ?? 0 };

  const select = (id: number) => {
    if (onMap.has(id)) onSelectSystem(id);
  };
  const openMenu = (target: Omit<MenuTarget, 'x' | 'y'>, e: MouseEvent) => {
    e.preventDefault();
    setMenu({ ...target, x: e.clientX, y: e.clientY });
  };
  const stepMenu = (step: RouteStepDto, at: { x: number; y: number }) =>
    setMenu({
      solarSystemId: step.solarSystemId,
      name: step.name,
      known: !isWormholeClass(step.whClass),
      ...at,
    });

  return (
    <div className={styles.routes}>
      {watches.data && <WatchChips mapId={mapId} list={watches.data} myAccountId={myId} />}
      {tab === 'alerts' ? (
        watches.isPending ? (
          <p className={styles.hint}>Loading</p>
        ) : (
          <div className={styles.alertAdd}>
            {mine.length === 0 && <p className={styles.hint}>No route alerts yet.</p>}
            <AlertPopover
              key={watching?.target?.solarSystemId ?? 'any'}
              mapId={mapId}
              target={watching?.target ?? null}
              mine={mine}
              open={watching !== null}
              onOpenChange={(on) => (on ? onWatch(watching?.target ?? null) : onWatchDone())}
              align="start"
            >
              <Button variant="secondary" icon={<Plus />}>
                Add alert
              </Button>
            </AlertPopover>
          </div>
        )
      ) : tab === 'exits' ? (
        <BestExits
          mapId={mapId}
          solarSystemId={solarSystemId}
          preferences={preferences}
          onMap={onMap}
          onSelect={select}
          onMenu={(target, e) => openMenu({ ...target, known: true }, e)}
          onStepMenu={stepMenu}
        />
      ) : tab === 'by' ? (
        <>
          <div className={styles.bar}>
            <Select
              aria-label="Nearest what"
              value={kind}
              options={BY_KINDS}
              onValueChange={(v) => setKind(v as RoutesByKind)}
            />
            <Checkbox checked={highsec} onCheckedChange={(on) => setHighsec(on === true)} label="High-sec" />
          </div>
          {by.isPending ? (
            <p className={styles.hint}>Looking</p>
          ) : by.isError ? (
            <p className={styles.hint}>Could not load these routes.</p>
          ) : (by.data?.entries.length ?? 0) === 0 ? (
            <p className={styles.hint}>
              {kind === 'thera' || kind === 'turnur'
                ? 'EVE-Scout lists no hole that a route can reach with these options.'
                : 'Nothing found within reach.'}
            </p>
          ) : (
            <ul className={styles.list} aria-label="Nearest places">
              {by.data!.entries.map((entry) => {
                const onMenu = (e: MouseEvent) =>
                  openMenu({ ...entry, stations: entry.stations, known: true }, e);
                return (
                  <li key={entry.solarSystemId} className={styles.row} onContextMenu={onMenu}>
                    <NameButton id={entry.solarSystemId} name={entry.name} onMap={onMap} onSelect={select} />
                    <RouteStrip
                      steps={entry.steps}
                      onSelect={(s) => select(s.solarSystemId)}
                      onMenu={stepMenu}
                    />
                    <span className={styles.jumps}>{entry.jumps}</span>
                    <RowMenuButton onOpen={onMenu} />
                    {rowBell(entry, entry.jumps, true)}
                    {entry.stations.length > 0 && (
                      <NodeHint text={entry.stations.map((s) => s.name).join('\n')}>
                        <span className={styles.stations}>
                          {entry.stations[0]!.name}
                          {entry.stations.length > 1 ? ` and ${entry.stations.length - 1} more` : ''}
                        </span>
                      </NodeHint>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </>
      ) : (
        <>
          {adding && (
            <AddHub
              list={tab}
              limit={hubRoutes.data?.limit ?? 20}
              count={tab === 'map' ? counts.map : counts.personal}
              onAdd={(system) => {
                void toggleHub(tab, { solarSystemId: system.id, name: system.name }, true);
                onAddDone();
              }}
              onCancel={onAddDone}
            />
          )}
          {hubRoutes.isPending ? (
            <p className={styles.hint}>Finding routes</p>
          ) : hubRoutes.isError ? (
            <p className={styles.hint}>Could not load the routes.</p>
          ) : (hubRoutes.data?.routes.length ?? 0) === 0 ? (
            <p className={styles.hint}>
              {tab === 'map'
                ? can.edit
                  ? 'No map hubs. Add one with +, or right-click a system › Map hub.'
                  : 'This map has no hubs yet.'
                : 'No hubs of yours (they show on every map). Add one with +, or right-click a system › My hub.'}
            </p>
          ) : (
            <ul
              className={styles.list}
              aria-label={tab === 'map' ? 'Routes to map hubs' : 'Routes to my hubs'}
            >
              {hubRoutes.data!.routes.map((route) => (
                <HubRow
                  key={route.solarSystemId}
                  route={route}
                  onMap={onMap}
                  onSelect={select}
                  onMenu={(e) => openMenu({ ...route, known: true }, e)}
                  onStepMenu={stepMenu}
                  why={unreachableText(hubRoutes.data!.unreachable, optionsSet)}
                  bell={rowBell(route, route.jumps, knownHub(route))}
                />
              ))}
            </ul>
          )}
        </>
      )}

      {menu && (
        <SystemRouteMenu
          target={menu}
          characters={myCharacters}
          online={onlineCharacterIds}
          hubs={hubs.data}
          canEdit={can.edit}
          onMap={onMap.has(menu.solarSystemId)}
          onShow={() => select(menu.solarSystemId)}
          onToggleHub={(list, on) => void toggleHub(list, menu, on)}
          onWatch={() => onWatch({ solarSystemId: menu.solarSystemId, name: menu.name })}
          onClose={() => setMenu(null)}
        />
      )}
    </div>
  );
}

/** Wormhole space (C1-C6, Thera, shattered, Drifter): no route alert leads there. */
const isWormholeClass = (c: number | null) => c !== null && ((c >= 1 && c <= 6) || (c >= 12 && c <= 18));

/** A hub in known space, as far as its route tells (a pinged system without a route may not be). */
function knownHub(route: HubRouteDto): boolean {
  const last = route.steps.at(-1);
  return last ? !isWormholeClass(last.whClass) : route.kind !== 'ping';
}

/** Why no hub can be reached from the selected system, as one line. */
export function unreachableText(reason: HubRoutesDto['unreachable'], optionsSet: boolean): string {
  switch (reason) {
    case 'isolated':
      return 'This system has no connections on the map, so no route leads to a hub.';
    case 'no-exit':
      return `No route out of this chain to k-space${optionsSet ? ' with these route options' : ''}.`;
    case 'options':
      return 'No route to any hub with these route options.';
    default:
      return 'No route to any of these hubs.';
  }
}

/** A row's actions: shown while the row is hovered or focused; a right-click opens them too. */
function RowMenuButton({ onOpen }: { onOpen(e: MouseEvent): void }) {
  return (
    <button type="button" className={styles.rowMenu} aria-label="Route actions" onClick={onOpen}>
      <MenuIcon aria-hidden />
    </button>
  );
}

function NameButton({
  id,
  name,
  kind,
  onMap,
  onSelect,
}: {
  id: number;
  name: string;
  kind?: string;
  onMap: ReadonlySet<number>;
  onSelect(id: number): void;
}) {
  const here = onMap.has(id);
  return (
    <button
      type="button"
      className={styles.name}
      data-on-map={here || undefined}
      onClick={() => onSelect(id)}
    >
      {name}
      {kind && <span className={styles.kind}>{kind}</span>}
    </button>
  );
}

/**
 * A hub: its name, the systems on the way as a strip, the jumps. Without a route the row stays, as
 * in Wanderer, saying "No connection" (why, on hover).
 */
function HubRow({
  route,
  onMap,
  onSelect,
  onMenu,
  onStepMenu,
  why,
  bell,
}: {
  route: HubRouteDto;
  onMap: ReadonlySet<number>;
  onSelect(id: number): void;
  onMenu(e: MouseEvent): void;
  onStepMenu(step: RouteStepDto, at: { x: number; y: number }): void;
  /** Why no hub of the list can be reached, for the tooltip of a row without a route. */
  why: string;
  /** The row's alert bell, when it offers one. */
  bell?: ReactNode;
}) {
  return (
    <li className={styles.row} data-unreachable={route.jumps === null || undefined} onContextMenu={onMenu}>
      <NameButton
        id={route.solarSystemId}
        name={route.name}
        kind={route.kind === 'ping' ? 'ping' : undefined}
        onMap={onMap}
        onSelect={onSelect}
      />
      {route.jumps === null ? (
        <NodeHint text={why}>
          <span className={styles.none}>No connection</span>
        </NodeHint>
      ) : route.jumps === 0 ? (
        <span className={styles.none}>here</span>
      ) : (
        <RouteStrip steps={route.steps} onSelect={(s) => onSelect(s.solarSystemId)} onMenu={onStepMenu} />
      )}
      {route.jumps === null ? (
        <span className={styles.jumps} />
      ) : (
        <span className={styles.jumps}>{route.jumps}</span>
      )}
      <RowMenuButton onOpen={onMenu} />
      {bell}
    </li>
  );
}

interface SystemOption extends PickerOption {
  system: UniverseSystemDto;
}

interface TargetOption extends PickerOption {
  target: WayTarget;
}

async function searchTargets(text: string) {
  const found = await api<UniverseSystemDto[]>(
    `${routes.universe.searchSystems.path}?${new URLSearchParams({ q: text, limit: '8' })}`,
  );
  return {
    options: found.map((system): TargetOption => ({
      key: String(system.id),
      label: system.name,
      detail: system.regionName,
      target: { solarSystemId: system.id, name: system.name },
    })),
  };
}

/**
 * The Exits tab: the ways to one system (Turnur until another is picked, kept between visits).
 * First the best way from the selected system with the viewer's route options, then every exit of
 * the chain by how many jumps it is from there as the game's autopilot flies: the shortest way
 * over stargates only. Asked again every two minutes.
 */
function BestExits({ mapId, solarSystemId, preferences, onMap, onSelect, onMenu, onStepMenu }: WaysProps) {
  const [target, setTargetState] = useState<WayTarget>(() =>
    typeof window === 'undefined' ? TURNUR_TARGET : (readStored(TARGET_KEY, isWayTarget) ?? TURNUR_TARGET),
  );
  const [picking, setPicking] = useState(false);
  const setTarget = (next: WayTarget) => {
    setTargetState(next);
    setPicking(false);
    writeStored(TARGET_KEY, next);
  };
  const to = target.solarSystemId;
  const option: TargetOption = { key: String(to), label: target.name, target };
  const marks = useSystemMarks();
  const pinned = marks.isRoutePinned(to);
  return (
    <>
      <div className={styles.bar}>
        <SearchPicker<TargetOption>
          aria-label="Ways to"
          placeholder="System name"
          minLength={2}
          value={picking ? null : option}
          cacheKey={['route-target-search']}
          empty="No system by that name"
          clearLabel="Look for ways to another system"
          search={searchTargets}
          onChange={(picked) => (picked ? setTarget(picked.target) : setPicking(true))}
        />
        <IconButton
          size="sm"
          variant="ghost"
          label={
            pinned
              ? `Unpin ${target.name}`
              : `Pin ${target.name}: always at the top of the map, its jumps under every exit, and in the jump planner`
          }
          tooltipSide="left"
          icon={pinned ? <PinOff /> : <Pin />}
          aria-pressed={pinned}
          onClick={() => marks.togglePinnedRoute(to)}
        />
      </div>
      <WaysTo
        mapId={mapId}
        solarSystemId={solarSystemId}
        preferences={preferences}
        onMap={onMap}
        onSelect={onSelect}
        onMenu={onMenu}
        onStepMenu={onStepMenu}
        target={target}
      />
    </>
  );
}

interface WaysProps {
  mapId: string;
  /** The selected system: the best way starts there. */
  solarSystemId: number;
  preferences: ReturnType<typeof useRoutePreferences>['preferences'];
  onMap: ReadonlySet<number>;
  onSelect(id: number): void;
  onMenu?(target: { solarSystemId: number; name: string }, e: MouseEvent): void;
  onStepMenu?(step: RouteStepDto, at: { x: number; y: number }): void;
}

/**
 * The ways to one system: the best from the selected system, then the chain's exits by how many
 * jumps it is from each by stargates only. Asked again every two minutes. The Exits tab and a
 * pinned system's card show it.
 */
export function WaysTo({
  mapId,
  solarSystemId,
  preferences,
  onMap,
  onSelect,
  onMenu,
  onStepMenu,
  target,
}: WaysProps & { target: WayTarget }) {
  const to = target.solarSystemId;
  const { best, connected, ways, waiting } = useWaysTo(mapId, solarSystemId, to, preferences);
  const here = best.data?.steps[0]?.name ?? null;
  const menu = (t: { solarSystemId: number; name: string }) => (e: MouseEvent) => {
    if (onMenu) onMenu(t, e);
    else e.preventDefault();
  };
  const stepMenu = onStepMenu ?? (() => undefined);

  return (
    <>
      {solarSystemId === to ? (
        <p className={styles.hint}>The selected system is {target.name}.</p>
      ) : (
        <ul className={styles.list} aria-label={`Best way to ${target.name}`}>
          <WayRow
            name={here ? `From ${here}` : 'From here'}
            id={solarSystemId}
            route={best.data}
            pending={best.isPending}
            onMap={onMap}
            onSelect={onSelect}
            onMenu={menu(target)}
            onStepMenu={stepMenu}
          />
        </ul>
      )}
      <p className={styles.hint}>
        {waiting
          ? 'Weighing the exits'
          : connected.length === 0
            ? 'The chain has no exit to known space.'
            : ways.length === 0
              ? `No exit leads to ${target.name} by stargates.`
              : `Exits by jumps to ${target.name}:`}
      </p>
      {ways.length > 0 && (
        <ul className={styles.list} aria-label={`Exits by jumps to ${target.name}`}>
          {ways.map(({ exit, route }) => (
            <WayRow
              key={exit.solarSystemId}
              name={exit.name}
              id={exit.solarSystemId}
              route={route}
              pending={false}
              onMap={onMap}
              onSelect={onSelect}
              onMenu={menu(exit)}
              onStepMenu={stepMenu}
            />
          ))}
        </ul>
      )}
    </>
  );
}

/**
 * The ways to one system: the best from `from` (with the viewer's options, through the chain), and
 * the chain's exits by jumps to it, each exit's way the autopilot's: the shortest over stargates
 * only, never back through the chain, an EVE-Scout hole or a bridge. Asked again every two minutes.
 */
export function useWaysTo(
  mapId: string,
  from: number | null,
  to: number,
  preferences: ReturnType<typeof useRoutePreferences>['preferences'],
) {
  const exits = useViewerExits(mapId);
  const connected = [
    ...new Map(
      (exits.data?.exits ?? [])
        .filter((e) => e.kind === 'connected' && e.solarSystemId !== to)
        .map((e) => [e.solarSystemId, e] as const),
    ).values(),
  ];
  const best = useQuery({
    ...routeQuery(mapId, from ?? 0, to, preferences),
    enabled: from !== null && from !== to,
    refetchInterval: WAYS_AGAIN_MS,
    retry: false,
  });
  const byExit = useQueries({
    queries: connected.map((e) => ({
      ...routeQuery(mapId, e.solarSystemId, to, preferences, true),
      refetchInterval: WAYS_AGAIN_MS,
      retry: false,
    })),
  });
  const waiting = exits.isPending || byExit.some((q) => q.isPending);
  const ways = connected
    .flatMap((exit, k) => {
      const route = byExit[k]?.data;
      return route && route.jumps !== null ? [{ exit, route }] : [];
    })
    .sort((a, b) => a.route.jumps! - b.route.jumps! || a.exit.name.localeCompare(b.exit.name));
  return { best, connected, ways, waiting };
}

/** One way of the Exits tab: where it starts, the systems on the way as a strip, the jumps. */
function WayRow({
  name,
  id,
  route,
  pending,
  onMap,
  onSelect,
  onMenu,
  onStepMenu,
}: {
  name: string;
  id: number;
  route: RouteDto | undefined;
  pending: boolean;
  onMap: ReadonlySet<number>;
  onSelect(id: number): void;
  onMenu(e: MouseEvent): void;
  onStepMenu(step: RouteStepDto, at: { x: number; y: number }): void;
}) {
  const jumps = route?.jumps ?? null;
  return (
    <li
      className={styles.row}
      data-unreachable={(!pending && jumps === null) || undefined}
      onContextMenu={onMenu}
    >
      <NameButton id={id} name={name} onMap={onMap} onSelect={onSelect} />
      {pending ? (
        <span className={styles.none}>Looking</span>
      ) : jumps === null ? (
        <span className={styles.none}>No connection</span>
      ) : (
        <RouteStrip steps={route!.steps} onSelect={(s) => onSelect(s.solarSystemId)} onMenu={onStepMenu} />
      )}
      <span className={styles.jumps}>{jumps ?? ''}</span>
      <RowMenuButton onOpen={onMenu} />
    </li>
  );
}

function AddHub({
  list,
  limit,
  count,
  onAdd,
  onCancel,
}: {
  list: 'map' | 'personal';
  limit: number;
  count: number;
  onAdd(system: UniverseSystemDto): void;
  onCancel(): void;
}) {
  if (count >= limit) {
    return (
      <p className={styles.hint}>
        {list === 'map' ? 'The map' : 'You'} already {list === 'map' ? 'has' : 'have'} {limit} hubs, the most
        there can be. Remove one to add another.
      </p>
    );
  }
  return (
    <div className={styles.add}>
      <SearchPicker<SystemOption>
        aria-label={list === 'map' ? 'Add a map hub' : 'Add a hub of mine'}
        placeholder="System name"
        minLength={2}
        value={null}
        cacheKey={['hub-search']}
        empty="No system by that name"
        search={async (text) => {
          const found = await api<UniverseSystemDto[]>(
            `${routes.universe.searchSystems.path}?${new URLSearchParams({ q: text, limit: '8' })}`,
          );
          return {
            options: found.map((system) => ({
              key: String(system.id),
              label: system.name,
              detail: system.regionName,
              system,
            })),
          };
        }}
        onChange={(picked) => {
          if (picked) onAdd(picked.system);
        }}
      />
      <Button size="sm" variant="ghost" icon={<X />} aria-label="Cancel" onClick={onCancel} />
    </div>
  );
}

/** The context menu of a route's system: set the route in game, its stations, hub toggles. */
function SystemRouteMenu({
  target,
  characters,
  online,
  hubs,
  canEdit,
  onMap,
  onShow,
  onToggleHub,
  onWatch,
  onClose,
}: {
  target: MenuTarget;
  characters: readonly CharacterDto[];
  online: ReadonlySet<number> | undefined;
  hubs: ReturnType<typeof useHubs>['data'];
  canEdit: boolean;
  onMap: boolean;
  onShow(): void;
  onToggleHub(list: 'map' | 'personal', on: boolean): void;
  /** Opens the route alert form for this system. */
  onWatch(): void;
  onClose(): void;
}) {
  const toast = useToast();
  const marks = useSystemMarks();
  const loaded = useStations(target.stations ? null : target.solarSystemId);
  const stations = target.stations ?? loaded.data;
  const system = { solarSystemId: target.solarSystemId, name: target.name };
  const items: MenuItem[] = [
    ...waypointMenu(characters, { ...system, wormhole: !target.known }, toast, online),
    ...stationsMenu(characters, system, stations, toast, online),
  ];
  const hubItems = hubMenu({ hubs, canEdit, toggle: (list, _hub, on) => onToggleHub(list, on) }, system);
  if (hubItems.length > 0) items.push({ kind: 'separator' }, ...hubItems);
  if (target.known) {
    const pinned = marks.isRoutePinned(target.solarSystemId);
    items.push(
      { kind: 'separator' },
      {
        kind: 'action',
        label: pinned ? 'Unpin' : 'Pin: jumps from every exit',
        icon: pinned ? <PinOff /> : <Pin />,
        onSelect: () => marks.togglePinnedRoute(target.solarSystemId),
      },
    );
  }
  if (canEdit && target.known)
    items.push(
      { kind: 'separator' },
      { kind: 'action', label: 'Alert me when a route opens to here', icon: <Bell />, onSelect: onWatch },
    );
  if (onMap)
    items.push({ kind: 'separator' }, { kind: 'action', label: 'Show on the map', onSelect: onShow });
  if (items.length === 0) items.push({ kind: 'label', label: 'Nothing to do here' });
  return <ContextMenu x={target.x} y={target.y} title={target.name} items={items} onClose={onClose} />;
}
