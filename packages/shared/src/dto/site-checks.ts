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

/** Farthest a check looks, in jumps from home. */
export const SITE_CHECK_MAX_JUMPS = 10;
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

export const SiteChecks = z
  .array(SiteCheckDto)
  .max(SITE_CHECKS_MAX)
  .refine((checks) => new Set(checks.map((c) => c.id)).size === checks.length, {
    message: 'check ids must be unique',
  });
