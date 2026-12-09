'use client';

import { routes, type HealthDto } from '@darkbeacon/shared';
import { api } from '../lib/api';

/** How long Reload looks for the new build's worker before reloading without it. */
export const FIND_WORKER_MS = 3_000;

/** Set in the tab that asked for the update, so only that tab reloads when the new worker takes over. */
let reloading = false;

/** A new worker waits to take over: the one "Darkbeacon was updated" notice shows it. */
let ready = false;
const readyListeners = new Set<() => void>();

/** Says a new version waits (the service worker's side); the notice offers the reload. */
export function announceUpdate(): void {
  ready = true;
  readyListeners.forEach((l) => l());
}

/** Calls `listener` once a new worker waits (at once when one already does); returns the stop. */
export function onUpdateReady(listener: () => void): () => void {
  if (ready) listener();
  readyListeners.add(listener);
  return () => readyListeners.delete(listener);
}

/** Lets a waiting worker take over, then reloads this tab with it. */
export function activateWorker(worker: ServiceWorker): void {
  reloading = true;
  navigator.serviceWorker.addEventListener('controllerchange', () => window.location.reload(), {
    once: true,
  });
  worker.postMessage({ type: 'SKIP_WAITING' });
  // The worker should take over at once; reload anyway if it does not.
  window.setTimeout(() => window.location.reload(), 4_000);
}

/**
 * Reloads to a new version, through the new build's worker so both are new. Browsers look for a
 * new worker only now and then, so it is usually not known yet when Reload is pressed: found only
 * after the reload, it waited there and asked for a second Reload. It is looked for first.
 */
export async function reloadForUpdate(): Promise<void> {
  if (reloading) return;
  reloading = true;
  const sw = navigator.serviceWorker;
  const registration = sw?.controller ? await sw.getRegistration?.().catch(() => undefined) : undefined;
  const worker = registration ? await newWorker(registration, FIND_WORKER_MS) : null;
  if (worker) return activateWorker(worker);
  reloading = false;
  window.location.reload();
}

/** The waiting worker, or the one being installed once it is ready; null when none comes in `ms`. */
function newWorker(registration: ServiceWorkerRegistration, ms: number): Promise<ServiceWorker | null> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (worker: ServiceWorker | null) => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      registration.removeEventListener('updatefound', look);
      resolve(worker);
    };
    const timer = window.setTimeout(() => finish(null), ms);
    function look() {
      if (registration.waiting) return finish(registration.waiting);
      const installing = registration.installing;
      installing?.addEventListener('statechange', () => {
        if (installing.state === 'installed') finish(registration.waiting ?? installing);
        else if (installing.state === 'redundant') finish(null);
      });
    }
    registration.addEventListener('updatefound', look);
    look();
    if (registration.waiting || registration.installing) return;
    // Asks the server for /sw.js now; a new one shows up as `installing` before this resolves.
    registration.update().then(
      () => {
        if (!registration.installing && !registration.waiting) finish(null);
      },
      () => finish(null),
    );
  });
}

/**
 * A new worker waits. A page already on the build the server serves (just reloaded into it, or
 * opened after the release) lets it take over quietly; an older page offers the reload.
 */
export async function settleWaitingWorker(
  worker: ServiceWorker,
  isCurrent: () => Promise<boolean> = pageIsCurrent,
): Promise<void> {
  if (await isCurrent().catch(() => false)) worker.postMessage({ type: 'SKIP_WAITING' });
  else announceUpdate();
}

/** True when this page comes from the build the server serves now. */
async function pageIsCurrent(): Promise<boolean> {
  const own = process.env.DBK_BUILD_ID;
  if (!own) return false;
  const health = await api<HealthDto>(routes.health.path);
  return health.build === own;
}

/**
 * Calls `onWaiting` whenever a new worker has installed and waits to replace the one controlling
 * this page (not for the very first install, which takes over on its own).
 */
export function watchForWaitingWorker(
  registration: ServiceWorkerRegistration,
  onWaiting: (worker: ServiceWorker) => void,
): () => void {
  const controlled = () => !!navigator.serviceWorker.controller;
  if (registration.waiting && controlled()) onWaiting(registration.waiting);
  const found = () => {
    const worker = registration.installing;
    worker?.addEventListener('statechange', () => {
      if (worker.state === 'installed' && controlled()) onWaiting(worker);
    });
  };
  registration.addEventListener('updatefound', found);
  return () => registration.removeEventListener('updatefound', found);
}
