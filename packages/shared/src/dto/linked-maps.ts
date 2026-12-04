import { z } from 'zod';
import { EveId, Id } from './common.js';
import { Slug } from './mapping.js';

/** Another map a system is on, that the viewer may open; `home` is that map's home system. */
export const LinkedMapDto = z.object({
  mapId: Id,
  slug: Slug,
  name: z.string(),
  home: EveId.nullable(),
});
export type LinkedMapDto = z.infer<typeof LinkedMapDto>;

/**
 * A system that is on other maps the viewer may open (not merged ones, nor the maps the one asked
 * about merges): the map screen marks it, naming them.
 */
export const SharedSystemDto = z.object({
  solarSystemId: EveId,
  maps: z.array(LinkedMapDto),
});
export type SharedSystemDto = z.infer<typeof SharedSystemDto>;
