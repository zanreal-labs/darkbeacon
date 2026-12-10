'use client';

import { useState } from 'react';
import { BarChart3, ChevronDown, Search } from 'lucide-react';
import {
  chainTree,
  pingPlace,
  type CharacterPresenceDto,
  type PlaceMap,
  type UniverseSystemDto,
} from '@darkbeacon/shared';
import { useEveEntities } from '../../lib/characters';
import { Badge, Button, DialogPanel, Input, SheetFooter, SheetHeader } from '../../ui';
import { usePlaceMap } from '../alerts/pingPlaces';
import { PilotPlace, PilotRow } from '../widgets/LocalSection';
import styles from './characters.module.css';

/** A list longer than this gets a search field. */
const SEARCH_FROM = 8;

/** "2 online": the count by the list's title. */
export function onTheMapSummary(characters: ReadonlyMap<number, CharacterPresenceDto>): string {
  return `${[...characters.values()].filter((c) => c.online).length} online`;
}

/** Lower-case words a row is found by: name, corporation and alliance names and tickers, place. */
function haystack(...parts: (string | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ').toLowerCase();
}

/** Pilots in one system: the place as the list writes it ("Whatever Bay (Home)"), then who is there. */
export interface PlaceGroup<T> {
  solarSystemId: number | null;
  place: string;
  rows: T[];
}

/**
 * Pilots by the system they are in, so "how many of ours are where" reads at a glance: Home first,
 * then the system with the most pilots, then the chain's order out of home, then by name; pilots
 * whose system is not known last. Inside a system, by name.
 */
export function groupByPlace<T extends { c: CharacterPresenceDto; where: string | undefined }>(
  rows: readonly T[],
  map: PlaceMap | null,
): PlaceGroup<T>[] {
  const groups = new Map<number | null, PlaceGroup<T>>();
  for (const row of rows) {
    const id = row.c.solarSystemId;
    const group = groups.get(id) ?? {
      solarSystemId: id,
      place: id === null ? 'Location unknown' : (row.where ?? String(id)),
      rows: [],
    };
    group.rows.push(row);
    groups.set(id, group);
  }
  const home = new Set(map?.systems.filter((s) => s.status === 'home').map((s) => s.solarSystemId));
  const chain = new Map<number, number>();
  if (map) {
    const { roots, steps } = chainTree(map.systems, map.connections);
    for (const id of [...roots.slice(0, 1), ...steps.map((s) => s.child), ...roots.slice(1)])
      if (!chain.has(id)) chain.set(id, chain.size);
  }
  const rank = (g: PlaceGroup<T>) =>
    g.solarSystemId === null ? Infinity : (chain.get(g.solarSystemId) ?? Number.MAX_SAFE_INTEGER);
  const sorted = [...groups.values()].sort(
    (a, b) =>
      Number(a.solarSystemId === null) - Number(b.solarSystemId === null) ||
      Number(home.has(b.solarSystemId!)) - Number(home.has(a.solarSystemId!)) ||
      b.rows.length - a.rows.length ||
      rank(a) - rank(b) ||
      a.place.localeCompare(b.place),
  );
  for (const g of sorted) g.rows.sort((a, b) => a.c.name.localeCompare(b.c.name));
  return sorted;
}

type Row = {
  c: CharacterPresenceDto;
  group: { name?: string | null; ticker?: string | null } | undefined;
  where: string | undefined;
};

/**
 * The systems of a list, each a header line (the place and how many pilots are there; a click
 * centres the map on it) over one `PilotRow` per pilot. Offline pilots are grouped the same way,
 * muted, with a quiet count.
 */
function PlaceGroups({
  groups,
  offline = false,
  showTicker,
  shipName,
  onCenter,
}: {
  groups: PlaceGroup<Row>[];
  offline?: boolean;
  showTicker: boolean;
  shipName(typeId: number): string | undefined;
  onCenter(solarSystemId: number): void;
}) {
  return (
    <div className={styles.places}>
      {groups.map((g) => {
        const count = g.rows.length;
        const heading = (
          <>
            <span className={styles.placeName}>
              <PilotPlace where={g.place} tooltip={false} />
            </span>
            <Badge variant={offline ? 'soft' : 'solid'} className={styles.placeCount}>
              {count}
            </Badge>
          </>
        );
        const label = `${g.place}: ${count} pilot${count === 1 ? '' : 's'}${offline ? ' offline' : ''}`;
        return (
          <section key={g.solarSystemId ?? 'unknown'} className={styles.place} aria-label={label}>
            {g.solarSystemId !== null ? (
              <button
                type="button"
                className={styles.placeHeader}
                data-offline={offline || undefined}
                aria-label={`${label}, show on the map`}
                onClick={() => onCenter(g.solarSystemId!)}
              >
                {heading}
              </button>
            ) : (
              <div className={styles.placeHeader} data-offline={offline || undefined}>
                {heading}
              </div>
            )}
            <ul className={styles.onMapList}>
              {g.rows.map(({ c, group }) => {
                const type = c.shipTypeId !== null ? shipName(c.shipTypeId) : undefined;
                return (
                  <PilotRow
                    key={c.characterId}
                    grouped
                    pilot={c}
                    group={showTicker ? group : undefined}
                    ship={type ?? c.shipName ?? 'Ship unknown'}
                    shipType={type}
                  />
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

/**
 * Everyone tracked on the map, grouped by the system they are in: each system a header with its
 * place and a count, its pilots under it (portrait, name, ship; a tap opens the pilot's links).
 * Online pilots first, offline ones behind a button under the list, grouped the same way. A search
 * field only once the list is long. `header={false}` leaves the title to the phone sheet it is in.
 */
export function OnTheMapPanel({
  mapId,
  characters,
  universe,
  shipName,
  onCenter,
  onShowActivity,
  header = true,
}: {
  mapId: string;
  characters: ReadonlyMap<number, CharacterPresenceDto>;
  universe: ReadonlyMap<number, UniverseSystemDto>;
  shipName(typeId: number): string | undefined;
  onCenter(solarSystemId: number): void;
  onShowActivity(): void;
  header?: boolean;
}) {
  const [query, setQuery] = useState('');
  const [showOffline, setShowOffline] = useState(false);
  const placeMap = usePlaceMap(mapId);
  const all = [...characters.values()];
  const groups = useEveEntities(all.flatMap((c) => [c.corporationId, c.allianceId]));
  const offline = all.filter((c) => !c.online).length;
  const listed = showOffline ? all : all.filter((c) => c.online);
  const searchable = listed.length > SEARCH_FROM;
  const q = searchable ? query.trim().toLowerCase() : '';
  const rows = all.map((c): Row & { corp?: { name?: string | null; ticker?: string | null } } => {
    const corp = c.corporationId ? groups.byId.get(c.corporationId) : undefined;
    const alliance = c.allianceId ? groups.byId.get(c.allianceId) : undefined;
    const name =
      c.solarSystemId !== null
        ? (universe.get(c.solarSystemId)?.name ?? placeMap?.nameOf(c.solarSystemId))
        : undefined;
    const where = c.solarSystemId !== null && name ? pingPlace(c.solarSystemId, placeMap, name) : undefined;
    return { c, corp, group: alliance ?? corp, where };
  });
  // A ticker everyone on the map shares says nothing: it shows only when the list mixes groups.
  const showTicker = new Set(rows.map((r) => r.group?.ticker ?? null)).size > 1;
  const found = rows.filter(
    ({ c, corp, group, where }) =>
      !q || haystack(c.name, corp?.name, corp?.ticker, group?.name, group?.ticker, where).includes(q),
  );
  const online = groupByPlace(
    found.filter((r) => r.c.online),
    placeMap,
  );
  const away = showOffline
    ? groupByPlace(
        found.filter((r) => !r.c.online),
        placeMap,
      )
    : [];

  return (
    <div className={styles.panel} data-bare={!header || undefined}>
      {header && (
        <div className={styles.panelHeader}>
          <strong>On the map</strong>
          <span>{onTheMapSummary(characters)}</span>
        </div>
      )}
      {searchable && (
        <div className={styles.panelTools}>
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search"
            aria-label="Search characters on the map"
            icon={<Search />}
          />
        </div>
      )}
      <div className={styles.panelBody}>
        {online.length > 0 ? (
          <PlaceGroups groups={online} showTicker={showTicker} shipName={shipName} onCenter={onCenter} />
        ) : (
          (away.length === 0 || !q) && (
            <p className={styles.panelEmpty}>
              {all.length === 0
                ? 'Nobody is tracked on this map yet.'
                : q
                  ? 'Nobody matches.'
                  : 'Nobody is online.'}
            </p>
          )
        )}
        {offline > 0 && (
          <div className={styles.offline} data-open={showOffline || undefined}>
            <Button
              variant="ghost"
              size="sm"
              aria-expanded={showOffline}
              trailingIcon={<ChevronDown className={styles.offlineChevron} />}
              onClick={() => setShowOffline(!showOffline)}
            >
              {showOffline ? 'Hide offline' : `Show ${offline} offline`}
            </Button>
          </div>
        )}
        {away.length > 0 && (
          <PlaceGroups
            groups={away}
            offline
            showTicker={showTicker}
            shipName={shipName}
            onCenter={onCenter}
          />
        )}
      </div>
      <div className={styles.panelFooter}>
        <Button size="sm" icon={<BarChart3 />} onClick={onShowActivity}>
          Character activity
        </Button>
      </div>
    </div>
  );
}

/**
 * On the map on phones: the list in the one bottom sheet (ui's Drawer), its title and count in the
 * sheet's header, Character activity in the sheet's band. Wider screens keep the popover under the
 * button.
 */
export function OnTheMapSheet({
  open,
  onOpenChange,
  ...panel
}: Omit<Parameters<typeof OnTheMapPanel>[0], 'header'> & {
  open: boolean;
  onOpenChange(open: boolean): void;
}) {
  return (
    <DialogPanel
      open={open}
      onOpenChange={onOpenChange}
      width={360}
      aria-describedby={undefined}
      // The sheet itself takes the focus: no keyboard popping up for the search field.
      onOpenAutoFocus={(e) => {
        e.preventDefault();
        (e.currentTarget as HTMLElement | null)?.focus();
      }}
    >
      <SheetHeader title="On the map" summary={onTheMapSummary(panel.characters)} />
      <OnTheMapPanel {...panel} header={false} />
      <SheetFooter>
        <Button icon={<BarChart3 />} onClick={panel.onShowActivity}>
          Character activity
        </Button>
      </SheetFooter>
    </DialogPanel>
  );
}
