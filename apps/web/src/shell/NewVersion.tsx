'use client';

import { useEffect, useRef, useState } from 'react';
import { routes, type HealthDto } from '@darkbeacon/shared';
import { api } from '../lib/api';
import { useConnectionStatus } from '../lib/RealtimeProvider';
import { onUpdateReady, reloadForUpdate } from '../pwa/update';
import { toast } from '../ui';

/** The build this page came from (next.config.ts); the server reports the one it serves now. */
const THIS_BUILD = process.env.DBK_BUILD_ID ?? null;
const CHECK_EVERY_MS = 5 * 60_000;
/** A page nobody touched for this long reloads itself once a new version is out (as Wanderer does). */
const IDLE_RELOAD_MS = 30 * 60_000;
const NOTICE_ID = 'new-version';

/** True when the server serves a build other than this page's. */
export function isOutdated(
  health: Pick<HealthDto, 'build'> | null,
  own: string | null = THIS_BUILD,
): boolean {
  return !!own && !!health?.build && health.build !== own;
}

/**
 * Offers a reload once the server runs a newer build than this page, or a new service worker
 * waits (one toast for both, staying until Reload or its X): checked every few minutes,
 * whenever the realtime connection comes back (a restart) and when the tab gets focus. A page left
 * alone for half an hour reloads by itself.
 */
export function NewVersion() {
  const status = useConnectionStatus();
  const [outdated, setOutdated] = useState(false);
  // Put away until the next page load: it stands over the page (the jump planner's route list,
  // the chain), and the idle reload still brings the new version.
  const [later, setLater] = useState(false);
  const lastInput = useRef(0);

  const check = useRef<() => void>(() => undefined);
  useEffect(() => {
    if (!THIS_BUILD) return;
    let cancelled = false;
    check.current = () =>
      void api<HealthDto>(routes.health.path)
        .then((health) => !cancelled && isOutdated(health) && setOutdated(true))
        .catch(() => undefined);
    const look = () => check.current();
    look();
    const timer = setInterval(look, CHECK_EVERY_MS);
    window.addEventListener('focus', look);
    return () => {
      cancelled = true;
      check.current = () => undefined;
      clearInterval(timer);
      window.removeEventListener('focus', look);
    };
  }, []);

  // A reconnect (the server restarted) is a good moment to look again; the first connect is the
  // page load, already looked at above.
  const connected = useRef(false);
  useEffect(() => {
    if (status !== 'open') return;
    if (connected.current) check.current();
    connected.current = true;
  }, [status]);

  // The installed app's service worker has the new version waiting: the same notice, not a second.
  useEffect(() => onUpdateReady(() => setOutdated(true)), []);

  useEffect(() => {
    if (!outdated) return;
    const touched = () => (lastInput.current = Date.now());
    touched();
    const events = ['pointerdown', 'keydown', 'wheel'] as const;
    for (const e of events) window.addEventListener(e, touched, { passive: true });
    const timer = setInterval(() => {
      if (Date.now() - lastInput.current >= IDLE_RELOAD_MS) void reloadForUpdate();
    }, 60_000);
    return () => {
      for (const e of events) window.removeEventListener(e, touched);
      clearInterval(timer);
    };
  }, [outdated]);

  useEffect(() => {
    if (!outdated || later) return;
    toast({
      id: NOTICE_ID,
      title: 'Darkbeacon was updated',
      // What's new is a full page load, so the list comes from the new version.
      description: (
        <>
          Reload to get the new version. <a href="/changelog">What&apos;s new</a>
        </>
      ),
      tone: 'info',
      duration: Infinity,
      // Through the new service worker too, when one is waiting.
      action: { label: 'Reload', onClick: () => void reloadForUpdate() },
      // Its X puts it away until the next page load; the idle reload still brings the new version.
      onClose: () => setLater(true),
    });
    // No dismissal on cleanup: a dismissed id shown again stays gone in Sonner (StrictMode runs
    // effects twice), and the shell that holds this lives as long as the page.
  }, [outdated, later]);

  return null;
}
