import type { Clock } from '@darkbeacon/core';
import { structureTrouble, type StructureStatusDto, type StructureTrouble } from '@darkbeacon/shared';
import type { CorporationStructure } from './structure-status.js';

/** What the bell last said about each structure: a trouble key, null once it was fine again. */
export interface StructureAlertState {
  all(): Promise<Map<number, string | null>>;
  set(structureId: number, key: string | null, at: number): Promise<void>;
  /** Drops structures no longer read (gone from EVE, or their corporation no longer read). */
  forget(structureIds: readonly number[]): Promise<void>;
}

/** A notification for one map, in the shape the bell takes. */
export interface StructureNotice {
  mapId: string;
  kind: 'structure';
  severity: 'warning' | 'danger';
  title: string;
  body: string;
  url: null;
  author: null;
  /** The parts, for a message to word on its own (Discord names the system as the map does). */
  data: { solarSystemId: number; structure: string; trouble: string; detail: string };
}

export interface StructureAlertsDeps {
  /** Every structure read from EVE, with its status. */
  structures: { all(): Promise<CorporationStructure[]> };
  state: StructureAlertState;
  /** The maps each of these structures is noted on (same owner and name). */
  notedOn(
    structures: readonly CorporationStructure[],
  ): Promise<Array<{ structureId: number; mapId: string }>>;
  systemName(solarSystemId: number): string | null;
  raise(notice: StructureNotice): Promise<unknown>;
  clock: Clock;
}

const TITLE: Record<StructureTrouble, string> = {
  reinforced: 'Reinforced',
  vulnerable: 'Vulnerable',
  unanchoring: 'Unanchoring',
  'low-power': 'Out of fuel: low power',
  'fuel-critical': 'Fuel for under 2 days',
  'fuel-low': 'Fuel for under a week',
};

const STATE_TEXT: Partial<Record<StructureStatusDto['state'], string>> = {
  armor_reinforce: 'Armor timer',
  hull_reinforce: 'Hull timer',
  armor_vulnerable: 'Armor open to attack',
  hull_vulnerable: 'Hull open to attack',
};

/** Fuel troubles, worst first: getting fuel back is no news. */
const FUEL: readonly StructureTrouble[] = ['low-power', 'fuel-critical', 'fuel-low'];

/** The trouble as remembered: a fight's stage counts, so armor then hull are told apart. */
function troubleKey(trouble: StructureTrouble, status: StructureStatusDto): string {
  return trouble === 'reinforced' || trouble === 'vulnerable' ? `${trouble}:${status.state}` : trouble;
}

/** Whether going from `before` to `now` is news: a new trouble, or a worse one. */
export function worthTelling(before: string | null, now: string | null): boolean {
  if (now === null || now === before) return false;
  if (before === null) return true;
  const a = FUEL.indexOf(before as StructureTrouble);
  const b = FUEL.indexOf(now as StructureTrouble);
  return !(a >= 0 && b >= 0 && b > a);
}

const eveTime = (at: number) => `${new Date(at).toISOString().slice(0, 16).replace('T', ' ')} ET`;

/**
 * Tells the maps a structure is noted on when it gets into trouble (as its corporation's last
 * read from EVE says, judged again at every check so fuel running down counts): a timer, open to
 * attack, unanchoring, fuel running low. Each trouble once, when it starts or gets worse.
 */
export class StructureAlerts {
  constructor(private readonly deps: StructureAlertsDeps) {}

  /** Compares now with what was last told; how many notifications went out. */
  async check(): Promise<number> {
    const now = this.deps.clock.now();
    const [structures, told] = await Promise.all([this.deps.structures.all(), this.deps.state.all()]);
    // The first check ever only learns how things stand: what was already wrong is no news.
    const first = told.size === 0;
    const news: Array<{ structure: CorporationStructure; trouble: StructureTrouble }> = [];
    for (const s of structures) {
      const trouble = structureTrouble(s.status, now);
      const key = trouble === null ? null : troubleKey(trouble, s.status);
      const before = told.get(s.structureId) ?? null;
      if (key === before && told.has(s.structureId)) continue;
      await this.deps.state.set(s.structureId, key, now);
      if (!first && trouble !== null && worthTelling(before, key)) news.push({ structure: s, trouble });
    }
    const read = new Set(structures.map((s) => s.structureId));
    const gone = [...told.keys()].filter((id) => !read.has(id));
    if (gone.length > 0) await this.deps.state.forget(gone);
    if (news.length === 0) return 0;

    const maps = await this.deps.notedOn(news.map((n) => n.structure));
    let sent = 0;
    for (const { structure, trouble } of news) {
      const detail = this.detail(structure, trouble);
      const system = this.deps.systemName(structure.solarSystemId) ?? `System ${structure.solarSystemId}`;
      const body = `${system}: ${detail}`;
      const title = `${this.label(structure)}: ${TITLE[trouble]}`;
      const data = {
        solarSystemId: structure.solarSystemId,
        structure: this.label(structure),
        trouble: TITLE[trouble],
        detail: detail.charAt(0).toUpperCase() + detail.slice(1),
      };
      for (const { mapId } of maps.filter((m) => m.structureId === structure.structureId)) {
        await this.deps.raise({
          mapId,
          kind: 'structure',
          severity: trouble === 'fuel-low' || trouble === 'unanchoring' ? 'warning' : 'danger',
          title,
          body,
          url: null,
          author: null,
          data,
        });
        sent++;
      }
    }
    return sent;
  }

  /** The structure's name without EVE's "<System> - " prefix. */
  private label(s: CorporationStructure): string {
    const system = this.deps.systemName(s.solarSystemId);
    const prefix = system ? `${system} - ` : null;
    return prefix && s.name.startsWith(prefix) ? s.name.slice(prefix.length) : s.name;
  }

  /** What and when: "fuel runs out 2026-12-11 03:40 ET", "Armor timer, ends ...". */
  private detail(s: CorporationStructure, trouble: StructureTrouble): string {
    const status = s.status;
    return trouble === 'reinforced' || trouble === 'vulnerable'
      ? [
          STATE_TEXT[status.state],
          status.stateTimerEnd !== null ? `ends ${eveTime(status.stateTimerEnd)}` : null,
        ]
          .filter(Boolean)
          .join(', ')
      : trouble === 'unanchoring' && status.unanchorsAt !== null
        ? `unanchors ${eveTime(status.unanchorsAt)}`
        : status.fuelExpires !== null && trouble !== 'low-power'
          ? `fuel runs out ${eveTime(status.fuelExpires)}`
          : 'services off';
  }
}
