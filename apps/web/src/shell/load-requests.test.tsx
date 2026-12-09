// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { act, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw/http';
import { routes, type ThemesDto } from '@darkbeacon/shared';
import { FakeSocket, renderWithProviders, setupMockServer } from '../test/setup';
import { SessionSync } from './Session';

const server = setupMockServer();

describe('requests on a page load', () => {
  it('asks for the theme list once for the signed-in account, and again for another account', async () => {
    const asked: string[] = [];
    let account = 'acc-1';
    server.use(
      http.get(routes.themes.list.path, () => {
        asked.push(account);
        const body: ThemesDto = {
          themes: [],
          defaultThemeId: 'system',
          selectedThemeId: null,
          accountId: account,
        };
        return HttpResponse.json(body);
      }),
    );
    const { rerender } = renderWithProviders(<SessionSync accountId="acc-1" />);
    await waitFor(() => expect(asked).toEqual(['acc-1']));
    // Nothing else is asked for once the answer is in.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(asked).toEqual(['acc-1']);

    account = 'acc-2';
    rerender(<SessionSync accountId="acc-2" />);
    await waitFor(() => expect(asked).toEqual(['acc-1', 'acc-2']));
  });

  it('checks for a new version once on load and again when the connection comes back', async () => {
    vi.stubEnv('DBK_BUILD_ID', 'build-1');
    const { NewVersion } = await import('./NewVersion');
    let asked = 0;
    server.use(
      http.get(routes.health.path, () => {
        asked += 1;
        return HttpResponse.json({ status: 'ok', build: 'build-1' });
      }),
    );
    FakeSocket.last = null;
    const { realtime } = renderWithProviders(<NewVersion />);
    if (!FakeSocket.last) act(() => realtime.start());
    act(() => FakeSocket.last!.open());
    await waitFor(() => expect(asked).toBe(1));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(asked).toBe(1);

    // The server restarted: the socket drops and comes back.
    act(() => FakeSocket.last!.close());
    await waitFor(() => expect(realtime.status).not.toBe('open'));
    act(() => realtime.reconnect());
    act(() => FakeSocket.last!.open());
    await waitFor(() => expect(asked).toBe(2));
    vi.unstubAllEnvs();
  });
});
