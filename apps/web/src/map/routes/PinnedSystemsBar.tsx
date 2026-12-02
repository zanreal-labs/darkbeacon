'use client';

import { useState } from 'react';
import { useQueries } from '@tanstack/react-query';
import { Pin, PinOff, Plus } from 'lucide-react';
import {
  routes,
  type RouteDto,
  type RoutePreferencesDto,
  type RouteStepDto,
  type UniverseSystemDto,
} from '@darkbeacon/shared';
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
const TURNUR_ID = 30002086;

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
}: {
  mapId: string;
  /** Where the ways start: the selected system, else home; null on an empty map. */
  fromId: number | null;
  onMap: ReadonlySet<number>;
  onSelectSystem(id: number): void;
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
                {summary?.hole && (
                  <em data-hub={summary.hole.hub}>{summary.hole.hub === 'thera' ? 'Thera' : 'Turnur'}</em>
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
                fromId={fromId}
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
        onPin={(system) => {
          if (!marks.isRoutePinned(system.id)) marks.togglePinnedRoute(system.id);
        }}
      />
    </div>
  );
}

/** + (or "Pin a system" while there is none): a search whose pick is pinned. */
function PinAnother({ count, onPin }: { count: number; onPin(system: UniverseSystemDto): void }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={styles.pinChip}
          data-add
          aria-label="Pin a system: see how many jumps it is"
          title="Pin a system: see how many jumps it is from here and from every exit"
        >
          {count === 0 ? <Pin aria-hidden /> : <Plus aria-hidden />}
          {count === 0 && <span>Pin a system</span>}
        </button>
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

/** How a step of a way is reached, when it is not a stargate: said on the step. */
function stepVia(step: RouteStepDto): string | null {
  if (step.edge === 'eve-scout') return 'hole';
  if (step.edge === 'ansiblex' || step.via === 'bridge') return 'Ansiblex';
  if (step.via === 'wormhole') return 'hole';
  return null;
}

/**
 * The systems of a way worth naming: the ends and both sides of every hole or bridge; runs of
 * stargates between them fold into "N gates".
 */
export function wayParts(steps: readonly RouteStepDto[]): Array<RouteStepDto | { gates: number }> {
  const keep = (k: number) =>
    k === 0 ||
    k === steps.length - 1 ||
    stepVia(steps[k]!) !== null ||
    (k + 1 < steps.length && stepVia(steps[k + 1]!) !== null);
  const parts: Array<RouteStepDto | { gates: number }> = [];
  let folded = 0;
  steps.forEach((step, k) => {
    if (keep(k)) {
      if (folded > 0) parts.push({ gates: folded });
      folded = 0;
      parts.push(step);
    } else folded++;
  });
  return parts;
}

/** The way written out: each named system in its space's colour, how it is reached, gates counted. */
function WayLine({
  route,
  onMap,
  onSelect,
}: {
  route: RouteDto;
  onMap: ReadonlySet<number>;
  onSelect(id: number): void;
}) {
  return (
    <ol className={styles.wayLine} aria-label="The way">
      {wayParts(route.steps).map((part, k) =>
        'gates' in part ? (
          <li key={`g${k}`} data-gates>
            {part.gates} {part.gates === 1 ? 'gate' : 'gates'}
          </li>
        ) : (
          <li key={part.solarSystemId}>
            {stepVia(part) && <em data-via={stepVia(part)}>{stepVia(part)}</em>}
            <button
              type="button"
              data-on-map={onMap.has(part.solarSystemId) || undefined}
              onClick={() => onSelect(part.solarSystemId)}
              title={onMap.has(part.solarSystemId) ? `${part.name}: show on the map` : part.name}
            >
              <span style={{ color: stepClassColor(part) }}>{stepClass(part)}</span> {part.name}
            </button>
          </li>
        ),
      )}
    </ol>
  );
}

/**
 * What a pinned chip opens: the system, how many jumps the best way from the selected system is
 * and the way written out, then every exit of the chain by jumps to it.
 */
function PinnedCard({
  mapId,
  fromId,
  target,
  info,
  preferences,
  onMap,
  onSelect,
  onUnpin,
}: {
  mapId: string;
  fromId: number | null;
  target: { solarSystemId: number; name: string };
  info: UniverseSystemDto | undefined;
  preferences: RoutePreferencesDto;
  onMap: ReadonlySet<number>;
  onSelect(id: number): void;
  onUnpin(): void;
}) {
  const { best, connected, ways, waiting } = useWaysTo(
    mapId,
    fromId,
    target.solarSystemId,
    preferences,
    onMap,
  );
  const cls = info ? systemClass(info) : null;
  const route = best.data;
  const from = route?.steps[0]?.name ?? null;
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
      <section className={styles.pinCardBest} aria-label={`Best way to ${target.name}`}>
        {fromId === null ? (
          <p className={styles.hint}>Add a system to the map to look for ways from it.</p>
        ) : fromId === target.solarSystemId ? (
          <p className={styles.hint}>You have it selected.</p>
        ) : best.isPending ? (
          <p className={styles.hint}>Looking for the way…</p>
        ) : !route || route.jumps === null ? (
          <p className={styles.hint}>No way there with your route options.</p>
        ) : (
          <>
            <p className={styles.pinCardJumps}>
              <b>{route.jumps}</b> {route.jumps === 1 ? 'jump' : 'jumps'} from {from}
            </p>
            <WayLine route={route} onMap={onMap} onSelect={onSelect} />
          </>
        )}
      </section>
      <section className={styles.pinCardExits} aria-label={`Exits by jumps to ${target.name}`}>
        <h4>From each exit</h4>
        {waiting ? (
          <p className={styles.hint}>Weighing the exits…</p>
        ) : connected.length === 0 ? (
          <p className={styles.hint}>The chain has no exit to known space.</p>
        ) : ways.length === 0 ? (
          <p className={styles.hint}>No exit leads there with your route options.</p>
        ) : (
          <ul>
            {ways.map(({ exit, route: way }) => {
              const hole = way.steps.slice(1).find((st) => st.edge === 'eve-scout');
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
                  {hole && (
                    <em data-via="hole">{hole.hole?.hubSystemId === TURNUR_ID ? 'Turnur' : 'Thera'}</em>
                  )}
                  <b>{way.jumps} j</b>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </>
  );
}
