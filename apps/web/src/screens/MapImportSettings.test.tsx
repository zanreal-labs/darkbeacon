// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';
import { routes, type ImportSyncDto, type MapDto } from '@darkbeacon/shared';
import { MAP_ID } from '../test/fixtures';
import { installFlowMocks, renderWithProviders, setupMockServer } from '../test/setup';
import { ToastProvider, TooltipProvider } from '../ui';
import { MapImportSettings } from './MapImportSettings';

installFlowMocks();

let sync: ImportSyncDto = {
  id: 'sync-1',
  mapId: MAP_ID,
  source: { kind: 'wanderer-api', host: 'wanderer.example', slug: 'home', name: 'Home' },
  intervalMinutes: 5,
  removeMissing: false,
  accountId: 'acc-demo',
  enabled: true,
  lastRunAt: null,
  lastJobId: null,
  lastError: null,
  nextRunAt: null,
  createdAt: 0,
};
const patches: unknown[] = [];

setupMockServer(
  http.get(routes.imports.sync.path, () => HttpResponse.json(sync)),
  http.patch(routes.imports.updateSync.path, async ({ request }) => {
    const body = (await request.json()) as { removeMissing: boolean };
    patches.push(body);
    sync = { ...sync, ...body };
    return HttpResponse.json(sync);
  }),
);

describe('map import settings', () => {
  it('turns on removing what Wanderer removed on a running sync', async () => {
    renderWithProviders(
      <TooltipProvider>
        <ToastProvider>
          <MapImportSettings map={{ id: MAP_ID, slug: 'home' } as MapDto} />
        </ToastProvider>
      </TooltipProvider>,
    );
    const box = await screen.findByRole('checkbox', { name: /Remove what Wanderer removed/ });
    expect(box.getAttribute('aria-checked')).toBe('false');
    await userEvent.click(box);
    await waitFor(() => expect(patches).toEqual([{ removeMissing: true }]));
    expect(await screen.findByText(/every 5 minutes and removes what Wanderer removed/)).toBeTruthy();
  });
});
