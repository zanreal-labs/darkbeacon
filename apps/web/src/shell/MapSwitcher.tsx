'use client';

import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Check, ChevronsUpDown, LayoutList, Plus, Search, Settings, Star, StarOff } from 'lucide-react';
import { POCHVEN_MAP, type MapDto, type MapSummaryDto, type MeDto } from '@darkbeacon/shared';
import { mapSettingsSections } from '../lib/map-settings';
import { orderedMaps, useCachedData, useEnsureMaps, useSetDefaultMap } from '../lib/maps';
import { mapPermissions } from '../lib/roles';
import { mapKey, mapsKey, meKey } from '../lib/session-keys';
import { useMapSettings } from '../lib/useMapSettings';
import { CreateMapDialog } from '../screens/HomePage';
import {
  IconButton,
  Input,
  Kbd,
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverTrigger,
  Skeleton,
  useToast,
} from '../ui';
import styles from './AppShell.module.css';

/** How many of the pilot's maps the switcher lists before "All maps" (typing searches them all). */
const LISTED = 8;

/** A row of the switcher: a map to open, or one of its actions. */
interface Row {
  key: string;
  label: string;
  /** Muted after the name (EVE-Scout's hub maps). */
  note?: string;
  /** Before the label (the actions' icons). */
  icon?: ReactNode;
  /** The map open now: a check on the right. */
  current?: boolean;
  action?: boolean;
  run(): void;
}

/**
 * The map in the top bar, as Vercel's team switcher: the map's name and a chevrons button, both
 * opening a panel with a search field ("Maps", focused, Esc closes), the maps (the recent ones,
 * then EVE-Scout's hubs; typing searches every map by name, the current one checked) and under a
 * line the actions: Open this map first (the default map's star lives only here), Map settings
 * for managers, All maps and New map. The arrows and Enter pick a row.
 */
export function MapSwitcher({ slug }: { slug: string }) {
  const router = useRouter();
  const toast = useToast();
  // The shell sits outside the page's HydrationBoundary: read what the page put in the cache.
  const maps = useCachedData<MapSummaryDto[]>(mapsKey);
  const me = useCachedData<MeDto | null>(meKey);
  const ensureMaps = useEnsureMaps();
  const star = useSetDefaultMap();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [creating, setCreating] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const current = maps?.find((m) => m.slug === slug);
  // A map an instance admin views without a rule is not in their list: its name comes from the page.
  const opened = useCachedData<MapDto>(mapKey(slug));
  const name = current?.name ?? (opened?.adminView ? opened.name : undefined);
  const defaultId = me?.account.defaultMapId ?? null;
  const starred = current !== undefined && defaultId === current.id;
  const settings = useMapSettings();
  const sections = mapSettingsSections(mapPermissions(current?.role));

  const q = query.trim().toLowerCase();
  const matches = (label: string) => q === '' || label.toLowerCase().includes(q);
  const all = maps ?? [];
  // The hub maps (Thera, Turnur, Pochven) are always there, after the maps opened recently.
  const own = orderedMaps(
    all.filter((m) => m.kind !== 'hub' && matches(m.name)),
    me?.account.recentMapIds,
  ).slice(0, q === '' ? LISTED : undefined);
  const hubs = all.filter((m) => m.kind === 'hub' && matches(m.name));
  const mapRow = (m: MapSummaryDto, note?: string): Row => ({
    key: `map:${m.id}`,
    label: m.name,
    note,
    current: m.id === current?.id,
    run: () => m.id !== current?.id && router.push(`/m/${m.slug}`),
  });
  const actions: Row[] = [];
  if (current) {
    actions.push({
      key: 'star',
      label: starred ? 'Stop opening this map first' : 'Open this map first',
      icon: starred ? <StarOff /> : <Star />,
      action: true,
      run: () =>
        star.mutate(starred ? null : current.id, {
          onSuccess: () =>
            toast({ title: starred ? 'No default map' : `${current.name} opens first`, tone: 'success' }),
          onError: () => toast({ title: 'Could not change the default map', tone: 'danger' }),
        }),
    });
    if (sections[0])
      actions.push({
        key: 'settings',
        label: 'Map settings',
        icon: <Settings />,
        action: true,
        run: () => settings.show(sections[0]!),
      });
  }
  actions.push(
    { key: 'all', label: 'All maps', icon: <LayoutList />, action: true, run: () => router.push('/maps') },
    { key: 'new', label: 'New map', icon: <Plus />, action: true, run: () => setCreating(true) },
  );
  const mapRows = [
    ...own.map((m) => mapRow(m)),
    ...hubs.map((m) => mapRow(m, m.name === POCHVEN_MAP ? undefined : 'EVE-Scout')),
  ];
  const actionRows = actions.filter((a) => matches(a.label));
  const rows = [...mapRows, ...actionRows];
  const at = Math.min(active, Math.max(rows.length - 1, 0));

  const change = (next: boolean) => {
    setOpen(next);
    setQuery('');
    setActive(0);
    if (next && !maps) void ensureMaps();
  };
  const pick = (row: Row) => {
    change(false);
    row.run();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive(Math.min(at + 1, rows.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive(Math.max(at - 1, 0));
    } else if (e.key === 'Enter' && rows[at]) {
      e.preventDefault();
      pick(rows[at]);
    }
  };
  const row = (r: Row) => {
    const i = rows.indexOf(r);
    return (
      <div
        key={r.key}
        id={`${listId}-${i}`}
        role="option"
        aria-selected={i === at}
        data-active={i === at || undefined}
        className={styles.switcherRow}
        onMouseDown={(e) => e.preventDefault()}
        onMouseEnter={() => setActive(i)}
        onClick={() => pick(r)}
      >
        {r.action && <span className={styles.switcherIcon}>{r.icon}</span>}
        <span className={styles.switcherLabel}>{r.label}</span>
        {r.note && <span className={styles.switcherNote}>{r.note}</span>}
        {r.current && <Check className={styles.switcherCheck} aria-label="Open now" />}
      </div>
    );
  };

  return (
    <>
      <Popover open={open} onOpenChange={change}>
        <PopoverAnchor asChild>
          <div className={styles.switcher}>
            <PopoverTrigger className={styles.switcherName} aria-label={`Map: ${name ?? slug}`}>
              {name ?? <Skeleton width={96} height={12} />}
            </PopoverTrigger>
            <PopoverTrigger asChild>
              <IconButton size="sm" label="Switch map" tooltip={false} icon={<ChevronsUpDown />} />
            </PopoverTrigger>
          </div>
        </PopoverAnchor>
        <PopoverContent
          align="start"
          className={styles.switcherPanel}
          aria-label="Switch map"
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            inputRef.current?.focus();
          }}
        >
          <div className={styles.switcherSearch}>
            <Input
              ref={inputRef}
              icon={<Search aria-hidden />}
              trailing={<Kbd>Esc</Kbd>}
              placeholder="Maps"
              aria-label="Find a map"
              role="combobox"
              aria-expanded
              aria-controls={listId}
              aria-activedescendant={rows[at] ? `${listId}-${at}` : undefined}
              autoComplete="off"
              spellCheck={false}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActive(0);
              }}
              onKeyDown={onKeyDown}
            />
          </div>
          <div id={listId} role="listbox" aria-label="Maps" className={styles.switcherList}>
            {mapRows.map(row)}
            {mapRows.length === 0 && maps && <p className={styles.switcherEmpty}>No map by that name</p>}
            {actionRows.length > 0 && <div className={styles.switcherDivider} role="separator" />}
            {actionRows.map(row)}
          </div>
        </PopoverContent>
      </Popover>
      <CreateMapDialog open={creating} onOpenChange={setCreating} />
    </>
  );
}
