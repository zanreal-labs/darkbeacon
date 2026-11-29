import { DOCK_STRUCTURES, type DockStructure, type JumpFuelHub, type JumpSkills } from '@darkbeacon/shared';
import { DEFAULT_FREIGHT, freightTermsFrom, type FreightTerms } from './freight';

/** What the planner remembers per browser (a convenience; nothing breaks without it). */
export interface PlannerSettings {
  /**
   * 5: where to land became a list (stations and Upwell structures); 4: the travel mode (any ship
   * over gates and wormholes) came; 3: stargates are no setting any more; 2: landing at stations
   * became the default.
   */
  version: 5;
  /** `jump`: a ship with a jump drive (`ship`); `travel`: any ship, over gates, wormholes and holes. */
  mode: PlannerMode;
  /** The jump-drive ship, kept while travelling so it comes back with the jump mode. */
  ship: string | null;
  /** The character whose skills and fatigue ESI fills in; null: my main (else the first). */
  pilot: number | null;
  skills: JumpSkills;
  /** The levels were picked by hand (not the defaults): no warning that they are only assumed. */
  skillsByHand: boolean;
  /** Where fuel is priced (lowest sell at the hub station). */
  fuelHub: JumpFuelHub;
  /** The pilot's freight pricing, for the quote under a jump freighter's route. */
  freight: FreightTerms;
  /**
   * Where to light the cyno, to dock: NPC stations and kinds of Upwell structures; empty, anywhere.
   * A preference of the route, never a rule (`JumpPlanRequest.docks`).
   */
  landAt: LandingKind[];
  /** Take the maps' Ansiblex bridges (ships that may). Off unless the pilot turns it on. */
  ansiblex: boolean;
  outlaw: boolean;
  maxFatigue: number | null;
  fatigueNow: number;
  /** Avoided systems and regions by name. */
  avoidSystems: string[];
  avoidRegions: string[];
  bridgeTonnes: number | null;
  /** Systems picked as a start or destination, by name, most recent first. */
  recent: string[];
}

export type PlannerMode = 'jump' | 'travel';

/** A place to dock at the end of a jump: an NPC station or a kind of Upwell structure. */
export type LandingKind = 'station' | DockStructure;

/** The order the planner offers them in. */
export const LANDING_KINDS: readonly LandingKind[] = ['station', ...DOCK_STRUCTURES];

const FUEL_HUBS: readonly JumpFuelHub[] = ['jita', 'amarr', 'dodixie', 'rens', 'hek'];

export const DEFAULT_SETTINGS: PlannerSettings = {
  version: 5,
  mode: 'jump',
  ship: null,
  pilot: null,
  skills: { jdc: 5, jfc: 4, jf: 4 },
  skillsByHand: false,
  fuelHub: 'jita',
  freight: DEFAULT_FREIGHT,
  landAt: ['station'],
  ansiblex: false,
  outlaw: false,
  maxFatigue: null,
  fatigueNow: 0,
  avoidSystems: [],
  avoidRegions: [],
  bridgeTonnes: null,
  recent: [],
};

export const SETTINGS_KEY = 'dbk.jump-planner.v1';

export function loadSettings(): PlannerSettings {
  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<PlannerSettings> & { preferStations?: boolean };
    const { preferStations: _old, ...kept } = parsed;
    return {
      ...DEFAULT_SETTINGS,
      ...kept,
      version: 5,
      // Saved before the travel mode came: a jump-drive ship was all there was.
      mode: (parsed.version ?? 1) >= 4 && parsed.mode === 'travel' ? 'travel' : 'jump',
      landAt: landingFrom(parsed),
      ansiblex: parsed.ansiblex === true,
      skills: { ...DEFAULT_SETTINGS.skills, ...parsed.skills },
      pilot: typeof parsed.pilot === 'number' ? parsed.pilot : null,
      skillsByHand: parsed.skillsByHand === true,
      freight: freightTermsFrom(parsed.freight),
      fuelHub: FUEL_HUBS.includes(parsed.fuelHub as JumpFuelHub) ? (parsed.fuelHub as JumpFuelHub) : 'jita',
      recent: Array.isArray(parsed.recent) ? parsed.recent.filter((n) => typeof n === 'string') : [],
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

/**
 * Where a save lands. Before version 5 it was one switch for NPC stations (`preferStations`),
 * and before version 2 it was off only because that was the default, so it reads as on.
 */
function landingFrom(parsed: Partial<PlannerSettings> & { preferStations?: boolean }): LandingKind[] {
  const version = parsed.version ?? 1;
  if (version < 2) return ['station'];
  if (version < 5) return parsed.preferStations === false ? [] : ['station'];
  const kinds = Array.isArray(parsed.landAt) ? parsed.landAt : DEFAULT_SETTINGS.landAt;
  return LANDING_KINDS.filter((k) => kinds.includes(k));
}

export function saveSettings(settings: PlannerSettings): void {
  try {
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Private windows and blocked storage: the planner just forgets.
  }
}
