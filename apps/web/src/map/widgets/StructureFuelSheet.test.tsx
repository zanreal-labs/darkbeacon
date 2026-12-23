// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import userEvent from '@testing-library/user-event';
import { screen } from '@testing-library/react';
import type { KnownStructureDto, StructureStatusDto } from '@darkbeacon/shared';
import { renderWithProviders } from '../../test/setup';
import { TooltipProvider } from '../../ui';
import { burndown, StructureFuelSheet } from './StructureFuelSheet';
import { StructureStatusLine } from './StructureStatus';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 11, 20, 8);

describe('a structure fuel sheet', () => {
  it('draws what burned, with the refuel jump, and the line to empty', () => {
    const line = burndown(
      {
        readAt: NOW,
        fuelExpires: NOW + 30 * DAY,
        fuelHistory: [
          { at: NOW - 10 * DAY, fuelExpires: NOW + 4 * DAY },
          { at: NOW - 2 * DAY, fuelExpires: NOW + 30 * DAY },
        ],
      },
      NOW,
    );
    expect(line.past).toEqual([
      [NOW - 10 * DAY, 14],
      [NOW - 2 * DAY, 6],
      [NOW - 2 * DAY, 32],
      [NOW, 30],
    ]);
    expect(line.future).toEqual([
      [NOW, 30],
      [NOW + 30 * DAY, 0],
    ]);
  });

  it('says what it burns and how many blocks to bring for the days asked', async () => {
    const status: StructureStatusDto = {
      fuelExpires: Date.now() + 10 * DAY + 30 * 60_000,
      state: 'shield_vulnerable',
      stateTimerStart: null,
      stateTimerEnd: null,
      reinforceHour: 19,
      services: [
        { name: 'Moon Drilling', online: true },
        { name: 'Reprocessing', online: true },
      ],
      unanchorsAt: null,
      readAt: Date.now(),
    };
    const structure: KnownStructureDto & { status: StructureStatusDto } = {
      id: 1055335371793,
      name: 'J164751 - Whatever Fab',
      solarSystemId: 31001269,
      typeId: 35835,
      typeName: 'Athanor',
      owner: { id: 98742726, name: 'Whatever Bay', ticker: 'W BAY' },
      source: 'access',
      status,
    };
    renderWithProviders(
      <TooltipProvider>
        <StructureFuelSheet structure={structure} title="Whatever Fab" open onOpenChange={() => {}} />
      </TooltipProvider>,
    );
    expect(screen.getByText('RF 19:00')).toBeTruthy();
    // Athanor: drill 5 and reprocessing 10, 20 % off.
    expect(await screen.findByText('12 blocks an hour, 288 a day')).toBeTruthy();
    // 30 days wanted, 10 days 30 min there: 12 an hour for the rest, rounded up.
    expect(screen.getByText(/Bring/).textContent).toBe('Bring 5 755 blocks, 28 775 m³');
    const days = screen.getByRole('textbox', { name: 'Fuel for' });
    await userEvent.clear(days);
    await userEvent.type(days, '5');
    expect(screen.getByText('Enough fuel already')).toBeTruthy();
    expect(screen.getByRole('list', { name: 'Services' }).textContent).toContain('Moon Drilling');
  });

  it('leaves fuel and the reinforcement hour out of lists', () => {
    const status: StructureStatusDto = {
      fuelExpires: NOW + 10 * DAY,
      state: 'shield_vulnerable',
      stateTimerStart: null,
      stateTimerEnd: null,
      reinforceHour: 19,
      services: [],
      unanchorsAt: null,
      readAt: NOW,
    };
    renderWithProviders(
      <TooltipProvider>
        <StructureStatusLine status={status} now={NOW} details={false} />
      </TooltipProvider>,
    );
    expect(screen.getByLabelText('Structure status').childNodes.length).toBe(0);
  });
});
