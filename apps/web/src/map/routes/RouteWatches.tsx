'use client';

import { useEffect, useState, type ReactElement } from 'react';
import { Bell, X } from 'lucide-react';
import {
  ROUTE_WATCH_MAX_JUMPS,
  routes,
  type RouteWatchDto,
  type RouteWatchListDto,
  type RouteWatchMode,
  type UniverseSystemDto,
} from '@darkbeacon/shared';
import { api } from '../../lib/api';
import {
  Button,
  Checkbox,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  SearchPicker,
  type PickerOption,
  useToast,
} from '../../ui';
import { mapPopups } from '../mapPopups';
import { NodeHint } from '../NodeIntel';
import { alertRequest, alertText, useRouteWatchActions, useWatchDm } from './api';
import styles from './routes.module.css';

/** A system a route alert leads to, as the picker shows it. */
export interface WatchTarget {
  solarSystemId: number;
  name: string;
}

interface SystemOption extends PickerOption {
  target: WatchTarget;
}

/** The rule in a chip: "HS", "no NS", nothing for any route. */
const RULE_SHORT: Record<RouteWatchMode, string> = { highsec: ' HS', nonull: ' no NS', shortest: '' };

const RULE_TEXT: Record<RouteWatchMode, string> = {
  highsec: 'through high-sec only',
  nonull: 'without null-sec',
  shortest: 'any way',
};

/** Wormhole space (C1-C6, Thera, shattered, Drifter): no route alert leads there. */
const isWormholeClass = (c: number | null) => c !== null && ((c >= 1 && c <= 6) || (c >= 12 && c <= 18));

/** "in 23 h", "in 40 min": how long an alert has left. */
function left(expiresAt: number, now: number): string {
  const minutes = Math.max(1, Math.round((expiresAt - now) / 60_000));
  return minutes >= 90 ? `${Math.round(minutes / 60)} h` : `${minutes} min`;
}

/**
 * The viewer's own route alerts as one quiet line of chips: where to, the limit and rule, and the
 * route while one is open ("Amarr ≤10 HS, 9j via Irnin"). × removes one. Others' alerts (which a
 * map admin is sent too) are theirs alone and never shown.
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
  const own = list.watches.filter((w) => w.accountId === myAccountId);
  if (own.length === 0) return null;
  return (
    <ul className={styles.watches} aria-label="Route alerts">
      {own.map((watch) => {
        const mine = watch.accountId === myAccountId;
        const route = watch.route;
        return (
          <NodeHint key={watch.id} text={watchTitle(watch, mine, now)}>
            <li className={styles.watch} data-open={route ? true : undefined}>
              <Bell aria-hidden className={styles.watchIcon} />
              <span className={styles.watchText}>
                {watch.target.name} ≤{watch.maxJumps}
                {RULE_SHORT[watch.mode]}
                {/* The jumps before the exit, so a narrow column cuts the exit's name, not the count. */}
                {route ? `, ${route.jumps}j via ${route.mouth.name}` : ''}
                {mine ? '' : `, ${watch.ownerName}`}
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
          </NodeHint>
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

/** The jumps a new alert offers: one fewer than now, at most 5; 5 without a route. */
export function defaultAlertJumps(jumps: number | null | undefined): number {
  return jumps !== null && jumps !== undefined && jumps > 1 ? Math.min(5, jumps - 1) : 5;
}

/**
 * The one way to set a route alert: a small popover, "Notify me when Amarr is within [5] jumps",
 * High-sec only, and Notify me. Over an alert of mine for the system it shows its limit with Save
 * and Remove. Without `target` it starts with a system picker (the Alerts tab's Add alert). A new
 * alert counts from any exit of the chain and stays until removed; saving one keeps how it counted
 * and how long it stays. Opening it closes every other popup of the map until it closes.
 */
export function AlertPopover({
  mapId,
  target,
  mine,
  jumps,
  open,
  onOpenChange,
  align = 'end',
  hint,
  children,
}: {
  mapId: string;
  /** The system it is for; null asks for one first. */
  target: WatchTarget | null;
  /** My alerts on the map: the one for the system, if any, is edited instead. */
  mine: readonly RouteWatchDto[];
  /** The jumps there now, for the default limit. */
  jumps?: number | null | undefined;
  open: boolean;
  onOpenChange(open: boolean): void;
  align?: 'start' | 'end';
  /** Our tooltip on the button (the map shows no native titles). */
  hint?: string;
  /** The button that opens it. */
  children: ReactElement;
}) {
  useEffect(() => {
    if (!open) return;
    mapPopups.setMenu(true);
    return () => mapPopups.setMenu(false);
  }, [open]);
  const trigger = <PopoverTrigger asChild>{children}</PopoverTrigger>;
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      {hint ? <NodeHint text={hint}>{trigger}</NodeHint> : trigger}
      <PopoverContent width={360} align={align} className={styles.alertPop}>
        {open && (
          <AlertForm
            mapId={mapId}
            target={target}
            mine={mine}
            jumps={jumps}
            onDone={() => onOpenChange(false)}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}

function AlertForm({
  mapId,
  target: given,
  mine,
  jumps: now,
  onDone,
}: {
  mapId: string;
  target: WatchTarget | null;
  mine: readonly RouteWatchDto[];
  jumps?: number | null | undefined;
  onDone(): void;
}) {
  const toast = useToast();
  const { create, remove } = useRouteWatchActions(mapId, toast);
  const [picked, setPicked] = useState<SystemOption | null>(given ? option(given) : null);
  const target = picked?.target ?? null;
  const existing = target ? mine.find((w) => w.target.solarSystemId === target.solarSystemId) : undefined;
  const [jumps, setJumps] = useState(() => String(existing?.maxJumps ?? defaultAlertJumps(now)));
  const [highsec, setHighsec] = useState(existing ? existing.mode === 'highsec' : true);
  const pick = (next: SystemOption | null) => {
    setPicked(next);
    const had = next && mine.find((w) => w.target.solarSystemId === next.target.solarSystemId);
    if (had) {
      setJumps(String(had.maxJumps));
      setHighsec(had.mode === 'highsec');
    }
  };
  const maxJumps = Number(jumps);
  const valid =
    target !== null && Number.isInteger(maxJumps) && maxJumps >= 1 && maxJumps <= ROUTE_WATCH_MAX_JUMPS;
  const busy = create.isPending || remove.isPending;

  const submit = () => {
    if (!valid) return;
    const mode: RouteWatchMode = highsec
      ? 'highsec'
      : existing && existing.mode !== 'highsec'
        ? existing.mode
        : 'shortest';
    create.mutate(
      {
        ...(existing ? alertRequest(existing) : { from: 'chain' as const, hours: null }),
        solarSystemId: target.solarSystemId,
        name: target.name,
        maxJumps,
        mode,
        replaces: existing ?? null,
      },
      { onSuccess: onDone },
    );
  };

  return (
    <form
      className={styles.alertForm}
      aria-label={existing ? `Route alert for ${existing.target.name}` : 'New route alert'}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      {!given && (
        <SearchPicker<SystemOption>
          aria-label="System"
          placeholder="System name"
          minLength={2}
          value={picked}
          cacheKey={['watch-search']}
          empty="No known-space system by that name"
          search={searchKnownSpace}
          onChange={pick}
        />
      )}
      <label className={styles.alertLine}>
        <span>Notify me when {target?.name ?? 'it'} is within</span>
        <Input
          type="number"
          inputMode="numeric"
          min={1}
          max={ROUTE_WATCH_MAX_JUMPS}
          value={jumps}
          aria-label="Jumps at most"
          className={styles.alertJumps}
          onChange={(e) => setJumps(e.target.value)}
        />
        <span>jumps</span>
      </label>
      <Checkbox checked={highsec} onCheckedChange={setHighsec} label="High-sec only" />
      <DmLine mapId={mapId} />
      <div className={styles.alertActions}>
        {existing && (
          <Button
            variant="secondary"
            disabled={busy}
            loading={remove.isPending}
            onClick={() => remove.mutate(existing, { onSuccess: onDone })}
          >
            Remove
          </Button>
        )}
        <Button
          variant="primary"
          type="submit"
          icon={<Bell />}
          disabled={!valid || busy}
          loading={create.isPending}
        >
          {existing ? 'Save' : 'Notify me'}
        </Button>
      </div>
    </form>
  );
}

/**
 * Where an alert reaches me besides the bell: without a linked Discord account, one line that it
 * comes to the bell and a button to link Discord for a DM; when Discord refuses DMs, how to allow
 * them. Nothing when the map has no Discord notifier.
 */
function DmLine({ mapId }: { mapId: string }) {
  const dm = useWatchDm(mapId).data?.dm;
  if (dm === 'unlinked')
    return (
      <p className={styles.dmLine}>
        <span>Alerts come to the bell.</span>
        <Button asChild>
          <a
            href={`${routes.auth.discordConnect.path}?${new URLSearchParams({
              returnTo: window.location.pathname + window.location.search,
            })}`}
          >
            Link Discord
          </a>
        </Button>
      </p>
    );
  if (dm === 'closed')
    return <p className={styles.hint}>Discord refuses DMs from Darkbeacon: allow DMs from server members.</p>;
  return null;
}

/**
 * A destination row's bell: on hover (always on phones) it offers an alert for the system; filled,
 * always shown, when I have one, and then opens it to change or remove.
 */
export function RowBell({
  mapId,
  target,
  jumps,
  mine,
  open,
  onOpenChange,
}: {
  mapId: string;
  target: WatchTarget;
  jumps: number | null;
  mine: readonly RouteWatchDto[];
  open: boolean;
  onOpenChange(open: boolean): void;
}) {
  const alert = mine.find((w) => w.target.solarSystemId === target.solarSystemId);
  const hint = alert
    ? `Alert: ${alertText(target.name, alert.maxJumps)}`
    : `Notify me when ${target.name} is close`;
  return (
    <AlertPopover
      mapId={mapId}
      target={target}
      mine={mine}
      jumps={jumps}
      open={open}
      onOpenChange={onOpenChange}
      hint={hint}
    >
      <button
        type="button"
        className={styles.rowBell}
        data-set={alert ? true : undefined}
        aria-label={alert ? `Change the alert for ${target.name}` : `Notify me about ${target.name}`}
      >
        <Bell aria-hidden />
      </button>
    </AlertPopover>
  );
}

async function searchKnownSpace(text: string) {
  const found = await api<UniverseSystemDto[]>(
    `${routes.universe.searchSystems.path}?${new URLSearchParams({ q: text, limit: '8' })}`,
  );
  return {
    options: found
      .filter((s) => !isWormholeClass(s.whClass))
      .map((s) => ({ ...option({ solarSystemId: s.id, name: s.name }), detail: s.regionName })),
  };
}

function option(target: WatchTarget): SystemOption {
  return { key: String(target.solarSystemId), label: target.name, target };
}
