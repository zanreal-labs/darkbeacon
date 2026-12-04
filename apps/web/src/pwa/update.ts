'use client';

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

/** Reloads to a new version: through the waiting worker when there is one, so both are new. */
export async function reloadForUpdate(): Promise<void> {
  if (reloading) return;
  const registration = await navigator.serviceWorker?.getRegistration?.().catch(() => undefined);
  if (registration?.waiting && navigator.serviceWorker.controller) activateWorker(registration.waiting);
  else window.location.reload();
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
