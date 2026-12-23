// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ChatReportDto } from '@darkbeacon/shared';
import { installFlowMocks, renderWithProviders } from '../../test/setup';
import { TooltipProvider } from '../../ui';
import { IntelChannelsSheet } from './IntelChannelsSheet';
import { openMapTool } from '../tools';
import type { ChatReaderState } from './useChatReader';

installFlowMocks();

const report: ChatReportDto = {
  id: 'r',
  channel: 'Wormhole Intel',
  author: 'Scout One',
  text: 'Amamake 3 reds',
  time: Date.now() - 5 * 60_000,
  systems: [{ id: 30002537, name: 'Amamake' }],
  clear: false,
};

function show(reader: Partial<ChatReaderState>, reports: ChatReportDto[] = [], canSend = true) {
  const state: ChatReaderState = {
    status: 'off',
    channels: [],
    chosen: [],
    choose: vi.fn(),
    start: vi.fn(async () => {}),
    stop: vi.fn(),
    ...reader,
  };
  renderWithProviders(
    <TooltipProvider>
      <IntelChannelsSheet
        mapId="m1"
        reports={reports}
        reader={state}
        canSend={canSend}
        canPing
        onSelectSystem={() => {}}
      />
    </TooltipProvider>,
  );
  act(() => openMapTool('intel-channels'));
  return state;
}

it('starts with the folder, then the channels', async () => {
  const reader = show({});
  await userEvent.click(await screen.findByRole('button', { name: 'Pick the folder' }));
  expect(reader.start).toHaveBeenCalledOnce();
});

it('lets the reader pick channels and stop', async () => {
  const reader = show({ status: 'reading', channels: ['Corp', 'Wormhole Intel'] });
  await userEvent.click(await screen.findByRole('combobox', { name: 'Channels to read' }));
  await userEvent.click(screen.getByRole('option', { name: 'Wormhole Intel' }));
  expect(reader.choose).toHaveBeenCalledWith(['Wormhole Intel']);
  await userEvent.keyboard('{Escape}');
  expect(screen.getByText(/!ping/)).toBeTruthy();
});

it('says where it works when the browser cannot read folders, and still lists the reports', async () => {
  show({ status: 'unsupported' }, [report]);
  expect(await screen.findByText('Open Darkbeacon in Chrome or Edge on your computer')).toBeTruthy();
  expect(screen.getByText('Amamake 3 reds')).toBeTruthy();
  expect(screen.getByText('Scout One in Wormhole Intel')).toBeTruthy();
  expect(screen.getByText('5m ago')).toBeTruthy();
});

it('shows viewers the reports only', async () => {
  show({}, [report], false);
  expect(await screen.findByText('Amamake 3 reds')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Pick the folder' })).toBeNull();
});
