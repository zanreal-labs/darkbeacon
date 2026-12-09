'use client';

import { routes, type PushKeyDto } from '@darkbeacon/shared';
import { api } from '../lib/api';
import { nativeApp, type NativeBridge } from './native';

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

/**
 * In the native apps (lib/native.ts) notifications come through APNs, not Web Push: this device's
 * choice is kept here (`on` once its token reached the server, `off` once the person turned it
 * off), so a launch registers again only while it is on or was never chosen.
 */
export const NATIVE_PUSH_KEY = 'dbk.native-push.v1';

function nativeChoice(): 'on' | 'off' | null {
  try {
    const value = localStorage.getItem(NATIVE_PUSH_KEY);
    return value === 'on' || value === 'off' ? value : null;
  } catch {
    return null;
  }
}

function setNativeChoice(value: 'on' | 'off'): void {
  try {
    localStorage.setItem(NATIVE_PUSH_KEY, value);
  } catch {
    // Storage blocked: the switch still works for this launch.
  }
}

/** The token this launch registered (turning it off sends it back without asking APNs again). */
let nativeToken: string | null = null;

/** Registers this app with APNs and hands its token to the server; the new state. */
async function nativeOn(app: NativeBridge): Promise<PushState> {
  const { native } = await api<PushKeyDto>(routes.notifications.pushKey.path);
  if (native === false) throw new Error('This server does not send notifications to the apps yet.');
  let token: string;
  try {
    token = await app.pushToken();
  } catch (error) {
    // The system's prompt was answered no (or was answered no before): only Settings undo it.
    if (/denied|not allowed|permission/i.test(error instanceof Error ? error.message : String(error)))
      return 'denied';
    throw error;
  }
  await api<void>(routes.notifications.nativeSubscribe.path, {
    method: 'PUT',
    json: { token, platform: app.platform, environment: app.environment },
  });
  nativeToken = token;
  setNativeChoice('on');
  return 'on';
}

async function nativeOff(app: NativeBridge): Promise<PushState> {
  setNativeChoice('off');
  const token = nativeToken ?? (await app.pushToken().catch(() => null));
  nativeToken = null;
  if (token)
    await api<void>(routes.notifications.nativeUnsubscribe.path, { method: 'POST', json: { token } }).catch(
      () => {},
    );
  return 'off';
}

/**
 * At launch in the native app, once signed in: registers again unless the person turned it off on
 * this device (tokens change; the server keeps the newest). Quiet: a failure leaves the bell's switch off.
 */
export async function registerNativePush(): Promise<PushState | null> {
  const app = nativeApp();
  if (!app || nativeChoice() === 'off') return null;
  try {
    return await nativeOn(app);
  } catch {
    return null;
  }
}

export async function pushState(): Promise<PushState> {
  if (typeof window === 'undefined') return 'unsupported';
  if (nativeApp()) return nativeChoice() === 'on' ? 'on' : 'off';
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
  const app = nativeApp();
  if (app) return nativeOn(app);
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
  const app = nativeApp();
  if (app) return nativeOff(app);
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
