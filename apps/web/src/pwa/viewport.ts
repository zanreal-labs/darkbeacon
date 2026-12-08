/**
 * The installed iOS app's short viewport. With the status bar drawn over the page
 * (`black-translucent`, `viewport-fit=cover`), iOS can lay the page out in a viewport that is the
 * screen minus the status bar: `100dvh`, `100%` and `position: fixed; inset: 0` all end that far
 * above the screen's bottom edge, and a band of the page's background shows under the bottom bar.
 * When the gap is exactly the status bar's inset, the app's real height is the screen's, and
 * `--dbk-app-height` on <html> says so (the phone shell and full-screen sheets use it). Anywhere
 * else (a browser tab, split view, a fixed iOS, the keyboard open) the variable is not set.
 */

export interface ViewportFacts {
  /** `window.innerHeight`. */
  innerHeight: number;
  /** `screen.width` and `screen.height`; iOS keeps them in portrait whichever way the phone is held. */
  screenWidth: number;
  screenHeight: number;
  portrait: boolean;
  /** `env(safe-area-inset-top)` in CSS pixels. */
  safeTop: number;
}

/** The app's real height when the viewport falls short of the screen by the top inset, else null. */
export function fullScreenHeight({
  innerHeight,
  screenWidth,
  screenHeight,
  portrait,
  safeTop,
}: ViewportFacts): number | null {
  if (safeTop <= 0) return null;
  const screen = portrait ? Math.max(screenWidth, screenHeight) : Math.min(screenWidth, screenHeight);
  if (innerHeight >= screen) return null;
  return Math.abs(innerHeight + safeTop - screen) <= 2 ? screen : null;
}

const VARIABLE = '--dbk-app-height';

/** Keeps `--dbk-app-height` current in the installed app; returns the cleanup. */
export function watchAppHeight(): () => void {
  const probe = document.createElement('div');
  probe.setAttribute('aria-hidden', 'true');
  probe.style.cssText =
    'position:fixed;top:0;left:0;width:0;height:env(safe-area-inset-top,0px);visibility:hidden;pointer-events:none';
  document.body.append(probe);
  const root = document.documentElement;
  const update = () => {
    const height = fullScreenHeight({
      innerHeight: window.innerHeight,
      screenWidth: window.screen.width,
      screenHeight: window.screen.height,
      portrait: window.matchMedia('(orientation: portrait)').matches,
      safeTop: probe.getBoundingClientRect().height,
    });
    if (height === null) root.style.removeProperty(VARIABLE);
    else root.style.setProperty(VARIABLE, `${height}px`);
  };
  update();
  window.addEventListener('resize', update);
  window.addEventListener('orientationchange', update);
  return () => {
    window.removeEventListener('resize', update);
    window.removeEventListener('orientationchange', update);
    root.style.removeProperty(VARIABLE);
    probe.remove();
  };
}
