// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { NATIVE_PUSH_KEY, pushState, registerNativePush, turnPushOff, turnPushOn } from './push';

const { api } = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock('./api', () => ({ api }));

const TOKEN = 'ab'.repeat(32);

describe('notifications in the native apps (APNs)', () => {
  let pushToken: ReturnType<typeof vi.fn<() => Promise<string>>>;

  beforeEach(() => {
    localStorage.clear();
    api.mockReset();
    api.mockImplementation(async (path: string) =>
      path === '/api/notifications/push/key' ? { publicKey: 'BKey', native: true } : undefined,
    );
    pushToken = vi.fn(async () => TOKEN);
    window.__DARKBEACON_NATIVE__ = { platform: 'ios', environment: 'sandbox', version: '0.1.0', pushToken };
  });

  afterEach(() => {
    delete window.__DARKBEACON_NATIVE__;
  });

  it("registers at launch and hands the device's token to the server, not Web Push", async () => {
    expect(await pushState()).toBe('off');
    expect(await registerNativePush()).toBe('on');
    expect(api).toHaveBeenCalledWith('/api/notifications/push/native', {
      method: 'PUT',
      json: { token: TOKEN, platform: 'ios', environment: 'sandbox' },
    });
    expect(await pushState()).toBe('on');
  });

  it('stays off on this device once turned off, until turned on again', async () => {
    await turnPushOn();
    expect(await turnPushOff()).toBe('off');
    expect(api).toHaveBeenLastCalledWith('/api/notifications/push/native/unsubscribe', {
      method: 'POST',
      json: { token: TOKEN },
    });
    expect(localStorage.getItem(NATIVE_PUSH_KEY)).toBe('off');
    api.mockClear();
    expect(await registerNativePush()).toBeNull();
    expect(api).not.toHaveBeenCalled();
    expect(await turnPushOn()).toBe('on');
  });

  it("says so when the system's prompt was answered no, or the server sends nothing to the apps", async () => {
    pushToken.mockRejectedValueOnce(new Error('Notifications are not allowed for Darkbeacon'));
    expect(await turnPushOn()).toBe('denied');
    api.mockImplementation(async () => ({ publicKey: null, native: false }));
    await expect(turnPushOn()).rejects.toThrow(/does not send notifications to the apps/);
    // At launch a failure stays quiet.
    expect(await registerNativePush()).toBeNull();
  });

  it('leaves browsers to Web Push', async () => {
    delete window.__DARKBEACON_NATIVE__;
    expect(await registerNativePush()).toBeNull();
    // jsdom has no Push API.
    expect(await pushState()).toBe('unsupported');
  });
});
