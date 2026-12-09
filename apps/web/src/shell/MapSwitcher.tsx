'use client';

import { useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Check, ChevronDown, LayoutList, Plus, Settings, Star, StarOff } from 'lucide-react';
import type { MapSummaryDto, MeDto } from '@darkbeacon/shared';
import { mapSettingsSections } from '../lib/map-settings';
import { orderedMaps, useCachedData, useEnsureMaps, useSetDefaultMap } from '../lib/maps';
import { mapPermissions } from '../lib/roles';
import { mapsKey, meKey } from '../lib/session-keys';
import { useMapSettings } from '../lib/useMapSettings';
import { CreateMapDialog } from '../screens/HomePage';
import { SearchPicker, useToast, type PickerOption } from '../ui';
import styles from './AppShell.module.css';

/** How many of the pilot's maps the switcher lists before "All maps" (typing searches them all). */
const LISTED = 8;

/** A row of the switcher: a map to open, or one of its actions. */
interface SwitcherOption extends PickerOption {
  run(): void;
}

/**
 * The map name in the top bar, as a combobox: a click lists the maps opened recently (the
 * current one checked, the default one starred) and EVE-Scout's hub maps, typing filters every map
 * by name, the arrows and Enter open one. Below the maps, as before: the star for the map `/`
 * opens, the map's settings (managers; phones have no rail), All maps and New map.
 */
export function MapSwitcher({ slug }: { slug: string }) {
  const router = useRouter();
  const toast = useToast();
  // The shell sits outside the page's HydrationBoundary: read what the page put in the cache.
  const maps = useCachedData<MapSummaryDto[]>(mapsKey);
  const me = useCachedData<MeDto | null>(meKey);
  const ensureMaps = useEnsureMaps();
  const star = useSetDefaultMap();
  const [creating, setCreating] = useState(false);
  const current = maps?.find((m) => m.slug === slug);
  const defaultId = me?.account.defaultMapId ?? null;
  const starred = current !== undefined && defaultId === current.id;
  const settings = useMapSettings();
  const sections = mapSettingsSections(mapPermissions(current?.role));
  const name = current?.name ?? slug;

  const search = async (text: string) => {
    const all = maps ?? (await ensureMaps()) ?? [];
    const q = text.trim().toLowerCase();
    const matches = (label: string) => q === '' || label.toLowerCase().includes(q);
    // The hub maps (Thera, Turnur) are always there, after the maps opened recently.
    const own = orderedMaps(
      all.filter((m) => m.kind !== 'hub' && matches(m.name)),
      me?.account.recentMapIds,
    ).slice(0, q === '' ? LISTED : undefined);
    const hubs = all.filter((m) => m.kind === 'hub' && matches(m.name));
    const mapOption = (m: MapSummaryDto, detail?: string): SwitcherOption => ({
      key: `map:${m.id}`,
      label: m.name,
      detail: detail ?? null,
      leading: icon(
        m.id === current?.id ? (
          <Check />
        ) : m.id === defaultId ? (
          <Star className={styles.switcherStar} aria-label="default" />
        ) : null,
      ),
      run: () => m.id !== current?.id && router.push(`/m/${m.slug}`),
    });
    const actions: SwitcherOption[] = [];
    if (current) {
      actions.push({
        key: 'star',
        label: starred ? 'Stop opening this map first' : 'Open this map first',
        leading: icon(starred ? <StarOff /> : <Star />),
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
          leading: icon(<Settings />),
          run: () => settings.show(sections[0]!),
        });
    }
    actions.push(
      { key: 'all', label: 'All maps', leading: icon(<LayoutList />), run: () => router.push('/maps') },
      { key: 'new', label: 'New map', leading: icon(<Plus />), run: () => setCreating(true) },
    );
    return {
      options: [
        ...own.map((m) => mapOption(m)),
        ...hubs.map((m) => mapOption(m, 'EVE-Scout')),
        ...actions.filter((a) => matches(a.label)),
      ],
    };
  };

  return (
    <>
      <SearchPicker<SwitcherOption>
        className={styles.switcherPicker}
        listMinWidth={280}
        value={null}
        onChange={(option) => option?.run()}
        search={search}
        cacheKey={['map-switcher', slug, defaultId, starred, maps?.length ?? 0, sections[0] ?? null]}
        minLength={0}
        debounce={0}
        placeholder={name}
        empty="No map by that name"
        aria-label={`Map: ${name}. Switch map`}
        trailing={
          <>
            {starred && <Star className={styles.switcherStar} aria-label="Your default map" />}
            <ChevronDown className={styles.switcherChevron} aria-hidden />
          </>
        }
      />
      <CreateMapDialog open={creating} onOpenChange={setCreating} />
    </>
  );
}

/** A row's icon, or the same room left empty so names line up. */
function icon(node: ReactNode) {
  return <span className={styles.switcherIcon}>{node}</span>;
}
