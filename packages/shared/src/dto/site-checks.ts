import { z } from 'zod';

/**
 * Site checks: what a pilot is looking for on a map ("gas within 2 jumps", "Rampant sites in
 * home"), kept per account and map with the rest of the map preferences. The map screen counts the
 * matching sites from the pilot's home system outwards; nothing is computed on the server.
 */

/** The site categories a check can ask for: the signature groups that are sites. */
export const SiteCheckGroup = z.enum(['gas', 'relic', 'data', 'ore', 'combat']);
export type SiteCheckGroup = z.infer<typeof SiteCheckGroup>;

export const SITE_CHECK_GROUP_LABEL: Record<SiteCheckGroup, string> = {
  gas: 'Gas',
  relic: 'Relic',
  data: 'Data',
  ore: 'Ore',
  combat: 'Combat',
};

/** Farthest a check looks, in jumps from home (typed in, 0 to 30). */
export const SITE_CHECK_MAX_JUMPS = 30;
/** Most checks one pilot keeps on one map. */
export const SITE_CHECKS_MAX = 12;
/** Longest name part a check matches ("Rampant", "Vast Frontier Reservoir"). */
export const SITE_CHECK_NAME_MAX = 64;

export const SiteCheckDto = z
  .object({
    /** Chosen by the browser; unique within the pilot's checks. */
    id: z.string().trim().min(1).max(40),
    /** The site category; null matches any site whose name matches. */
    group: SiteCheckGroup.nullable(),
    /** Part of the site's name, any case ("Rampant"); null matches every site of the group. */
    name: z.string().trim().max(SITE_CHECK_NAME_MAX).nullable(),
    /** How far from home it looks: 0 is home only. */
    maxJumps: z.number().int().min(0).max(SITE_CHECK_MAX_JUMPS),
  })
  .refine((c) => c.group !== null || (c.name ?? '') !== '', {
    message: 'a check needs a site category or part of a name',
    path: ['group'],
  });
export type SiteCheckDto = z.infer<typeof SiteCheckDto>;

/**
 * The category a text names when it is a category and not a site's name: "gas", "Gas site",
 * "relic sites" (as pilots say it and the EVE client prints it), or "any" for "site", "any site".
 * Null for anything else ("Rampant", "Perimeter Reservoir").
 */
export function siteCheckCategoryOf(text: string): SiteCheckGroup | 'any' | null {
  const words = text.trim().toLowerCase().replace(/\s+/g, ' ');
  if (/^(?:any(?: sites?)?|sites?)$/.test(words)) return 'any';
  const named = /^(gas|relic|data|ore|combat)(?: sites?)?$/.exec(words)?.[1];
  return named ? SiteCheckGroup.parse(named) : null;
}

/**
 * A check as it is meant, read from storage or a form: a name that is only a category ("Gas site"
 * typed into the name of a gas check) filters nothing, so it is no name; a name-only check whose
 * name is a category becomes a check of that category. A blank name is no name. Applied when checks
 * are read and saved, so stored checks need no migration.
 */
export function normalizeSiteCheck(check: SiteCheckDto): SiteCheckDto {
  const name = check.name?.trim() ? check.name.trim() : null;
  const category = name === null ? null : siteCheckCategoryOf(name);
  if (category === null) return name === check.name ? check : { ...check, name };
  if (check.group !== null) return { ...check, name: null };
  // "Any site" with no category: kept as typed, a check needs one or the other.
  if (category === 'any') return name === check.name ? check : { ...check, name };
  return { ...check, group: category, name: null };
}

export const SiteChecks = z
  .array(SiteCheckDto)
  .max(SITE_CHECKS_MAX)
  .refine((checks) => new Set(checks.map((c) => c.id)).size === checks.length, {
    message: 'check ids must be unique',
  });

/** Most site alerts one map keeps. */
export const SITE_ALERTS_MAX = 20;

/**
 * A map's site alerts: part of a site's name each, any case, told to everyone on the map when a
 * site with it is scanned (`MapSettings.siteAlerts`). Blanks and repeats are dropped.
 */
export const SiteAlerts = z
  .array(z.string().trim().max(SITE_CHECK_NAME_MAX))
  .max(SITE_ALERTS_MAX)
  .transform((names) => {
    const seen = new Set<string>();
    return names.filter((n) => {
      const key = n.toLowerCase();
      if (!n || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  });

/**
 * The map's site alert a signature answers: a site (never a wormhole or what is not scanned yet)
 * whose name has the alert's text in it, any case. The first one, or null.
 */
export function siteAlertOf(
  signature: { group: string; name: string | null },
  alerts: readonly string[] | undefined,
): string | null {
  if (!alerts?.length || !signature.name || signature.group === 'wormhole' || signature.group === 'unknown')
    return null;
  const name = signature.name.toLowerCase();
  return alerts.find((a) => a && name.includes(a.toLowerCase())) ?? null;
}
