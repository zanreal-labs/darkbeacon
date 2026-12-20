import type { Clock } from '@darkbeacon/core';
import {
  fuelPerHour,
  structureTrouble,
  type StructureStatusDto,
  type StructureTrouble,
} from '@darkbeacon/shared';
import type { CorporationStructure } from './structure-status.js';

/** How a structure stood at the last check: what the bell said (null: fine), and its fuel. */
export interface ToldState {
  key: string | null;
  /** When its fuel ran out then; null when unknown (none, or not kept yet). */
  fuelExpires: number | null;
}

/** What the bell last said about each structure: a trouble key, null once it was fine again. */
export interface StructureAlertState {
  all(): Promise<Map<number, ToldState>>;
  set(structureId: number, state: ToldState, at: number): Promise<void>;
  /** Drops structures no longer read (gone from EVE, or their corporation no longer read). */
  forget(structureIds: readonly number[]): Promise<void>;
}

/** A notification for one map, in the shape the bell takes. */
export interface StructureNotice {
  mapId: string;
  kind: 'structure';
  severity: 'info' | 'warning' | 'danger';
  title: string;
  body: string;
  url: null;
  author: null;
  /**
   * The parts, for a message to word on its own (Discord names the system as the map does): the
   * first structure's at the top (older messages read only these), and every structure of this
   * check in `structures`, one section each.
   */
  data: StructureNoticePart & { structures: StructureNoticePart[] };
}

/** One structure of a notice. */
export type StructureNoticePart = {
  solarSystemId: number;
  structure: string;
  trouble: string;
  detail: string;
  /** The structure's type (Athanor, Astrahus), for its picture; null when ESI left it out. */
  typeId: number | null;
  /** Fuel blocks it burns an hour with its online services; null when unknown. */
  perHour: number | null;
  /** When what `lead` says happens (fuel runs out, a timer ends), for a live time; null: none. */
  at: number | null;
  /** "Fuel runs out", "Armor timer ends", "Unanchors": what happens `at`. */
  lead: string | null;
  /** When fuel ran out before a refuel (or before it was taken). */
  was: number | null;
  severity: 'info' | 'warning' | 'danger';
};

export interface StructureAlertsDeps {
  /** Every structure read from EVE, with its status. */
  structures: { all(): Promise<CorporationStructure[]> };
  state: StructureAlertState;
  /** The maps each of these structures is noted on (same owner and name). */
  notedOn(
    structures: readonly CorporationStructure[],
  ): Promise<Array<{ structureId: number; mapId: string }>>;
  systemName(solarSystemId: number): string | null;
  /**
   * How this map writes these systems (`pingPlace`: "Whatever Bay (Home)", "J120412 (WH1 > WH2)"),
   * the same as everywhere in the app; one left out is written by its EVE name.
   */
  placeNames?(mapId: string, solarSystemIds: readonly number[]): Promise<ReadonlyMap<number, string>>;
  raise(notice: StructureNotice): Promise<unknown>;
  clock: Clock;
}

/** Fuel added or taken: news of its own, not a trouble. */
type FuelChange = 'refuelled' | 'fuel-shorter';
type News = StructureTrouble | FuelChange;

/** A change of when fuel runs out smaller than this is ESI rounding, not fuel moved. */
export const FUEL_CHANGE_MS = 60 * 60_000;

const TITLE: Record<News, string> = {
  refuelled: 'Refuelled',
  'fuel-shorter': 'Fuel runs out sooner',
  reinforced: 'Reinforced',
  vulnerable: 'Vulnerable',
  unanchoring: 'Unanchoring',
  'low-power': 'Out of fuel: low power',
  'fuel-critical': 'Fuel for under a day',
  'fuel-low': 'Fuel for under 7 days',
  'fuel-reserve': 'Fuel reserve: under 14 days',
  'fuel-watch': 'Fuel for under 30 days',
};

/** How loud each is: anything left out is `danger` (a fight, no fuel, under 7 days). */
const SEVERITY: Partial<Record<News, StructureNotice['severity']>> = {
  refuelled: 'info',
  'fuel-watch': 'info',
  'fuel-reserve': 'warning',
  'fuel-shorter': 'warning',
  unanchoring: 'warning',
};

/** Loudest first: a notice is as loud as its loudest structure. */
const LOUDNESS: ReadonlyArray<StructureNotice['severity']> = ['danger', 'warning', 'info'];

const STATE_TEXT: Partial<Record<StructureStatusDto['state'], string>> = {
  armor_reinforce: 'Armor timer',
  hull_reinforce: 'Hull timer',
  armor_vulnerable: 'Armor open to attack',
  hull_vulnerable: 'Hull open to attack',
};

/** Fuel troubles, worst first: getting fuel back is no news. */
const FUEL: readonly StructureTrouble[] = [
  'low-power',
  'fuel-critical',
  'fuel-low',
  'fuel-reserve',
  'fuel-watch',
];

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

/** Fuel added (runs out later) or taken (sooner) since the last check; null when no real change. */
export function fuelChange(before: number | null, now: number | null): FuelChange | null {
  if (before === null || now === null || Math.abs(now - before) < FUEL_CHANGE_MS) return null;
  return now > before ? 'refuelled' : 'fuel-shorter';
}

/** How long fuel lasts: "24 days 6 h", "20 h". */
function lasts(ms: number): string {
  const hours = Math.max(0, Math.floor(ms / 3_600_000));
  const days = Math.floor(hours / 24);
  return days > 0 ? `${days} ${days === 1 ? 'day' : 'days'} ${hours % 24} h` : `${hours} h`;
}

const eveTime = (at: number) => `${new Date(at).toISOString().slice(0, 16).replace('T', ' ')} ET`;

/**
 * Tells the maps a structure is noted on when it gets into trouble (as its corporation's last
 * read from EVE says, judged again at every check so fuel running down counts): a timer, open to
 * attack, unanchoring, fuel running low. Each trouble once, when it starts or gets worse; fuel
 * added or taken (when it runs out moved by an hour or more) once, when it is read.
 */
export class StructureAlerts {
  constructor(private readonly deps: StructureAlertsDeps) {}

  /** Compares now with what was last told; how many notifications (one a map) went out. */
  async check(): Promise<number> {
    const now = this.deps.clock.now();
    const [structures, told] = await Promise.all([this.deps.structures.all(), this.deps.state.all()]);
    // The first check ever only learns how things stand: what was already wrong is no news.
    const first = told.size === 0;
    const news: Array<{ structure: CorporationStructure; trouble: News; fuelBefore: number | null }> = [];
    for (const s of structures) {
      const trouble = structureTrouble(s.status, now);
      const key = trouble === null ? null : troubleKey(trouble, s.status);
      const last = told.get(s.structureId);
      const before = last?.key ?? null;
      const fuel = s.status.fuelExpires;
      if (last && key === before && fuel === last.fuelExpires) continue;
      await this.deps.state.set(s.structureId, { key, fuelExpires: fuel }, now);
      if (first) continue;
      const fuelBefore = last?.fuelExpires ?? null;
      // Fuel known again (after low power, or the first check that keeps it) counts as added.
      const change =
        last && fuelBefore === null && fuel !== null ? 'refuelled' : fuelChange(fuelBefore, fuel);
      const worth = trouble !== null && worthTelling(before, key);
      const fuelTrouble = trouble !== null && FUEL.includes(trouble);
      // A fight or no fuel at all comes first; fuel added says how long it lasts, which beats
      // "under 30 days"; then a fuel level crossed; then fuel taken.
      const pick: News | null =
        worth && !fuelTrouble ? trouble : change === 'refuelled' ? change : worth ? trouble : change;
      if (pick) news.push({ structure: s, trouble: pick, fuelBefore });
    }
    const read = new Set(structures.map((s) => s.structureId));
    const gone = [...told.keys()].filter((id) => !read.has(id));
    if (gone.length > 0) await this.deps.state.forget(gone);
    if (news.length === 0) return 0;

    const maps = await this.deps.notedOn(news.map((n) => n.structure));
    // One notice a map for everything of this check, a section for each structure.
    const byMap = new Map<string, Array<{ part: StructureNoticePart; system: string; body: string }>>();
    for (const { structure, trouble, fuelBefore } of news) {
      const detail = this.detail(structure, trouble, fuelBefore);
      const system = this.deps.systemName(structure.solarSystemId) ?? `System ${structure.solarSystemId}`;
      const part: StructureNoticePart = {
        solarSystemId: structure.solarSystemId,
        structure: this.label(structure),
        trouble: TITLE[trouble],
        detail: detail.charAt(0).toUpperCase() + detail.slice(1),
        typeId: structure.typeId,
        perHour: fuelPerHour(structure.typeId, structure.status.services),
        ...this.when(structure, trouble, fuelBefore),
        severity: SEVERITY[trouble] ?? 'danger',
      };
      const body = `${part.structure}: ${detail}`;
      for (const { mapId } of maps.filter((m) => m.structureId === structure.structureId))
        byMap.set(mapId, [...(byMap.get(mapId) ?? []), { part, system, body }]);
    }
    for (const [mapId, list] of byMap) {
      const parts = list.map((l) => l.part);
      // Where they are as the title; what happened to each, a section (line) of its own.
      const ids = [...new Set(parts.map((p) => p.solarSystemId))];
      const places =
        (await this.deps.placeNames?.(mapId, ids).catch(() => null)) ?? new Map<number, string>();
      const where = ids
        .map((id) => places.get(id) ?? list.find((l) => l.part.solarSystemId === id)!.system)
        .join(', ');
      await this.deps.raise({
        mapId,
        kind: 'structure',
        severity: LOUDNESS.find((level) => parts.some((p) => p.severity === level)) ?? 'danger',
        title: `Structures in ${where}`,
        body: list.map((l) => l.body).join('\n'),
        url: null,
        author: null,
        data: { ...parts[0]!, structures: parts },
      });
    }
    return byMap.size;
  }

  /** The structure's name without EVE's "<System> - " prefix. */
  private label(s: CorporationStructure): string {
    const system = this.deps.systemName(s.solarSystemId);
    const prefix = system ? `${system} - ` : null;
    return prefix && s.name.startsWith(prefix) ? s.name.slice(prefix.length) : s.name;
  }

  /** The moment the notice is about, for a message that shows times live (Discord). */
  private when(
    s: CorporationStructure,
    trouble: News,
    fuelBefore: number | null,
  ): { at: number | null; lead: string | null; was: number | null } {
    const status = s.status;
    if (trouble === 'reinforced' || trouble === 'vulnerable')
      return {
        at: status.stateTimerEnd,
        lead: `${STATE_TEXT[status.state] ?? 'Timer'} ends`,
        was: null,
      };
    if (trouble === 'unanchoring') return { at: status.unanchorsAt, lead: 'Unanchors', was: null };
    if (trouble === 'low-power' || status.fuelExpires === null) return { at: null, lead: null, was: null };
    const moved = trouble === 'refuelled' || trouble === 'fuel-shorter';
    return { at: status.fuelExpires, lead: 'Fuel runs out', was: moved ? fuelBefore : null };
  }

  /** What, for the bell: "fuel for 29 days 16 h (was 14 days 2 h)", "Armor timer, ends ...". */
  private detail(s: CorporationStructure, trouble: News, fuelBefore: number | null): string {
    const status = s.status;
    const fuel = status.fuelExpires;
    const now = this.deps.clock.now();
    if (fuel !== null && trouble !== 'low-power' && (trouble.startsWith('fuel') || trouble === 'refuelled'))
      return (
        `fuel for ${lasts(fuel - now)}` +
        ((trouble === 'refuelled' || trouble === 'fuel-shorter') && fuelBefore !== null
          ? ` (was ${lasts(fuelBefore - now)})`
          : '')
      );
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
