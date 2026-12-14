// The page's bridge to the app (src/lib.rs puts it on every page of the site, before the page's own
// scripts): window.__DARKBEACON_NATIVE__ for the web app (apps/web/src/lib/native.ts), links to
// other sites opened in the browser, and a tapped notification opening its page.
(() => {
  'use strict';
  const SITE = '__SITE_ORIGIN__';
  if (window.top !== window || location.origin !== SITE || window.__DARKBEACON_NATIVE__) return;

  const core = () => (window.__TAURI__ && window.__TAURI__.core) || null;
  const invoke = (command, args) => {
    const api = core();
    return api
      ? api.invoke(command, args)
      : Promise.reject(new Error('Darkbeacon: no connection to the app'));
  };

  // ---------- notifications (APNs) ----------

  // Android has no push yet (no FCM): the bell's switch says why instead of asking.
  const ANDROID = '__PLATFORM__' === 'android';
  const IOS = '__PLATFORM__' === 'ios';

  /** Asks for permission (once), registers with APNs: this device's token, in lower case. */
  const pushToken = async () => {
    if (ANDROID) throw new Error('Darkbeacon for Android cannot show notifications on this device yet');
    const token = await invoke('plugin:notifications|register_for_push_notifications');
    // A token comes even when the person said no; then nothing would show, so it counts as a no.
    const granted = await invoke('plugin:notifications|is_permission_granted').catch(() => null);
    if (granted === false) throw new Error('Notifications are not allowed for Darkbeacon');
    return String(token).toLowerCase();
  };

  /** A tapped notification opens its page (a path of the site; the server sends `url`). */
  const openPage = (address) => {
    if (typeof address !== 'string' || !address) return;
    let target;
    try {
      target = new URL(address, location.href);
    } catch {
      return;
    }
    if (target.origin !== SITE || target.href === location.href) return;
    location.assign(target.href);
  };

  const listen = () => {
    const api = core();
    if (ANDROID || !api || typeof api.addPluginListener !== 'function') return;
    api
      .addPluginListener('notifications', 'notificationClicked', (event) =>
        openPage(event && event.data ? event.data.url : null),
      )
      // Now the app hands over a tap that started it (held until a page listens).
      .then(() => invoke('plugin:notifications|set_click_listener_active', { active: true }))
      .catch(() => {});
  };

  // ---------- links to other sites ----------

  /** An address for the browser: another site, or mail. Null: the window's own business. */
  const outside = (href) => {
    let url;
    try {
      url = new URL(String(href), location.href);
    } catch {
      return null;
    }
    if (url.protocol === 'mailto:') return url.href;
    if ((url.protocol === 'https:' || url.protocol === 'http:') && url.origin !== SITE) return url.href;
    return null;
  };
  const openOutside = (href) => invoke('open_external', { url: href }).catch(() => {});

  document.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.button !== 0) return;
    const target = event.target;
    const anchor = target && typeof target.closest === 'function' ? target.closest('a[href]') : null;
    if (!anchor || anchor.hasAttribute('download')) return;
    const href = outside(anchor.href);
    if (!href) return;
    event.preventDefault();
    openOutside(href);
  });

  const ownOpen = window.open.bind(window);
  window.open = (url, target, features) => {
    const href = url == null ? null : outside(url);
    if (href) {
      openOutside(href);
      return null;
    }
    return ownOpen(url, target, features);
  };

  // ---------- the status bar (iPhone) ----------

  // The window starts below the status bar; the app paints that strip in the page's own
  // background, followed as the theme changes (light, dark, the person's choice).
  let painted = '';
  const paintStatusBar = () => {
    const body = document.body;
    let colour = body ? getComputedStyle(body).backgroundColor : '';
    if (!colour || colour === 'rgba(0, 0, 0, 0)' || colour === 'transparent')
      colour = getComputedStyle(document.documentElement).backgroundColor;
    if (!colour || colour === painted || colour === 'rgba(0, 0, 0, 0)') return;
    painted = colour;
    invoke('set_status_bar_colour', { colour }).catch(() => {});
  };
  if (IOS) {
    let frame = 0;
    const later = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(paintStatusBar);
    };
    const watch = () => {
      later();
      const observer = new MutationObserver(later);
      observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['class', 'style', 'data-theme'],
      });
      if (document.body)
        observer.observe(document.body, {
          attributes: true,
          attributeFilter: ['class', 'style', 'data-theme'],
        });
      matchMedia('(prefers-color-scheme: dark)').addEventListener('change', later);
      window.addEventListener('pageshow', later);
    };
    if (document.readyState === 'loading')
      document.addEventListener('DOMContentLoaded', watch, { once: true });
    else watch();
  }

  Object.defineProperty(window, '__DARKBEACON_NATIVE__', {
    value: Object.freeze({
      platform: '__PLATFORM__',
      environment: '__ENVIRONMENT__',
      version: '__VERSION__',
      pushToken,
    }),
    writable: false,
    configurable: false,
  });

  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', listen, { once: true });
  else listen();
})();
