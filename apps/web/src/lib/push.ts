'use client';

import { routes, type PushKeyDto } from '@darkbeacon/shared';
import { api } from '../lib/api';

/**
 * Where this device stands with notifications from the app:
 * - `unsupported`: no Web Push in this browser;
 * - `install`: an iPhone or iPad gets them only in the app added to the Home Screen;
 * - `denied`: the person blocked them for this site (only the browser's settings undo that);
 * - `off` / `on`: whether this browser is subscribed.
 */
export type PushState = 'unsupported' | 'install' | 'denied' | 'off' | 'on';

const isIos = () =>
  /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

const standalone = () =>
  window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;

export async function pushState(): Promise<PushState> {
  if (typeof window === 'undefined') return 'unsupported';
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window))
    return isIos() && !standalone() ? 'install' : 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  const registration = await navigator.serviceWorker.getRegistration();
  const subscription = await registration?.pushManager.getSubscription();
  return subscription && Notification.permission === 'granted' ? 'on' : 'off';
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const base64 = (base64url + '='.repeat((4 - (base64url.length % 4)) % 4))
    .replace(/-/g, '+')
    .replace(/_/g, '/');
  const raw = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

/** Asks for permission (call it from a tap) and subscribes this browser; the new state. */
export async function turnPushOn(): Promise<PushState> {
  const { publicKey } = await api<PushKeyDto>(routes.notifications.pushKey.path);
  if (!publicKey) throw new Error('This server does not send notifications to devices.');
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return permission === 'denied' ? 'denied' : 'off';
  const registration = await navigator.serviceWorker.ready;
  let subscription = await registration.pushManager.getSubscription();
  if (!subscription)
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: keyBytes(publicKey),
    });
  const json = subscription.toJSON();
  await api<void>(routes.notifications.subscribe.path, {
    method: 'PUT',
    json: { endpoint: json.endpoint, keys: json.keys },
  });
  return 'on';
}

export async function turnPushOff(): Promise<PushState> {
  const registration = await navigator.serviceWorker.getRegistration();
  const subscription = await registration?.pushManager.getSubscription();
  if (subscription) {
    await api<void>(routes.notifications.unsubscribe.path, {
      method: 'POST',
      json: { endpoint: subscription.endpoint },
    }).catch(() => {});
    await subscription.unsubscribe();
  }
  return 'off';
}
