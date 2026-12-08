'use client';

import { useState } from 'react';
import { useQueries } from '@tanstack/react-query';
import { Pin, PinOff, Plus } from 'lucide-react';
import { routes, type RoutePreferencesDto, type UniverseSystemDto } from '@darkbeacon/shared';
import { cssVar } from '@darkbeacon/theme-sdk';
import { api } from '../../lib/api';
import { systemClass, useUniverseSystems } from '../../lib/universe';
import { PINNED_ROUTES_MAX, useSystemMarks } from '../../jump/marks';
import { routeSummary } from '../../jump/holes';
import {
  IconButton,
  Popover,
  PopoverContent,
  PopoverTrigger,
  SearchPicker,
  type PickerOption,
} from '../../ui';
import { routeQuery, useRoutePreferences } from './api';
import { useWaysTo } from './RoutesSection';
import { stepClass, stepClassColor } from './RouteStrip';
import styles from './routes.module.css';

/** The ways are asked again this often: EVE-Scout's holes and the chain change. */
const AGAIN_MS = 2 * 60_000;

interface SystemOption extends PickerOption {
  system: UniverseSystemDto;
}

async function searchSystems(text: string) {
  const found = await api<UniverseSystemDto[]>(
    `${routes.universe.searchSystems.path}?${new URLSearchParams({ q: text, limit: '8' })}`,
  );
  return {
    options: found.map((system): SystemOption => ({
      key: String(system.id),
      label: system.name,
      detail: system.regionName,
      system,
    })),
  };
}

/**
 * The systems I pinned (Turnur, a staging...), as chips at the top of the map next to the search:
 * how many jumps each is from the selected system (home while nothing is selected), over the
 * chain, gates, bridges and Thera and Turnur holes as my route options allow, asked again every
 * two minutes. A chip opens the best way and every exit by jumps to it; + pins another. The pins
 * are the jump planner's, kept with my preferences.
 */
export function PinnedSystemsBar({
  mapId,
  fromId,
  onMap,
  onSelectSystem,
  buttonClassName,
}: {
  mapId: string;
  /** Where the ways start: the selected system, else home; null on an empty map. */
  fromId: number | null;
  onMap: ReadonlySet<number>;
  onSelectSystem(id: number): void;
  /** The top bar's own button class, so the pin button is one of its buttons. */
  buttonClassName?: string;
}) {
  const marks = useSystemMarks();
  const pins = marks.routes;
  const names = useUniverseSystems(pins);
  const routing = useRoutePreferences(pins.length > 0);
  const answers = useQueries({
    queries: pins.map((to) => ({
      ...routeQuery(mapId, fromId ?? 0, to, routing.preferences),
      enabled: fromId !== null && fromId !== to && routing.loaded,
      refetchInterval: AGAIN_MS,
      retry: false,
    })),
  });
  // The same ways without Ansiblex bridges, when my route options take them: how far it is when a
  // bridge is down, or for a ship that may not use them.
  const withBridges = routing.preferences.bridges;
  const noBridges = useQueries({
    queries: pins.map((to) => ({
      ...routeQuery(mapId, fromId ?? 0, to, { ...routing.preferences, bridges: false }),
      enabled: withBridges && fromId !== null && fromId !== to && routing.loaded,
      refetchInterval: AGAIN_MS,
      retry: false,
    })),
  });
  const select = (id: number) => {
    if (onMap.has(id)) onSelectSystem(id);
  };
  return (
    <div className={styles.pinBar} role="group" aria-label="Pinned systems">
      {pins.map((id, k) => {
        const info = names.get(id);
        const name = info?.name ?? '…';
        const answer = answers[k]!;
        const summary = answer.data ? routeSummary(answer.data) : null;
        const value =
          fromId === id
            ? 'here'
            : fromId === null
              ? '–'
              : answer.isPending
                ? '…'
                : summary
                  ? `${summary.jumps} j`
                  : 'no way';
        const from = answer.data?.steps[0]?.name ?? null;
        return (
          <Popover key={id}>
            <PopoverTrigger asChild>
              <button
                type="button"
                className={styles.pinChip}
                aria-label={`${name}: ${value}${from ? ` from ${from}` : ''}. Show the ways there`}
                title={
                  summary && from
                    ? `${summary.jumps} jumps from ${from}` +
                      (summary.hole
                        ? ` through a ${summary.hole.hub === 'thera' ? 'Thera' : 'Turnur'} hole in ${summary.hole.from}`
                        : '')
                    : undefined
                }
              >
                <Pin aria-hidden />
                <span>{name}</span>
                <b>{value}</b>
                {summary && noAnsiblex(noBridges[k]?.data?.jumps, summary.jumps) !== null && (
                  <small title="Without Ansiblex bridges">
                    {noAnsiblex(noBridges[k]?.data?.jumps, summary.jumps)}
                  </small>
                )}
              </button>
            </PopoverTrigger>
            <PopoverContent
              width={380}
              align="start"
              className={styles.pinCard}
              // Opened to be read: no focus ring and tooltip on Unpin.
              onOpenAutoFocus={(e) => e.preventDefault()}
            >
              <PinnedCard
                mapId={mapId}
                target={{ solarSystemId: id, name }}
                info={info}
                preferences={routing.preferences}
                onMap={onMap}
                onSelect={select}
                onUnpin={() => marks.togglePinnedRoute(id)}
              />
            </PopoverContent>
          </Popover>
        );
      })}
      <PinAnother
        count={pins.length}
        className={buttonClassName}
        onPin={(system) => {
          if (!marks.isRoutePinned(system.id)) marks.togglePinnedRoute(system.id);
        }}
      />
    </div>
  );
}

/** + (a pin while there is none): a search whose pick is pinned. */
function PinAnother({
  count,
  onPin,
  className,
}: {
  count: number;
  onPin(system: UniverseSystemDto): void;
  className?: string | undefined;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <IconButton
          variant="secondary"
          className={className}
          tooltipSide="bottom"
          label="Pin a system: see how many jumps it is"
          icon={count === 0 ? <Pin /> : <Plus />}
        />
      </PopoverTrigger>
      <PopoverContent width={300} align="start" className={styles.pinCard}>
        <SearchPicker<SystemOption>
          aria-label="Pin a system"
          placeholder="System to pin…"
          minLength={2}
          value={null}
          cacheKey={['pin-search']}
          empty="No system by that name"
          search={searchSystems}
          onChange={(picked) => {
            if (!picked) return;
            onPin(picked.system);
            setOpen(false);
          }}
        />
        <p className={styles.hint}>
          {count >= PINNED_ROUTES_MAX
            ? `Up to ${PINNED_ROUTES_MAX}: pinning another unpins the oldest.`
            : 'Its jumps show here, under every exit and in the jump planner.'}
        </p>
      </PopoverContent>
    </Popover>
  );
}

/**
 * The jumps without Ansiblex bridges, as said next to the jumps with them: null when no different
 * (bridges off, not asked yet, or no bridge on the way); "–" when there is no way without them.
 */
export function noAnsiblex(without: number | null | undefined, withThem: number | null): string | null {
  if (without === undefined || withThem === null) return null;
  if (without === null) return '–';
  return without !== withThem ? String(without) : null;
}

/**
 * What a pinned chip opens: the system, and how many jumps it is from each exit of the chain (as
 * the Routes widget counts them), with Ansiblex bridges and, when longer, without them.
 */
function PinnedCard({
  mapId,
  target,
  info,
  preferences,
  onMap,
  onSelect,
  onUnpin,
}: {
  mapId: string;
  target: { solarSystemId: number; name: string };
  info: UniverseSystemDto | undefined;
  preferences: RoutePreferencesDto;
  onMap: ReadonlySet<number>;
  onSelect(id: number): void;
  onUnpin(): void;
}) {
  const to = target.solarSystemId;
  const { connected, ways, waiting } = useWaysTo(mapId, null, to, preferences, onMap);
  const plain = useWaysTo(mapId, null, to, { ...preferences, bridges: false }, onMap);
  const plainJumps = new Map(plain.ways.map((w) => [w.exit.solarSystemId, w.route.jumps]));
  const cls = info ? systemClass(info) : null;
  return (
    <>
      <div className={styles.pinCardHead}>
        <span className={styles.pinCardClass} style={cls ? { color: cssVar(cls.token) } : undefined}>
          {cls?.label ?? ''}
        </span>
        <strong>{target.name}</strong>
        <span className={styles.pinCardRegion}>{info?.regionName}</span>
        <IconButton
          size="sm"
          variant="ghost"
          label={`Unpin ${target.name}`}
          icon={<PinOff />}
          onClick={onUnpin}
        />
      </div>
      <section className={styles.pinCardExits} aria-label={`Jumps to ${target.name} from each exit`}>
        {waiting ? (
          <p className={styles.hint}>Counting…</p>
        ) : connected.length === 0 ? (
          <p className={styles.hint}>The chain has no exit to known space.</p>
        ) : ways.length === 0 ? (
          <p className={styles.hint}>No exit leads there with your route options.</p>
        ) : (
          <ul>
            {ways.map(({ exit, route }) => {
              const without = preferences.bridges
                ? noAnsiblex(
                    plain.waiting ? undefined : (plainJumps.get(exit.solarSystemId) ?? null),
                    route.jumps,
                  )
                : null;
              return (
                <li key={exit.solarSystemId}>
                  <button
                    type="button"
                    onClick={() => onSelect(exit.solarSystemId)}
                    title={`${exit.name}: show on the map`}
                  >
                    <span style={{ color: stepClassColor({ ...exit, invasion: undefined }) }}>
                      {stepClass(exit)}
                    </span>{' '}
                    {exit.name}
                  </button>
                  <b>{route.jumps} j</b>
                  {without !== null && <small title="Without Ansiblex bridges">{without} j</small>}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </>
  );
}
