'use client';

/**
 * The native apps for macOS and iOS (apps/native, docs/native.md) show this site in their window
 * and put this bridge on the page before it loads. In a browser it is absent.
 */
export interface NativeBridge {
  platform: 'ios' | 'macos';
  /** Apple's push environment of this build: `sandbox` for development builds. */
  environment: 'sandbox' | 'production';
  /** The app's version. */
  version: string;
  /**
   * Asks for permission (the system's prompt, the first time) and registers with APNs: this
   * device's token. Rejects when the person said no or APNs could not be reached.
   */
  pushToken(): Promise<string>;
}

declare global {
  interface Window {
    __DARKBEACON_NATIVE__?: NativeBridge;
  }
}

/** The native app's bridge when this page runs in it, else null. */
export function nativeApp(): NativeBridge | null {
  if (typeof window === 'undefined') return null;
  const bridge = window.__DARKBEACON_NATIVE__;
  return bridge && typeof bridge.pushToken === 'function' ? bridge : null;
}
