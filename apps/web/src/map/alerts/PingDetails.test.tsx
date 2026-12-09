// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithProviders } from '../../test/setup';
import { TooltipProvider } from '../../ui';
import { PingMeta, pingTime } from './PingDetails';

const at = Date.UTC(2026, 11, 8, 20, 3);

describe('a ping in one line', () => {
  it('says when in EVE time: the time today, yesterday, else a short date', () => {
    expect(pingTime(at, Date.UTC(2026, 11, 8, 23, 59))).toBe('20:03');
    expect(pingTime(at, Date.UTC(2026, 11, 9, 0, 30))).toBe('yesterday 20:03');
    expect(pingTime(at, Date.UTC(2026, 11, 11, 9))).toBe('8 Dec 20:03');
  });

  it('keeps each part whole, the system first, and Copy right after it only where asked', () => {
    const ping = {
      fields: { formup: 31000399, fc: 'Asha Naskingar' },
      solarSystemId: null,
      author: 'Asha Naskingar',
      createdAt: at,
    };
    const names = () => ({ shown: 'J164751', name: 'J164751' });
    const { unmount } = renderWithProviders(
      <TooltipProvider>
        <PingMeta ping={ping} now={at + 60_000} systemName={names} onSystem={() => {}} />
      </TooltipProvider>,
    );
    const line = screen.getByText('FC Asha Naskingar').parentElement!;
    expect(line.textContent).toBe('J164751 · FC Asha Naskingar · 20:03 EVE');
    // In the bell the system is a link to the map, with no Copy beside it.
    expect(screen.queryByRole('button', { name: 'Copy J164751' })).toBeNull();
    unmount();
    renderWithProviders(
      <TooltipProvider>
        <PingMeta ping={ping} now={at + 60_000} systemName={names} onSystem={() => {}} copy />
      </TooltipProvider>,
    );
    const system = screen.getByRole('button', { name: 'J164751' });
    // On the map's card Copy follows the system name, inside the same part.
    expect(system.parentElement!.contains(screen.getByRole('button', { name: 'Copy J164751' }))).toBe(true);
  });
});
