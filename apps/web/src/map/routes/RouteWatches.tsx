'use client';

import { useState } from 'react';
import { Bell, X } from 'lucide-react';
import {
  ROUTE_WATCH_MAX_JUMPS,
  routes,
  type HubDto,
  type RouteWatchDto,
  type RouteWatchFrom,
  type RouteWatchListDto,
  type RouteWatchMode,
  type UniverseSystemDto,
} from '@darkbeacon/shared';
import { api } from '../../lib/api';
import { Button, Input, SearchPicker, Select, type PickerOption, useToast } from '../../ui';
import { useRouteWatchActions, useWatchDm } from './api';
import styles from './routes.module.css';

/** A system a route alert leads to, as the picker shows it. */
export interface WatchTarget {
  solarSystemId: number;
  name: string;
}

interface SystemOption extends PickerOption {
  target: WatchTarget;
}

const RULES: ReadonlyArray<{ value: RouteWatchMode; label: string }> = [
  { value: 'highsec', label: 'High-sec only' },
  { value: 'nonull', label: 'No null-sec' },
  { value: 'shortest', label: 'Any route' },
];

/** The rule in a chip: "HS", "no NS", nothing for any route. */
const RULE_SHORT: Record<RouteWatchMode, string> = { highsec: ' HS', nonull: ' no NS', shortest: '' };

const RULE_TEXT: Record<RouteWatchMode, string> = {
  highsec: 'through high-sec only',
  nonull: 'without null-sec',
  shortest: 'any way',
};

const FROM: ReadonlyArray<{ value: RouteWatchFrom; label: string }> = [
  { value: 'chain', label: 'From any exit' },
  { value: 'home', label: 'From home' },
];

const HOURS: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'kept', label: 'Until I remove it' },
  { value: '1', label: 'For 1 hour' },
  { value: '4', label: 'For 4 hours' },
  { value: '12', label: 'For 12 hours' },
  { value: '24', label: 'For 24 hours' },
  { value: '72', label: 'For 3 days' },
];

/** Wormhole space (C1-C6, Thera, shattered, Drifter): no route alert leads there. */
const isWormholeClass = (c: number | null) => c !== null && ((c >= 1 && c <= 6) || (c >= 12 && c <= 18));

/** "in 23 h", "in 40 min": how long an alert has left. */
function left(expiresAt: number, now: number): string {
  const minutes = Math.max(1, Math.round((expiresAt - now) / 60_000));
  return minutes >= 90 ? `${Math.round(minutes / 60)} h` : `${minutes} min`;
}

/**
 * The route alerts as one quiet line of chips: where to, the limit and rule, and the route while
 * one is open ("Amarr ≤10 HS · 9j via Irnin"). × removes one; a map admin also sees others'.
 */
export function WatchChips({
  mapId,
  list,
  myAccountId,
}: {
  mapId: string;
  list: RouteWatchListDto;
  myAccountId: string | null;
}) {
  const toast = useToast();
  const { remove } = useRouteWatchActions(mapId, toast);
  // Rendered again whenever the list is read (every minute at most), close enough for hours left.
  const [now] = useState(() => Date.now());
  if (list.watches.length === 0) return null;
  return (
    <ul className={styles.watches} aria-label="Route alerts">
      {list.watches.map((watch) => {
        const mine = watch.accountId === myAccountId;
        const route = watch.route;
        return (
          <li
            key={watch.id}
            className={styles.watch}
            data-open={route ? true : undefined}
            title={watchTitle(watch, mine, now)}
          >
            <Bell aria-hidden className={styles.watchIcon} />
            <span className={styles.watchText}>
              {watch.target.name} ≤{watch.maxJumps}
              {RULE_SHORT[watch.mode]}
              {/* The jumps before the exit, so a narrow column cuts the exit's name, not the count. */}
              {route ? ` · ${route.jumps}j via ${route.mouth.name}` : ''}
              {mine ? '' : ` · ${watch.ownerName}`}
            </span>
            <button
              type="button"
              className={styles.watchRemove}
              aria-label={`Remove the route alert for ${watch.target.name}`}
              disabled={remove.isPending}
              onClick={() => remove.mutate(watch)}
            >
              <X aria-hidden />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function watchTitle(watch: RouteWatchDto, mine: boolean, now: number): string {
  const who = mine ? 'Your' : `${watch.ownerName}'s`;
  const chain = watch.from === 'chain';
  const limit = chain
    ? `at most ${watch.maxJumps} jumps from an exit of the chain`
    : `at most ${watch.maxJumps} jumps from home, the whole trip`;
  const route = watch.route;
  const state = route
    ? chain
      ? `Open: ${route.jumps} jumps from ${route.mouth.name}.`
      : `Open: ${route.jumps} jumps, ${route.wormholeJumps} wormhole jumps to ${route.mouth.name}, then ${route.gates} gates.`
    : 'No route within the limit yet.';
  const end = watch.kept ? 'Kept until removed.' : `Ends in ${left(watch.expiresAt, now)}.`;
  return `${who} route alert: ${watch.target.name} in ${limit}, ${RULE_TEXT[watch.mode]}. ${state} ${end}`;
}

/**
 * A new route alert: where to (a trade hub in one click, or any known-space system), at most how
 * many jumps, the rule, whether the jumps count from any exit of the chain or from home, and for
 * how long. A route that opens lands in the pilot's notifications.
 */
export function WatchForm({
  mapId,
  initial,
  home,
  hubs,
  onDone,
  cancellable = true,
}: {
  mapId: string;
  initial: WatchTarget | null;
  home: RouteWatchListDto['home'] | undefined;
  /** The trade hubs, offered as one-click destinations. */
  hubs: readonly HubDto[];
  /** Closes the form, after saving or on Cancel. */
  onDone(): void;
  /** Offer Cancel (not while the form is the only thing to show). */
  cancellable?: boolean;
}) {
  const toast = useToast();
  const { create } = useRouteWatchActions(mapId, toast);
  // Route alerts reach Discord only as a direct message to the person's linked account.
  const dm = useWatchDm(mapId).data?.dm;
  const [target, setTarget] = useState<SystemOption | null>(initial ? option(initial) : null);
  const [jumps, setJumps] = useState('10');
  const [mode, setMode] = useState<RouteWatchMode>('highsec');
  const [from, setFrom] = useState<RouteWatchFrom>('chain');
  const [hours, setHours] = useState('kept');
  const maxJumps = Number(jumps);
  const valid =
    target !== null && Number.isInteger(maxJumps) && maxJumps >= 1 && maxJumps <= ROUTE_WATCH_MAX_JUMPS;

  const submit = () => {
    if (!valid) return;
    create.mutate(
      {
        solarSystemId: target.target.solarSystemId,
        name: target.target.name,
        maxJumps,
        mode,
        from,
        hours: hours === 'kept' ? null : Number(hours),
      },
      {
        onSuccess: () => {
          setTarget(null);
          onDone();
        },
      },
    );
  };

  return (
    <form
      className={styles.watchForm}
      aria-label="New route alert"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      {hubs.length > 0 && (
        <div className={styles.watchHubs} role="group" aria-label="Trade hubs">
          {hubs.map((hub) => (
            <button
              key={hub.solarSystemId}
              type="button"
              className={styles.watchHub}
              aria-pressed={target?.target.solarSystemId === hub.solarSystemId}
              onClick={() => setTarget(option({ solarSystemId: hub.solarSystemId, name: hub.name }))}
            >
              {hub.name}
            </button>
          ))}
        </div>
      )}
      <SearchPicker<SystemOption>
        aria-label="Destination"
        placeholder="Or any system…"
        minLength={2}
        value={target}
        cacheKey={['watch-search']}
        empty="No known-space system by that name"
        search={async (text) => {
          const found = await api<UniverseSystemDto[]>(
            `${routes.universe.searchSystems.path}?${new URLSearchParams({ q: text, limit: '8' })}`,
          );
          return {
            options: found
              .filter((s) => !isWormholeClass(s.whClass))
              .map((s) => ({ ...option({ solarSystemId: s.id, name: s.name }), detail: s.regionName })),
          };
        }}
        onChange={setTarget}
      />
      <div className={styles.watchFields}>
        <label className={styles.watchJumps}>
          <span>At most</span>
          <Input
            size="sm"
            type="number"
            inputMode="numeric"
            min={1}
            max={ROUTE_WATCH_MAX_JUMPS}
            value={jumps}
            aria-label="Most jumps"
            onChange={(e) => setJumps(e.target.value)}
          />
          <span>jumps</span>
        </label>
        <Select
          size="sm"
          className={styles.watchSelect}
          aria-label="Route rule"
          value={mode}
          options={RULES}
          onValueChange={(v) => setMode(v as RouteWatchMode)}
        />
      </div>
      <div className={styles.watchFields}>
        <Select
          size="sm"
          className={styles.watchSelect}
          aria-label="Count the jumps"
          value={from}
          options={FROM}
          onValueChange={(v) => setFrom(v as RouteWatchFrom)}
        />
        <Select
          size="sm"
          className={styles.watchSelect}
          aria-label="How long"
          value={hours}
          options={HOURS}
          onValueChange={setHours}
        />
      </div>
      {dm === 'unlinked' && (
        <p className={styles.dmLine}>
          Link Discord to get this as a DM
          <Button size="sm" asChild>
            <a
              href={`${routes.auth.discordConnect.path}?${new URLSearchParams({
                returnTo: window.location.pathname + window.location.search,
              })}`}
            >
              Link Discord
            </a>
          </Button>
        </p>
      )}
      {dm === 'closed' && (
        <p className={styles.hint}>Discord refuses DMs from Darkbeacon: allow DMs from server members.</p>
      )}
      {from === 'home' && home === null && (
        <p className={styles.hint}>The map has no Home yet: mark one, or count from the chain.</p>
      )}
      <div className={styles.watchActions}>
        {cancellable && (
          <Button size="sm" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        )}
        <Button
          size="sm"
          variant="primary"
          type="submit"
          icon={<Bell />}
          disabled={!valid}
          loading={create.isPending}
        >
          Save alert
        </Button>
      </div>
    </form>
  );
}

function option(target: WatchTarget): SystemOption {
  return { key: String(target.solarSystemId), label: target.name, target };
}
