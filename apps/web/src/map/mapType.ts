import type { CSSProperties } from 'react';

/**
 * Type sizes of everything drawn on the canvas, in canvas pixels, and the zoom the map opens at.
 * They are chosen together so that at the opening zoom a system name reads at 13 px or more on
 * screen, the security and class pill at 14 px or more, secondary text (chips, bookmark tags) at
 * 11.5 px or more and connection badges at 11 px or more; a test holds them to it. The canvas hands them to its CSS as custom properties.
 */
export const MAP_TYPE = {
  name: 15,
  secondary: 13,
  edge: 12.5,
  bookmark: 13,
  /** Framed chips above and below a system: labels, the bookmark code, the nearest hub. */
  chip: 14,
  /** The security or class pill before the name: 14 px on screen at the opening zoom. */
  pill: 15.6,
} as const;

/** The one zoom the map opens at (a saved view keeps its own). */
export const DEFAULT_ZOOM = 0.9;

/** Smallest effective sizes on screen at the opening zoom, in CSS pixels. */
export const READABLE = { name: 13, pill: 14, secondary: 11.5, edge: 11 } as const;

/** Fit chain never zooms out further than this. */
export const FIT_MIN_ZOOM = 0.5;

/**
 * Phones. A system card at the desktop's opening zoom is half a phone's width, so a phone opens
 * further out, fitting the chain down to `PHONE_MIN_ZOOM` (two columns of a chain side by side),
 * and writes the canvas's text larger by `PHONE_TEXT_SCALE` (MapCanvas.module.css sets it), so
 * that the names still read at that zoom. A test holds them to `READABLE_PHONE`.
 */
export const PHONE_TEXT_SCALE = 1.4;
export const PHONE_MIN_ZOOM = 0.58;
export const READABLE_PHONE = { name: 12, pill: 12.5, secondary: 10.5, edge: 10 } as const;

/** A size times the theme's map text scale (large-text themes raise it) and the phone's. */
const scaled = (px: number) =>
  `calc(${px}px * var(--dbk-map-text-scale, 1) * var(--map-text-phone-scale, 1))`;

export const mapTypeVars = {
  '--map-text-name': scaled(MAP_TYPE.name),
  '--map-text-secondary': scaled(MAP_TYPE.secondary),
  '--map-text-edge': scaled(MAP_TYPE.edge),
  '--map-text-bookmark': scaled(MAP_TYPE.bookmark),
  '--map-text-chip': scaled(MAP_TYPE.chip),
  '--map-text-pill': scaled(MAP_TYPE.pill),
} as CSSProperties;
