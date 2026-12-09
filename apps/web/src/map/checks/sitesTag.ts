import { DEFAULT_TAGS, type LabelDto } from '@darkbeacon/shared';
import { checkTitle, type CheckResult } from './compute';

const DEFAULT_SITES = DEFAULT_TAGS.find((t) => t.id === 'sites')!;

/** The map's Sites tag (by its id, else its name), or the default one when the map has none. */
export function sitesTagOf(tags: readonly LabelDto[]): LabelDto {
  return (
    tags.find((t) => t.id === DEFAULT_SITES.id) ??
    tags.find((t) => t.name.trim().toLowerCase() === 'sites') ??
    DEFAULT_SITES
  );
}

/**
 * What the Sites tag says on each system that answers a site check: each check and its sites, a
 * line each ("Gas within 3 jumps: 2 sites (Vast Frontier Reservoir)").
 */
export function siteMarks(results: readonly CheckResult[]): Map<number, string> {
  const lines = new Map<number, string[]>();
  for (const result of results) {
    for (const s of result.systems) {
      const names = s.names.length > 0 ? ` (${s.names.join(', ')})` : '';
      const line = `${checkTitle(result.check)}: ${s.count} ${s.count === 1 ? 'site' : 'sites'}${names}`;
      lines.set(s.solarSystemId, [...(lines.get(s.solarSystemId) ?? []), line]);
    }
  }
  return new Map([...lines].map(([id, l]) => [id, l.join('\n')]));
}

/**
 * A system's Tags with Sites when it answers a site check (`mark`, its tooltip): added, or the one
 * it carries already saying which checks.
 */
export function withSites(
  own: readonly LabelDto[],
  mark: string | undefined,
  tags: readonly LabelDto[],
): LabelDto[] {
  if (!mark) return [...own];
  const tag = { ...sitesTagOf(tags), description: mark };
  return own.some((t) => t.id === tag.id) ? own.map((t) => (t.id === tag.id ? tag : t)) : [...own, tag];
}
