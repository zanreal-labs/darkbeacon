// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithProviders } from '../../test/setup';
import { TooltipProvider } from '../../ui';
import type { PlaceMap } from '@darkbeacon/shared';
import { PingMeta, pingTime } from './PingDetails';
import { useShowPlaceMap } from './pingPlaces';

const at = Date.UTC(2026, 11, 8, 20, 3);

describe('what is set on a ping', () => {
  it('says when in EVE time: the time today, yesterday, else a short date', () => {
    expect(pingTime(at, Date.UTC(2026, 11, 8, 23, 59))).toBe('20:03');
    expect(pingTime(at, Date.UTC(2026, 11, 9, 0, 30))).toBe('yesterday 20:03');
    expect(pingTime(at, Date.UTC(2026, 11, 11, 9))).toBe('8 Dec 20:03');
  });

  it('puts a piece to a line with no separators, the place first, and Copy right after it only where asked', () => {
    const ping = {
      fields: { formup: 31000399, fc: 'Asha Naskingar' },
      solarSystemId: null,
      author: 'Asha Naskingar',
      createdAt: at,
    };
    const place: PlaceMap = {
      systems: [],
      connections: [],
      systemLabels: [],
      nameOf: (id) => (id === 31000399 ? 'J164751' : undefined),
    };
    function Open({ copy = false }: { copy?: boolean }) {
      useShowPlaceMap('m', place);
      return <PingMeta ping={ping} now={at + 60_000} mapId="m" onSystem={() => {}} copy={copy} />;
    }
    const { unmount } = renderWithProviders(
      <TooltipProvider>
        <Open />
      </TooltipProvider>,
    );
    const lines = [...screen.getByText('FC Asha Naskingar').parentElement!.children].map(
      (l) => l.textContent,
    );
    expect(lines).toEqual(['J164751', 'FC Asha Naskingar', 'Sent by Asha Naskingar', '20:03 EVE']);
    expect(document.body.textContent).not.toContain('·');
    // In the bell the system is a link to the map, with no Copy beside it.
    expect(screen.queryByRole('button', { name: 'Copy J164751' })).toBeNull();
    unmount();
    renderWithProviders(
      <TooltipProvider>
        <Open copy />
      </TooltipProvider>,
    );
    const system = screen.getByRole('button', { name: 'J164751' });
    // On the map's card Copy follows the system name, on the same line.
    expect(system.parentElement!.contains(screen.getByRole('button', { name: 'Copy J164751' }))).toBe(true);
  });
});
