'use client';

import { SearchPicker, type PickerOption } from '../ui';
import { SecPill } from './JumpPanel';
import { searchSystems, type StarModel } from './model';
import styles from './jump.module.css';

interface SystemOption extends PickerOption {
  index: number;
}

/**
 * The star map's own search: a system picked is flown to and opened. Before anything is typed it
 * offers my favourites.
 */
export function MapSearch({
  model,
  favourites,
  onPick,
}: {
  model: StarModel;
  /** Star model indexes of my favourite systems. */
  favourites: readonly number[];
  onPick(system: number): void;
}) {
  const option = (i: number, detail?: string): SystemOption => ({
    key: String(model.ids[i]),
    index: i,
    label: model.names[i]!,
    leading: <SecPill security={model.security[i]!} />,
    detail: detail ?? model.regionNames[model.regionOf[i]!],
  });
  const search = async (text: string) => ({
    options: text.trim()
      ? searchSystems(model, text, 8).map((i) => option(i))
      : favourites.slice(0, 8).map((i) => option(i, `${model.regionNames[model.regionOf[i]!]}, Favourite`)),
  });
  return (
    <div className={styles.mapSearch}>
      <SearchPicker<SystemOption>
        value={null}
        onChange={(o) => o && onPick(o.index)}
        search={search}
        cacheKey={['star-map-search', favourites.join(',')]}
        minLength={0}
        debounce={0}
        placeholder="Find a system"
        aria-label="Find a system on the map"
      />
    </div>
  );
}
