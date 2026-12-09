import {
  GAME_LIFETIME_LABEL,
  GAME_MASS_LABEL,
  gameLifetime,
  type ConnectionDto,
  type ShipSize,
} from '@darkbeacon/shared';
import { cssVar, type TokenName } from '@darkbeacon/theme-sdk';

/**
 * The connection visual language, as Wanderer draws it: a thin two-layer line, read from colour
 * alone in combat.
 * - the OUTER layer is TIME: normal blue-grey, less than 4 hours remaining purple, less than an hour (or expired) pink; both
 *   end-of-life states are a little wider, so the colour shows on both sides of the core;
 * - the INNER core is MASS: fresh dark, reduced amber, critical red;
 * - a red HALO beyond the line is danger;
 * - a dashed circle around the end at a system is a bubble on that side;
 * - gates are a green line with the dark core, Ansiblex bridges one dotted lime line.
 * Ship size is never the width: a size other than large carries only a small letter at the
 * midpoint (S, M, XL), the one text ever drawn on a connection. Everything else is in the
 * hover card and the Connections panel.
 */

export type EdgeTime = 'normal' | 'eol' | 'critical';

export interface EdgeState {
  kind: 'dangerous' | 'eol' | 'timeCritical' | 'critical' | 'reduced' | 'size' | 'saved' | 'rolling';
  /** Spelled out, for the hover card. */
  title: string;
}

export interface EdgeVisual {
  /** Outer layer colour: the time state (or the gate/bridge colour). */
  outer: TokenName;
  /** Inner core colour: the mass state (always fresh on gates); null for bridges (one layer). */
  inner: TokenName | null;
  time: EdgeTime;
  /** Bridges are dotted. */
  dotted: boolean;
  halo: boolean;
  bubbles: ('source' | 'target')[];
  /** The size letter at the midpoint; null for large holes, gates and bridges. */
  size: string | null;
  /** Every non-default state, most urgent first: the hover card's lines. */
  states: EdgeState[];
}

/** EOL means under four hours of life left (https://wiki.eveuniversity.org/Wormhole_attributes). */
export const EOL_WINDOW_MS = 4 * 60 * 60_000;
/** Under this much life left, the outer layer turns from EOL purple to critical pink. */
export const TIME_CRITICAL_MS = 60 * 60_000;
/** The core's share of the line's width. */
export const INNER_SHARE = 0.4;
/** How much wider the outer layer gets at end of life, so the time colour reads beside the core. */
export const EOL_EXTRA_WIDTH = '2px';

/**
 * The letter on the line. The game has four sizes, S, M, L and XL; the 1 000 000 t and
 * 2 000 000 t holes are both XL there, so both read XL here (the data keeps them apart for
 * routing). Large holes, the common case, carry no letter, as in Wanderer.
 */
export const SHIP_SIZE_LETTER: Record<ShipSize, string | null> = {
  small: 'S',
  medium: 'M',
  large: null,
  xlarge: 'XL',
  capital: 'XL',
};

/** Ship size as the menus, the panel and the wormhole types reference name it: the game's four. */
export const SHIP_SIZE_LABEL: Record<ShipSize, string> = {
  small: 'S',
  medium: 'M',
  large: 'L',
  xlarge: 'XL',
  capital: 'XL',
};

export const SHIP_SIZE_TEXT: Record<ShipSize, string> = {
  small: 'Frigates and destroyers only',
  medium: 'Up to battlecruisers and industrials',
  large: 'Up to battleships',
  xlarge: 'Up to freighters (1 000 000 t)',
  capital: 'Capitals and freighters (2 000 000 t)',
};

/** Milliseconds of an EOL wormhole's life left, from when it was marked; null when not known. */
export function eolLeftMs(eolAt: number | null, now: number): number | null {
  if (eolAt === null) return null;
  return Math.max(0, EOL_WINDOW_MS - (now - eolAt));
}

/** "~2h10m" of an EOL wormhole's life left, from when it was marked; null when not known. */
export function eolRemaining(eolAt: number | null, now: number): string | null {
  const left = eolLeftMs(eolAt, now);
  if (left === null) return null;
  const minutes = Math.floor(left / 60_000);
  if (minutes < 60) return `~${minutes}m`;
  const rest = minutes % 60;
  return `~${Math.floor(minutes / 60)}h${rest ? `${String(rest).padStart(2, '0')}m` : ''}`;
}

export function edgeVisual(c: ConnectionDto, now = Date.now()): EdgeVisual {
  const wormhole = c.type === 'wormhole';
  const states: EdgeState[] = [];
  if (c.dangerous) states.push({ kind: 'dangerous', title: 'Dangerous: hostiles on the other side' });

  let time: EdgeTime = 'normal';
  // Time as the game's Show Info says it: from the EOL mark and the lifetime mark together.
  const life = wormhole ? gameLifetime(c, now) : 'day';
  if (life !== 'day') {
    const left = life === 'expired' || c.timeStatus !== 'eol' ? null : eolRemaining(c.eolAt, now);
    time = life === '4h' ? 'eol' : 'critical';
    const title = `${GAME_LIFETIME_LABEL[life]}${left ? ` (about ${left.slice(1)})` : ''}`;
    states.push({ kind: time === 'critical' ? 'timeCritical' : 'eol', title });
  }
  if (wormhole && c.massStatus === 'critical')
    states.push({ kind: 'critical', title: `Mass: ${GAME_MASS_LABEL.critical}` });
  if (wormhole && c.massStatus === 'reduced')
    states.push({ kind: 'reduced', title: `Mass: ${GAME_MASS_LABEL.reduced}` });
  const size = wormhole ? SHIP_SIZE_LETTER[c.shipSize] : null;
  if (wormhole && size) states.push({ kind: 'size', title: SHIP_SIZE_TEXT[c.shipSize] });
  if (wormhole && c.massSaved) states.push({ kind: 'saved', title: 'Mass saved' });
  if (wormhole && c.rolling) states.push({ kind: 'rolling', title: 'Rolling' });

  const outer: TokenName =
    c.type === 'gate'
      ? 'edge-gate'
      : c.type === 'bridge'
        ? 'edge-bridge'
        : time === 'critical'
          ? 'edge-time-critical'
          : time === 'eol'
            ? 'edge-time-eol'
            : 'edge-color';
  const inner: TokenName | null =
    c.type === 'bridge'
      ? null
      : !wormhole
        ? 'edge-mass-fresh'
        : c.massStatus === 'critical'
          ? 'edge-mass-critical'
          : c.massStatus === 'reduced'
            ? 'edge-mass-reduced'
            : 'edge-mass-fresh';
  return {
    outer,
    inner,
    time,
    dotted: c.type === 'bridge',
    halo: c.dangerous,
    bubbles: [
      ...(c.bubbled === 'source' || c.bubbled === 'both' ? (['source'] as const) : []),
      ...(c.bubbled === 'target' || c.bubbled === 'both' ? (['target'] as const) : []),
    ],
    size,
    states,
  };
}

interface LineStyle {
  stroke: string;
  strokeWidth: string;
  strokeDasharray?: string;
  strokeLinecap: 'round' | 'butt';
}

/** Width of the outer layer, which the halo and the hover underlay are drawn around. */
export function edgeOuterWidth(v: EdgeVisual): string {
  return v.time === 'normal' ? 'var(--dbk-edge-width)' : `calc(var(--dbk-edge-width) + ${EOL_EXTRA_WIDTH})`;
}

/** The outer layer (the whole line for bridges); the legend draws with it too. */
export function edgeOuterStyle(v: EdgeVisual): LineStyle {
  return {
    stroke: cssVar(v.outer),
    strokeWidth: edgeOuterWidth(v),
    ...(v.dotted ? { strokeDasharray: '0.01 calc(var(--dbk-edge-width) * 1.4)' } : {}),
    strokeLinecap: v.dotted ? 'round' : 'butt',
  };
}

/** The inner core; null for one-layer lines (bridges). */
export function edgeInnerStyle(v: EdgeVisual): LineStyle | null {
  if (!v.inner) return null;
  return {
    stroke: cssVar(v.inner),
    strokeWidth: `calc(var(--dbk-edge-width) * ${INNER_SHARE})`,
    strokeLinecap: 'butt',
  };
}
