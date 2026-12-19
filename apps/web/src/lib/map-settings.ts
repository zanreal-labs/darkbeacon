/**
 * Map settings open in a dialog over the live map. Which section is open lives in `?settings=` on
 * the map's own address, so a section can be linked and survives a reload.
 */
export const MAP_SETTINGS_PARAM = 'settings';

export const MAP_SETTINGS_SECTIONS = [
  'general',
  'automap',
  'access',
  'characters',
  'sharing',
  'public',
  'labels',
  'tags',
  'bookmarks',
  'signatures',
  'routes',
  'bridges',
  'discord',
  'webhooks',
  'import',
  'transfer',
  'tracking',
  'view',
  'history',
  'scanning',
  'danger',
] as const;
export type MapSettingsSection = (typeof MAP_SETTINGS_SECTIONS)[number];

/**
 * A person's own settings, not the map's: Tracking (from the characters dialog) and Map view (from
 * the layout menu) open over the map on their own. `?settings=tracking` and `?settings=view`, as
 * old links have them, still open them.
 */
export const PERSONAL_SECTIONS: readonly MapSettingsSection[] = ['tracking', 'view'];

/** Whether `section` is one of a person's own settings (`PERSONAL_SECTIONS`). */
export function isPersonalSection(section: string | null): section is 'tracking' | 'view' {
  return (PERSONAL_SECTIONS as readonly (string | null)[]).includes(section);
}

/** What everyone on the map has: who scanned what, and the map's history. */
const FOR_EVERYONE: readonly MapSettingsSection[] = ['history', 'scanning'];

/** What managers may change; every other section is for the map's admins. */
const FOR_MANAGERS: readonly MapSettingsSection[] = [
  'access',
  'characters',
  'labels',
  'tags',
  'bookmarks',
  'routes',
  'bridges',
  'import',
  'transfer',
  ...FOR_EVERYONE,
];

/** The sections someone with these rights sees in map settings, in order (viewers: the history). */
export function mapSettingsSections(can: { manage: boolean; admin: boolean }): MapSettingsSection[] {
  const own = MAP_SETTINGS_SECTIONS.filter((s) => !PERSONAL_SECTIONS.includes(s));
  if (can.admin) return own;
  return own.filter((s) => (can.manage ? FOR_MANAGERS : FOR_EVERYONE).includes(s));
}

/** Tabs of the old settings page (`/m/<slug>/settings?tab=`) that have another name now. */
const RENAMED: Record<string, MapSettingsSection> = { notifications: 'discord' };

/** The section an old `?tab=` value stands for (General when it names none). */
export function sectionOfTab(tab: string | null): MapSettingsSection {
  if (!tab) return 'general';
  if (Object.hasOwn(RENAMED, tab)) return RENAMED[tab]!;
  return (MAP_SETTINGS_SECTIONS as readonly string[]).includes(tab) ? (tab as MapSettingsSection) : 'general';
}

/** The map with its settings open on `section`. */
export function mapSettingsHref(slug: string, section: MapSettingsSection = 'general'): string {
  return `/m/${slug}?${MAP_SETTINGS_PARAM}=${section}`;
}

/** `/m/<slug>/settings` (the old settings page): where it lives now, or null for other paths. */
export function movedSettingsPath(pathname: string, search: URLSearchParams): string | null {
  const match = /^\/m\/([^/]+)\/settings\/?$/.exec(pathname);
  if (!match) return null;
  return mapSettingsHref(match[1]!, sectionOfTab(search.get('tab')));
}
