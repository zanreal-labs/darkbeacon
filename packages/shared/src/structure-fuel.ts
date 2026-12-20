/**
 * Fuel blocks an Upwell structure burns, from the services ESI lists as online: each service
 * module's `serviceModuleFuelAmount` (blocks an hour, CCP's static data) less the structure's
 * `structureServiceRoleBonus` for the services its kind is built for (citadels: clone bay and
 * market; engineering complexes: manufacturing and research; refineries: reprocessing,
 * reactions and moon drilling). The research lab gives three services from one module.
 */

type Family = 'citadel' | 'engineering' | 'refinery';

/** Each service ESI names, the module behind it, the blocks it burns an hour and its family. */
const SERVICES: Record<string, { module: string; perHour: number; family: Family }> = {
  'Clone Bay': { module: 'clone', perHour: 10, family: 'citadel' },
  Market: { module: 'market', perHour: 40, family: 'citadel' },
  'Manufacturing (Standard)': { module: 'manufacturing', perHour: 12, family: 'engineering' },
  'Manufacturing (Capitals)': { module: 'capitals', perHour: 24, family: 'engineering' },
  'Manufacturing (Super Capitals)': { module: 'supercapitals', perHour: 36, family: 'engineering' },
  'Material Efficiency Research': { module: 'research', perHour: 12, family: 'engineering' },
  'Time Efficiency Research': { module: 'research', perHour: 12, family: 'engineering' },
  'Blueprint Copying': { module: 'research', perHour: 12, family: 'engineering' },
  Invention: { module: 'invention', perHour: 12, family: 'engineering' },
  Reprocessing: { module: 'reprocessing', perHour: 10, family: 'refinery' },
  'Moon Drilling': { module: 'drill', perHour: 5, family: 'refinery' },
  'Composite Reactions': { module: 'composite', perHour: 15, family: 'refinery' },
  'Hybrid Reactions': { module: 'hybrid', perHour: 15, family: 'refinery' },
  'Biochemical Reactions': { module: 'biochemical', perHour: 15, family: 'refinery' },
};

/** Each structure type's family and its fuel bonus (`structureServiceRoleBonus`, a share). */
const STRUCTURES: ReadonlyMap<number, { family: Family; bonus: number }> = new Map([
  [35832, { family: 'citadel', bonus: 0.25 }], // Astrahus
  [35833, { family: 'citadel', bonus: 0.25 }], // Fortizar
  [35834, { family: 'citadel', bonus: 0.25 }], // Keepstar
  [47512, { family: 'citadel', bonus: 0.35 }], // 'Moreau' Fortizar
  [47513, { family: 'citadel', bonus: 0.25 }], // 'Draccous' Fortizar
  [47514, { family: 'citadel', bonus: 0.25 }], // 'Horizon' Fortizar
  [47515, { family: 'citadel', bonus: 0.5 }], // 'Marginis' Fortizar
  [47516, { family: 'citadel', bonus: 0.25 }], // 'Prometheus' Fortizar
  [40340, { family: 'citadel', bonus: 0.25 }], // Upwell Palatine Keepstar
  [35825, { family: 'engineering', bonus: 0.25 }], // Raitaru
  [35826, { family: 'engineering', bonus: 0.25 }], // Azbel
  [35827, { family: 'engineering', bonus: 0.25 }], // Sotiyo
  [35835, { family: 'refinery', bonus: 0.2 }], // Athanor
  [35836, { family: 'refinery', bonus: 0.25 }], // Tatara
]);

/** The volume of one fuel block, m³. */
export const FUEL_BLOCK_M3 = 5;

/**
 * Blocks an hour the structure burns with these services online; null when none of its online
 * services is known (nothing to go by).
 */
export function fuelPerHour(
  typeId: number | null,
  services: ReadonlyArray<{ name: string; online: boolean }>,
): number | null {
  const kind = typeId === null ? undefined : STRUCTURES.get(typeId);
  const modules = new Map<string, number>();
  for (const s of services) {
    const known = s.online ? SERVICES[s.name] : undefined;
    if (!known) continue;
    const bonus = kind && kind.family === known.family ? kind.bonus : 0;
    modules.set(known.module, known.perHour * (1 - bonus));
  }
  if (modules.size === 0) return null;
  return [...modules.values()].reduce((a, b) => a + b, 0);
}

/** Blocks needed for fuel to last until `until` when it now runs out at `expires` (0 when it already does). */
export function blocksToReach(expires: number | null, until: number, perHour: number, now: number): number {
  const from = Math.max(expires ?? now, now);
  return until <= from ? 0 : Math.ceil(((until - from) / 3_600_000) * perHour);
}
