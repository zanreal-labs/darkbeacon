import { contrastRatio } from './contrast.js';
import type { TokenName } from './tokens.js';

/**
 * A system's security level as the game shows it, 1.0 down to 0.0; negative systems (null-sec,
 * wormholes, Pochven) take the 0.0 colour, as in the client.
 */
export const SECURITY_LEVELS = [
  '1.0',
  '0.9',
  '0.8',
  '0.7',
  '0.6',
  '0.5',
  '0.4',
  '0.3',
  '0.2',
  '0.1',
  '0.0',
] as const;
export type SecurityLevel = (typeof SECURITY_LEVELS)[number];

/**
 * The EVE client's colours for system security, blue at 1.0 through cyan, green and yellow to
 * orange, red and the deep bordeaux of 0.1 and 0.0 and below. CCP publishes no table of them (ESI
 * and the SDE carry no colours, and the EVE University wiki names the bands only), so they are the
 * values sampled from the client by the mappers players use: Wanderer's `--eve-security-color-10`
 * to `-00` (our fork z4nr34l/wanderer, MIT, assets/js/hooks/Mapper/components/map/styles/
 * eve-common-variables.scss at 616e82c), which Pathfinder and EVE-Scout match within a few units.
 * The same in every theme, like the standing colours; the text on them is whichever of the dark
 * pill text and white reads better (`securityPillText`).
 *
 * Two fills are a shade darker than sampled, for the text on them only, hue and chroma kept in
 * OKLCH: 1.0 (#2c74df, white text 4.50:1, dark 4.35:1) is #236cd6, and 0.3 (#cb440f, white 4.80:1,
 * measured 4.45:1 on a phone that shows the game colours brighter) is #c74108. With them the text
 * on every level reads at 5:1 or more (`PILL_TEXT_CONTRAST`, tested), so it holds 4.5:1 on such
 * screens too. The others are the sampled values.
 *
 * The client has no colours for wormhole classes: wormhole systems read -1.0 in the 0.0 bordeaux.
 * Class pills (C1-C6, Thera, C13, Drifter, Pochven) keep Darkbeacon's `pill-wormhole` and
 * `pill-special`, so a class never reads as null-sec.
 */
export const EVE_SECURITY_COLORS: Readonly<Record<SecurityLevel, string>> = {
  '1.0': '#236cd6',
  '0.9': '#3998e8',
  '0.8': '#4dcbf5',
  '0.7': '#60d8a2',
  '0.6': '#71e454',
  '0.5': '#f2fc81',
  '0.4': '#d96c07',
  '0.3': '#c74108',
  '0.2': '#b91117',
  '0.1': '#732020',
  '0.0': '#8b3263',
};

/** The token of a security level's colour: `security-0-4` for 0.4. */
export function securityToken(level: SecurityLevel): TokenName {
  return `security-${level.replace('.', '-')}` as TokenName;
}

/**
 * The least contrast of a security pill's text on its colour: 4.5:1 for the small bold monospace,
 * and a margin for screens that show the fills brighter (see `EVE_SECURITY_COLORS`).
 */
export const PILL_TEXT_CONTRAST = 5;

/** The dark pill text (`node-pill-text`) or white, whichever reads better on a level's colour. */
export function securityPillText(level: SecurityLevel, dark = '#0a0c10'): string {
  const fill = EVE_SECURITY_COLORS[level];
  return contrastRatio(dark, fill) >= contrastRatio('#ffffff', fill) ? dark : '#ffffff';
}
