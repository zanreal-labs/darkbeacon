// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';
import { buildPath, routes } from '@darkbeacon/shared';
import { MAP_ID } from '../../test/fixtures';
import { renderWithProviders, setupMockServer } from '../../test/setup';
import { Toaster, TooltipProvider } from '../../ui';
import { useMapStore } from '../useMapStore';
import { usePasteWhere, type PasteChoices } from './PasteWhere';
import { useSignaturePaste } from './SignaturesSection';
import { useMapPaste } from './useMapPaste';

const HOME = 31000001;
const HERE = 31000002;
const server = setupMockServer();
const SCANNER = 'ABC-123\tCosmic Signature\tWormhole\tUnstable Wormhole\t100.0%\t4.2 AU';

function Map({ choices, onPicked }: { choices: PasteChoices | null; onPicked(id: number): void }) {
  const store = useMapStore(MAP_ID);
  const paste = useSignaturePaste(MAP_ID, HOME, store);
  const where = usePasteWhere(choices, onPicked);
  useMapPaste({ enabled: true, solarSystemId: HOME, signatures: paste, structures: paste, where: where.ask });
  return (
    <>
      <div tabIndex={-1} data-testid="map" />
      {where.dialog}
    </>
  );
}

function setup(choices: PasteChoices | null) {
  const posted: number[] = [];
  for (const id of [HOME, HERE])
    server.use(
      http.post(buildPath(routes.signatures.paste.path, { mapId: MAP_ID, solarSystemId: id }), () => {
        posted.push(id);
        return HttpResponse.json({ added: 1, updated: 0, removed: 0, skipped: [] });
      }),
    );
  const onPicked = vi.fn();
  renderWithProviders(
    <TooltipProvider>
      <Map choices={choices} onPicked={onPicked} />
      <Toaster />
    </TooltipProvider>,
  );
  return { posted, onPicked };
}

const choices: PasteChoices = {
  home: { solarSystemId: HOME, label: 'Whatever Bay (Home)' },
  here: [{ solarSystemId: HERE, label: 'J120412 (WH1)' }],
};

describe('usePasteWhere', () => {
  it('asks whether a paste is for home or where the viewer is, and selects the one picked', async () => {
    const user = userEvent.setup();
    const { posted, onPicked } = setup(choices);
    await user.click(screen.getByTestId('map'));
    await user.paste(SCANNER);
    expect(await screen.findByRole('dialog', { name: 'Paste into which system?' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Whatever Bay (Home)' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'J120412 (WH1)' }));
    await waitFor(() => expect(posted).toEqual([HERE]));
    expect(onPicked).toHaveBeenCalledWith(HERE);
  });

  it('pastes into home when home is picked, and drops the paste when closed', async () => {
    const user = userEvent.setup();
    const { posted } = setup(choices);
    await user.click(screen.getByTestId('map'));
    await user.paste(SCANNER);
    await user.click(await screen.findByRole('button', { name: 'Whatever Bay (Home)' }));
    await waitFor(() => expect(posted).toEqual([HOME]));

    await user.click(screen.getByTestId('map'));
    await user.paste(SCANNER);
    await user.click(await screen.findByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(posted).toEqual([HOME]);
  });

  it('does not ask without choices', async () => {
    const user = userEvent.setup();
    const { posted } = setup(null);
    await user.click(screen.getByTestId('map'));
    await user.paste(SCANNER);
    await waitFor(() => expect(posted).toEqual([HOME]));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
