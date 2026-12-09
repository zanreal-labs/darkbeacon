import { EVE_SECURITY_COLORS, SECURITY_LEVELS, securityToken } from './security.js';
import type { TokenName, TokenValues } from './tokens.js';

export interface Theme {
  id: string;
  name: string;
  colorScheme: 'light' | 'dark';
  tokens: TokenValues;
}

/** A theme preference that follows the operating system: light or dark (or contrast, see below). */
export const SYSTEM_THEME_ID = 'system';
/** Built-in themes the `system` preference switches between. */
export const SYSTEM_THEMES = { light: 'default', dark: 'dark', contrast: 'contrast' } as const;

/**
 * The cookie the web app's head script reads before the first paint (not httpOnly, not a secret):
 * a theme id, or for a theme package `<id>|<built-in id>`, the built-in theme of the package's
 * colour scheme to show while the package's own CSS is not in the browser yet.
 */
export const THEME_COOKIE = 'dbk_theme';

export function themeCookieValue(themeId: string, packageScheme?: 'light' | 'dark' | null): string {
  return packageScheme ? `${themeId}|${SYSTEM_THEMES[packageScheme]}` : themeId;
}

export function parseThemeCookie(value: string): { themeId: string; fallback: string | null } {
  const at = value.indexOf('|');
  return at < 0
    ? { themeId: value, fallback: null }
    : { themeId: value.slice(0, at), fallback: value.slice(at + 1) };
}

/**
 * The theme id to apply for a preference. `system` follows `prefers-color-scheme` and, when the
 * system asks for more contrast, picks the contrast theme.
 */
export function resolveThemePreference(
  preference: string,
  system: { dark: boolean; moreContrast?: boolean },
): string {
  if (preference !== SYSTEM_THEME_ID) return preference;
  if (system.moreContrast) return SYSTEM_THEMES.contrast;
  return system.dark ? SYSTEM_THEMES.dark : SYSTEM_THEMES.light;
}

/** Derived colours reference other tokens, so theme packages that change a base colour get them too. */
const mix = (token: TokenName, percent: number, over = 'transparent') =>
  `color-mix(in oklab, var(--dbk-${token}) ${percent}%, ${over})`;

/** Values shared by light and dark. */
const shared = {
  'font-family': "'Inter Variable', Inter, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif",
  'font-family-mono':
    "'JetBrains Mono Variable', 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
  'font-size-xs': '11px',
  'font-size-small': '12px',
  'font-size': '13px',
  'font-size-large': '15px',
  'font-size-title': '20px',
  'line-height': '1.5',
  'map-text-scale': '1',
  'space-1': '4px',
  'space-2': '8px',
  'space-3': '12px',
  'space-4': '16px',
  'space-5': '24px',
  'space-6': '32px',
  'radius-small': '4px',
  radius: '6px',
  'radius-large': '10px',
  'control-height-small': '26px',
  'control-height': '32px',
  'node-radius': '8px',
  'node-border-width': '1px',
  'node-min-width': '240px',
  'node-padding': '8px 10px',
  'edge-width': '6px',
  // Standings exactly as the game client colours them, the same in every theme (like the
  // security colours): +10 dark blue, +5 light blue, neutral grey, -5 orange, -10 red. Sampled
  // from the client's standing tag backgrounds as the EVE University wiki keeps them
  // (https://wiki.eveuniversity.org/Color_Tag_Images: ColorTagBG-BlueDark, -BlueLight, -Grey,
  // -Orange and -Red). White text reads on all but neutral (4.97:1 and up, contrast test).
  'standing-excellent': '#042274',
  'standing-good': '#2c66c4',
  'standing-neutral': '#8c8a8c',
  'standing-bad': '#c44604',
  'standing-terrible': '#940604',
  'motion-fast': '120ms',
  'motion-normal': '180ms',
  'motion-easing': 'cubic-bezier(0.2, 0, 0, 1)',
  'brand-discord': '#5865f2',
  'brand-discord-hover': '#4752c4',
  'brand-discord-contrast': '#ffffff',
  // The client's security colours, exactly, in every theme (see security.ts for where they come from).
  ...(Object.fromEntries(SECURITY_LEVELS.map((l) => [securityToken(l), EVE_SECURITY_COLORS[l]])) as Record<
    `security-${'1-0' | '0-9' | '0-8' | '0-7' | '0-6' | '0-5' | '0-4' | '0-3' | '0-2' | '0-1' | '0-0'}`,
    string
  >),
  'color-accent-subtle': mix('color-accent', 14),
  'color-danger-subtle': mix('color-danger', 12),
  'color-warning-subtle': mix('color-warning', 14),
  'color-success-subtle': mix('color-success', 12),
  'ping-strategic-subtle': mix('ping-strategic', 12),
} as const satisfies Partial<TokenValues>;

type PairedToken = Exclude<TokenName, keyof typeof shared>;

/**
 * The dark accent, one of three calm readings. The default is neutral, as in Vercel's dark theme
 * (Geist): a light-grey primary (gray-1000) with near-black text (background-100), and Geist's
 * blue-900 as the focus ring. Swap `DARK_ACCENTS.neutral` below for another. Blue and teal sit at
 * OKLCH lightness 0.72 (fill) and 0.78 (text) with chroma 0.07 and 0.047: Geist blue-900 (0.15)
 * and the former teal (#4fb3bf, 0.094) at half their saturation or less. `mine` marks my own
 * pilots on a node: with a grey accent it takes the focus blue, so it still stands out.
 */
export const DARK_ACCENTS = {
  neutral: {
    fill: '#ededed',
    hover: '#cccccc',
    contrast: '#0a0a0a',
    text: '#ededed',
    focus: '#52a8ff',
    mine: '#52a8ff',
  },
  blue: {
    fill: '#83a7cf',
    hover: '#99bbe0',
    contrast: '#0a0a0a',
    text: '#99bbe0',
    focus: '#99bbe0',
    mine: '#99bbe0',
  },
  teal: {
    fill: '#80abb1',
    hover: '#93bdc2',
    contrast: '#0a0a0a',
    text: '#93bdc2',
    focus: '#93bdc2',
    mine: '#93bdc2',
  },
} as const;
const darkAccent = DARK_ACCENTS.neutral;

/**
 * The light accent, neutral as Vercel's light theme: a near-black primary (gray-1000) with white
 * text, a dark grey hover, and Geist's light focus blue (blue-700) as the focus ring; my own
 * pilots in blue-900, the text step of the same blue.
 */
const lightAccent = {
  fill: '#171717',
  hover: '#383838',
  contrast: '#ffffff',
  text: '#171717',
  focus: '#0072f5',
  mine: '#0068d6',
} as const;

/**
 * Every colour as a `[light, dark]` pair: the light and dark built-in themes are two readings of
 * the same palette, so they stay in step.
 */
const paired: Record<PairedToken, readonly [light: string, dark: string]> = {
  // Surfaces: Vercel's (Geist, vercel.com/geist/colors), white or black and pure greys, no hue.
  // The rail and other frames take the page background (bg-subtle = bg), set apart by hairlines.
  // Light: page background-200, panels and menus background-100, hover gray-100, pressed
  // gray-300, borders gray-400 (gray-alpha-400 over white) and -500. Dark: page background-200,
  // panels background-100, menus gray-100, hover gray-200, pressed gray-300, borders gray-200
  // and -400. Text gray-1000 and -900; hints in the light #666666, Geist's former gray-900 and the
  // lightest grey that keeps 4.5:1 on every light surface (gray-700 has 3.3:1).
  'color-bg': ['#fafafa', '#000000'],
  'color-bg-subtle': ['#fafafa', '#000000'],
  'color-surface': ['#ffffff', '#0a0a0a'],
  'color-surface-raised': ['#ffffff', '#1a1a1a'],
  'color-surface-hover': ['#f2f2f2', '#1f1f1f'],
  'color-surface-active': ['#e6e6e6', '#292929'],
  'color-border': ['#ebebeb', '#1f1f1f'],
  'color-border-strong': ['#c9c9c9', '#2e2e2e'],
  // Inputs and selects: gray-500 in the light (1.7:1 on panels), gray-400 in the dark as Vercel's
  // gray-alpha-400 input edges (1.46:1 on panels, 1.3:1 in menus and dialogs); never brighter
  // than the strong border.
  'color-border-input': ['#c9c9c9', '#2e2e2e'],
  // A switch that is off: a grey track and a light thumb, 3:1 or more apart; on, it takes the
  // accent with the accent's text colour as the thumb (contrast test).
  'switch-track-off': ['#8f8f8f', '#2e2e2e'],
  'switch-thumb-off': ['#ffffff', '#a1a1a1'],
  'color-text': ['#171717', '#ededed'],
  'color-text-muted': ['#4d4d4d', '#a1a1a1'],
  'color-text-subtle': ['#666666', '#8f8f8f'],
  // One accent: `lightAccent` and `darkAccent`, neutral in both. Every signal colour below is a
  // calmer reading of its hue (players found the saturated set loud on a second screen); they
  // stay apart from each other by hue.
  'color-accent': [lightAccent.fill, darkAccent.fill],
  'color-accent-hover': [lightAccent.hover, darkAccent.hover],
  'color-accent-contrast': [lightAccent.contrast, darkAccent.contrast],
  'color-accent-text': [lightAccent.text, darkAccent.text],
  // In the dark, Geist's text steps (red-, amber- and green-900), no pastels.
  'color-danger': ['#b4454f', '#ff6166'],
  // Text on a danger fill (the danger button, the unread count): white on the deep light red,
  // near-black on the dark theme's brighter one (6.7:1, 5.3:1 on the hovered button).
  'color-danger-contrast': ['#ffffff', '#0a0a0a'],
  // The light warning a step darker than the old #8f5f1f: 4.5:1 on its own subtle tint (a badge).
  'color-warning': ['#85581c', '#f2a20d'],
  'color-success': ['#2f6f50', '#62c073'],
  // A Strategic ping keeps its own red (the danger red from before the Geist steps), set apart
  // from errors so it does not move when the signal colours do.
  'ping-strategic': ['#b4454f', '#e07079'],
  'color-focus': [lightAccent.focus, darkAccent.focus],
  'color-overlay': ['rgba(0, 0, 0, 0.36)', 'rgba(0, 0, 0, 0.7)'],
  'color-canvas': ['#fafafa', '#000000'],
  'color-canvas-grid': ['#a8a8a8', '#525252'],
  // The view's rectangle in the minimap: a translucent grey wash, no outline.
  'minimap-view': ['rgba(0, 0, 0, 0.06)', 'rgba(255, 255, 255, 0.08)'],
  // Text colours of high, low and null-sec (static codes, "HS LS NS"): the client's 0.8, 0.4 and
  // 0.0 (security.ts) where they read as text (at least 4.5:1), else the same hue lighter (dark
  // mode's bordeaux) or darker (light mode's cyan and orange).
  'security-high': ['#1a7aa0', '#4dcbf5'],
  'security-low': ['#a5530a', '#d96c07'],
  'security-null': ['#8b3263', '#cf6f96'],
  // Wormhole and special space as text: in the dark Geist's blue- and purple-900. The light
  // wormhole blue is the old #5567bf's hue, dark enough for 4.5:1 on every node tint.
  'security-wormhole': ['#3f4f9e', '#52a8ff'],
  'security-special': ['#7e5cb8', '#bf7af0'],
  // A status tints a whole node background. Statuses that mean a standing take the game's standing
  // colour exactly (the same hex as `standing-*`, see there): Friendly +5, Empty neutral, Warning -5,
  // Hostile -10. Home, Occupied and Target have no standing; their hues stay clear of those.
  'status-home': ['#3a8a82', '#4a9e95'],
  'status-friendly': ['#2c66c4', '#2c66c4'],
  'status-empty': ['#8c8a8c', '#8c8a8c'],
  'status-occupied': ['#9a7536', '#b8964f'],
  'status-warning': ['#c44604', '#c44604'],
  'status-hostile': ['#940604', '#940604'],
  'status-target': ['#6f62a6', '#8f84b8'],
  // Wormhole effects: a small dot on the node, one hue each, as mappers have always drawn them.
  'effect-black-hole': ['#5a626e', '#a1a9b8'],
  'effect-cataclysmic-variable': ['#2f7385', '#5bb8c8'],
  'effect-magnetar': ['#a8436f', '#d67fa8'],
  'effect-pulsar': ['#3f63b0', '#7ea4d8'],
  'effect-red-giant': ['#a84444', '#d87a7a'],
  'effect-wolf-rayet': ['#9c6a2c', '#d4ad55'],
  'node-bg': ['#ffffff', '#1a1a1a'],
  'node-border': ['#c9c9c9', '#2e2e2e'],
  'node-text': ['#171717', '#ededed'],
  'node-selected-border': [lightAccent.fill, darkAccent.fill],
  // The label chips (a Label such as WH1, a connection's size letter): light grey with near-black
  // text in both, Geist gray-300 in the light (14.4:1); in the dark a light grey between the old
  // white and gray-900, bright enough to read first without glaring (11.7:1).
  'node-label': ['#e6e6e6', '#c7c7c7'],
  'node-label-text': ['#171717', '#0a0a0a'],
  // How much of the status colour tints a node (its strongest edge; the rest fades to half).
  'node-tint': ['16%', '22%'],
  // The same for the holder's standing on an unmarked system: stronger, because the game's
  // standing colours are dark (+10 navy, -10 maroon) and must stay apart from +5 and -5 as tints;
  // light stops where secondary text would drop under 4.5:1 (contrast test).
  'node-tint-standing': ['23%', '40%'],
  // Designation pills: a solid EVE-ish fill with dark bold text, the same in light and dark.
  'node-pill-text': ['#0a0c10', '#0a0c10'],
  // Icons and live counts in a node: nearer the name than secondary text, so a lock or pilots
  // read on every tint (6.3:1 and up) and still stay under the name (contrast test).
  'node-icon': ['#2e2e2e', '#cccccc'],
  // The count of my own pilots in a node: the accent text in the light theme, `darkAccent.mine`
  // in the dark.
  'node-pilots-mine': [lightAccent.mine, darkAccent.mine],
  // Kills in the last hour: an orange tag that reads as an alert in both themes, white on the
  // deeper light orange, near-black on the brighter dark one.
  'node-kills': ['#c2410c', '#f0883e'],
  'node-kills-text': ['#ffffff', '#1b0e04'],
  // The Home tag above a node: the home teal, deeper with white text in light themes (7.2:1); in
  // the dark a muted teal in the family of the other chips, its pale text at 7.8:1 (contrast test).
  'node-home': ['#1d6159', '#29504b'],
  'node-home-text': ['#ffffff', '#e6f2f0'],
  'pill-wormhole': ['#8d9de0', '#8d9de0'],
  'pill-special': ['#b9a3e0', '#b9a3e0'],
  // The scan states' game colours in Signatures keep this much of their saturation: the hues
  // players know, a step calmer on the page. System security is the client's own (security.ts).
  'signal-strength': ['75%', '60%'],
  // Connections: Wanderer's thin two-layer line; the outer layer is time, the inner core is mass.
  // A fresh core is the canvas side of the outer colour (dark on dark, light on light), so a
  // normal line reads as two fine rails and a core in a state that matters stands out. Gates are
  // the same line in green, bridges dotted lime.
  'edge-color': ['#7d7d7d', '#8f8f8f'],
  'edge-gate': ['#3a7f60', '#5aab85'],
  'edge-bridge': ['#6a8a3a', '#a3c46a'],
  'edge-mass-fresh': ['#ebebeb', '#2e2e2e'],
  'edge-time-eol': ['#8259a8', '#a275c4'],
  'edge-time-critical': ['#c25587', '#d9709f'],
  'edge-mass-reduced': ['#d4a443', '#d6a850'],
  'edge-mass-critical': ['#c84848', '#e05a5a'],
  'edge-dangerous': ['#bf4a4a', '#d86464'],
  'edge-bubble': ['#b0782e', '#d9a252'],
  'edge-selected': [lightAccent.fill, darkAccent.fill],
  // People on the map: eight hues that stay apart from each other and readable on the canvas.
  'presence-0': ['#2563eb', '#60a5fa'],
  'presence-1': ['#c026d3', '#e879f9'],
  'presence-2': ['#c2410c', '#fb923c'],
  'presence-3': ['#0f766e', '#2dd4bf'],
  'presence-4': ['#6d28d9', '#a78bfa'],
  'presence-5': ['#be123c', '#fb7185'],
  'presence-6': ['#4d7c0f', '#a3e635'],
  'presence-7': ['#a16207', '#facc15'],
  'shadow-small': ['0 1px 2px rgba(0, 0, 0, 0.06)', '0 1px 2px rgba(0, 0, 0, 0.4)'],
  'shadow-medium': [
    '0 4px 12px rgba(0, 0, 0, 0.08), 0 1px 3px rgba(0, 0, 0, 0.06)',
    '0 6px 20px rgba(0, 0, 0, 0.45), 0 1px 3px rgba(0, 0, 0, 0.4)',
  ],
  'shadow-large': [
    '0 18px 48px rgba(0, 0, 0, 0.16), 0 2px 6px rgba(0, 0, 0, 0.06)',
    '0 24px 64px rgba(0, 0, 0, 0.6), 0 2px 8px rgba(0, 0, 0, 0.45)',
  ],
};

function fromPalette(index: 0 | 1): TokenValues {
  const colors = Object.fromEntries(Object.entries(paired).map(([name, pair]) => [name, pair[index]]));
  return { ...shared, ...colors } as TokenValues;
}

/** Light. Keeps the id `default` so stored choices and theme packages extending it still work. */
export const lightTheme: Theme = {
  id: 'default',
  name: 'Light',
  colorScheme: 'light',
  tokens: fromPalette(0),
};

/** @deprecated use `lightTheme`; the id stays `default`. */
export const defaultTheme = lightTheme;

export const darkTheme: Theme = {
  id: 'dark',
  name: 'Dark',
  colorScheme: 'dark',
  tokens: fromPalette(1),
};

/** High contrast: black, white borders, bright saturated signals, thicker strokes. */
export const contrastTheme: Theme = {
  id: 'contrast',
  name: 'High contrast',
  colorScheme: 'dark',
  tokens: {
    ...darkTheme.tokens,
    'color-bg': '#000000',
    'color-bg-subtle': '#000000',
    'color-surface': '#000000',
    'color-surface-raised': '#0c0c0c',
    'color-surface-hover': '#1a1a1a',
    'color-surface-active': '#262626',
    'color-border': '#ffffff',
    'color-border-strong': '#ffffff',
    'color-border-input': '#ffffff',
    'switch-track-off': '#5c5c5c',
    'switch-thumb-off': '#ffffff',
    'color-text': '#ffffff',
    'color-text-muted': '#e0e0e0',
    'color-text-subtle': '#bdbdbd',
    'color-accent': '#ffd400',
    'color-accent-hover': '#ffe14d',
    'color-accent-contrast': '#000000',
    'color-accent-text': '#ffd400',
    'color-accent-subtle': 'rgba(255, 212, 0, 0.22)',
    'color-danger': '#ff4d4d',
    'color-danger-contrast': '#ffffff',
    'ping-strategic': '#ff4d4d',
    'color-warning': '#ffb000',
    'color-success': '#00e676',
    'color-focus': '#00e5ff',
    'color-overlay': 'rgba(0, 0, 0, 0.8)',
    'color-canvas': '#000000',
    'color-canvas-grid': '#3a3a3a',
    'minimap-view': 'rgba(255, 212, 0, 0.3)',
    'security-high': '#00ff6a',
    'security-low': '#ffa000',
    'security-null': '#ff3030',
    'security-wormhole': '#7fa0ff',
    'security-special': '#ff66ff',
    'node-bg': '#000000',
    'node-border': '#ffffff',
    'node-text': '#ffffff',
    'node-selected-border': '#ffd400',
    'node-label': '#ffffff',
    'node-label-text': '#000000',
    'node-border-width': '1px',
    'node-tint': '30%',
    'node-tint-standing': '40%',
    'edge-width': '8px',
    'edge-color': '#ffffff',
    'edge-gate': '#00ff6a',
    'edge-bridge': '#c6ff00',
    'edge-mass-fresh': '#000000',
    'edge-time-eol': '#c04dff',
    'edge-time-critical': '#ff3fa4',
    'node-pill-text': '#000000',
    'node-icon': '#f2f2f2',
    'node-pilots-mine': '#ffd400',
    'node-kills': '#ff8c1a',
    'node-kills-text': '#000000',
    'node-home': '#33e0c8',
    'node-home-text': '#000000',
    'signal-strength': '100%',
    'edge-mass-reduced': '#ffb000',
    'edge-mass-critical': '#ff3030',
    'edge-dangerous': 'rgba(255, 48, 48, 0.5)',
    'edge-bubble': '#ff66cc',
    'status-target': '#b388ff',
    'edge-selected': '#00e5ff',
    'shadow-small': 'none',
    'shadow-medium': '0 0 0 1px #ffffff',
    'shadow-large': '0 0 0 2px #ffffff',
  },
};

export const builtInThemes: readonly Theme[] = [lightTheme, darkTheme, contrastTheme];
