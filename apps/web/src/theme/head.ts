import {
  builtInThemes,
  contrastTheme,
  darkTheme,
  lightTheme,
  systemThemesCss,
  THEME_COOKIE,
} from '@darkbeacon/theme-sdk';

/**
 * The head script and the storage keys it reads live in the theme SDK: the API server hashes the
 * same script for the pages' Content-Security-Policy (apps/server/src/web/web-proxy.ts).
 */
export {
  LEGACY_THEME_STORAGE_KEY,
  PACKAGE_CSS_STORAGE_KEY,
  themeHeadScript,
  THEME_STORAGE_KEY,
} from '@darkbeacon/theme-sdk';

/**
 * Cookie holding the theme someone picked (read before paint by the head script; not a secret).
 * The API sets it too when someone signs in, so a new browser starts with the account's theme.
 */
export { THEME_COOKIE };
/**
 * Every built-in theme as CSS custom properties. Without `data-theme` on <html> the page follows
 * `prefers-color-scheme` (and `prefers-contrast`) in CSS alone, so `system` is right on the very
 * first paint, without waiting for any script.
 */
export const themeStyles = systemThemesCss(
  { light: lightTheme, dark: darkTheme, contrast: contrastTheme },
  builtInThemes,
);
