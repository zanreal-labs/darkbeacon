'use client';

import { useState } from 'react';
import { BarChart3, ChevronDown, Search } from 'lucide-react';
import { pingPlace, type CharacterPresenceDto, type UniverseSystemDto } from '@darkbeacon/shared';
import { useEveEntities } from '../../lib/characters';
import { Button, DialogPanel, Input, SheetFooter, SheetHeader } from '../../ui';
import { usePlaceMap } from '../alerts/pingPlaces';
import { PilotRow } from '../widgets/LocalSection';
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

/**
 * Everyone tracked on the map, one line each in Local's row with the place instead of the ship:
 * online pilots first, offline ones behind a button under the list. A search field only once the
 * list is long. A click on a name centres the map on that pilot's system. `header={false}` leaves
 * the title to the phone sheet it is in.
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
  const rows = listed
    .map((c) => {
      const corp = c.corporationId ? groups.byId.get(c.corporationId) : undefined;
      const alliance = c.allianceId ? groups.byId.get(c.allianceId) : undefined;
      const name =
        c.solarSystemId !== null
          ? (universe.get(c.solarSystemId)?.name ?? placeMap?.nameOf(c.solarSystemId))
          : undefined;
      const where = c.solarSystemId !== null && name ? pingPlace(c.solarSystemId, placeMap, name) : undefined;
      return { c, corp, alliance, where };
    })
    .filter(
      ({ c, corp, alliance, where }) =>
        !q || haystack(c.name, corp?.name, corp?.ticker, alliance?.name, alliance?.ticker, where).includes(q),
    )
    .sort((a, b) => Number(b.c.online) - Number(a.c.online) || a.c.name.localeCompare(b.c.name));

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
        {rows.length > 0 ? (
          <ul className={styles.onMapList}>
            {rows.map(({ c, corp, alliance, where }) => {
              const type = c.shipTypeId !== null ? shipName(c.shipTypeId) : undefined;
              return (
                <PilotRow
                  key={c.characterId}
                  pilot={c}
                  group={alliance ?? corp}
                  ship={type ?? c.shipName ?? 'Ship unknown'}
                  shipType={type}
                  where={where}
                  onSelect={c.solarSystemId !== null ? () => onCenter(c.solarSystemId!) : undefined}
                />
              );
            })}
          </ul>
        ) : (
          <p className={styles.panelEmpty}>
            {all.length === 0
              ? 'Nobody is tracked on this map yet.'
              : q
                ? 'Nobody matches.'
                : 'Nobody is online.'}
          </p>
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
