'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Settings } from 'lucide-react';
import type { MapSummaryDto, MeDto } from '@darkbeacon/shared';
import { orderedMaps, useCachedData } from '../lib/maps';
import { MAP_SETTINGS_PARAM, mapSettingsSections } from '../lib/map-settings';
import { mapPermissions } from '../lib/roles';
import { mapsKey, meKey } from '../lib/session-keys';
import { useMapSettings } from '../lib/useMapSettings';
import { Tooltip } from '../ui';
import styles from './AppShell.module.css';

/**
 * The map open at `pathname` (`/m/<slug>`), when the visitor has a settings section there:
 * managers change the map, everyone has their own view of it and its history.
 */
export function useManagedMap(pathname: string): MapSummaryDto | null {
  // The shell sits outside the page's HydrationBoundary: read what the page put in the cache.
  const maps = useCachedData<MapSummaryDto[]>(mapsKey);
  const slug = /^\/m\/([^/]+)\/?$/.exec(pathname)?.[1];
  const map = slug ? maps?.find((m) => m.slug === decodeURIComponent(slug)) : undefined;
  return map && mapSettingsSections(mapPermissions(map.role)).length > 0 ? map : null;
}

/**
 * Where Map settings leads: on a map with a settings section, that map's settings in a dialog over
 * it (`?settings=`); elsewhere (the jump planner, characters) the map opened last, settings open.
 */
export function useMapSettingsEntry():
  | { kind: 'open'; label: string; open: boolean; show(): void }
  | { kind: 'link'; label: string; href: string } {
  const map = useManagedMap(usePathname());
  const settings = useMapSettings();
  const maps = useCachedData<MapSummaryDto[]>(mapsKey);
  const me = useCachedData<MeDto | null>(meKey);
  if (map)
    return {
      kind: 'open',
      label: 'Map settings',
      open: settings.section !== null,
      show: () => settings.show(mapSettingsSections(mapPermissions(map.role))[0]!),
    };
  const last = orderedMaps(maps ?? [], me?.account.recentMapIds ?? []).find(
    (m) => mapSettingsSections(mapPermissions(m.role)).length > 0,
  );
  return {
    kind: 'link',
    label: last ? `Map settings: ${last.name}` : 'Map settings',
    href: last
      ? `/m/${encodeURIComponent(last.slug)}?${MAP_SETTINGS_PARAM}=${mapSettingsSections(mapPermissions(last.role))[0]!}`
      : '/',
  };
}

/** The rail's settings button, at the bottom of the rail above Help, on every page so the rail never shifts. */
export function MapSettingsRailButton() {
  const entry = useMapSettingsEntry();
  if (entry.kind === 'open')
    return (
      <Tooltip content="Map settings" side="right">
        <button
          type="button"
          className={styles.railLink}
          aria-label="Map settings"
          aria-haspopup="dialog"
          aria-expanded={entry.open}
          onClick={entry.show}
        >
          <Settings />
        </button>
      </Tooltip>
    );
  return (
    <Tooltip content={entry.label} side="right">
      <Link href={entry.href} className={styles.railLink} aria-label="Map settings">
        <Settings />
      </Link>
    </Tooltip>
  );
}
