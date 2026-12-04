import {
  CORPORATION_STRUCTURES_READ_SCOPE,
  EsiStructuresError,
  type CorporationStructure,
  type CorporationStructureReader,
} from '@darkbeacon/routing';
import { StructureState, type StructureStatusDto } from '@darkbeacon/shared';
import { esiHeaders } from './esi-structures.js';

const ESI = 'https://esi.evetech.net';
/** A corporation has few structures; ESI pages them by 250 (10 pages is far more than any has). */
const MAX_PAGES = 10;

/** A row of ESI `GET /corporations/{corporation_id}/structures`. */
interface EsiCorporationStructure {
  structure_id: number;
  type_id: number;
  system_id: number;
  corporation_id?: number;
  name?: string;
  fuel_expires?: string;
  state?: string;
  state_timer_start?: string;
  state_timer_end?: string;
  reinforce_hour?: number;
  unanchors_at?: string;
  services?: Array<{ name: string; state: string }>;
}

const time = (value: string | undefined): number | null => {
  if (!value) return null;
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : at;
};

/** One ESI row as Darkbeacon keeps it; a state ESI adds later reads as `unknown`. */
export function toCorporationStructure(
  row: EsiCorporationStructure,
  corporationId: number,
  readAt: number,
): CorporationStructure {
  const state = StructureState.safeParse(row.state);
  const status: StructureStatusDto = {
    fuelExpires: time(row.fuel_expires),
    state: state.success ? state.data : 'unknown',
    stateTimerStart: time(row.state_timer_start),
    stateTimerEnd: time(row.state_timer_end),
    reinforceHour: row.reinforce_hour ?? null,
    services: (row.services ?? []).map((s) => ({ name: s.name, online: s.state === 'online' })),
    unanchorsAt: time(row.unanchors_at),
    readAt,
  };
  return {
    structureId: row.structure_id,
    // ESI names a structure "<System> - <Name>"; without the name (it should not) the id stands in.
    name: row.name ?? `Structure ${row.structure_id}`,
    solarSystemId: row.system_id,
    typeId: row.type_id,
    ownerCorporationId: row.corporation_id ?? corporationId,
    status,
  };
}

/**
 * Every structure of a character's corporation with its fuel, state and timers: public
 * `GET /characters/{id}` for the corporation, then `GET /corporations/{id}/structures` page by page
 * (scope `esi-corporations.read_structures.v1`, role Station_Manager; ESI answers 403 without it).
 */
export class EsiCorporationStructureReader implements CorporationStructureReader {
  constructor(
    private readonly options: {
      userAgent: string;
      scopes(characterId: number): Promise<string[]>;
      accessToken(characterId: number): Promise<string | null>;
      now(): number;
      fetch?: typeof fetch;
      baseUrl?: string;
    },
  ) {}

  async structures(
    characterId: number,
  ): Promise<{ corporationId: number; structures: CorporationStructure[] }> {
    if (!(await this.options.scopes(characterId)).includes(CORPORATION_STRUCTURES_READ_SCOPE))
      throw new EsiStructuresError('no-token', 'The grant does not cover corporation structures');
    const token = await this.options.accessToken(characterId);
    if (!token) throw new EsiStructuresError('no-token', 'No working EVE login');
    const base = this.options.baseUrl ?? ESI;
    const get = (url: string, auth?: string) =>
      (this.options.fetch ?? fetch)(url, {
        headers: esiHeaders(this.options.userAgent, auth),
        signal: AbortSignal.timeout(15_000),
      }).catch(() => {
        throw new EsiStructuresError('unavailable', 'EVE did not answer');
      });
    const character = await get(`${base}/characters/${characterId}`);
    if (!character.ok) throw new EsiStructuresError('unavailable', `ESI answered ${character.status}`);
    const { corporation_id: corporationId } = (await character.json()) as { corporation_id?: number };
    if (!corporationId) throw new EsiStructuresError('unavailable', 'That character has no corporation');
    const readAt = this.options.now();
    const structures: CorporationStructure[] = [];
    for (let page = 1, pages = 1; page <= Math.min(pages, MAX_PAGES); page++) {
      const response = await get(`${base}/corporations/${corporationId}/structures?page=${page}`, token);
      if (response.status === 403 || response.status === 401)
        throw new EsiStructuresError('forbidden', 'EVE refused the structures (Station_Manager role)');
      if (!response.ok) throw new EsiStructuresError('unavailable', `ESI answered ${response.status}`);
      pages = Number(response.headers.get('x-pages') ?? '1') || 1;
      const rows = (await response.json()) as EsiCorporationStructure[];
      for (const row of rows) structures.push(toCorporationStructure(row, corporationId, readAt));
    }
    return { corporationId, structures };
  }
}
