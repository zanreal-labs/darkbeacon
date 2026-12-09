'use client';

import { useEffect } from 'react';
import { useMe } from '../lib/session';
import { nativeApp } from '../lib/native';
import { registerNativePush } from '../lib/push';

/**
 * In the native apps (docs/native.md): once signed in, this launch registers with APNs and hands
 * the device's token to the server, unless the person turned notifications off on this device
 * (the bell's switch). Renders nothing; in a browser it does nothing.
 */
export function NativePush() {
  const signedIn = !!useMe({ enabled: !!nativeApp() }).data;
  useEffect(() => {
    if (signedIn) void registerNativePush();
  }, [signedIn]);
  return null;
}
