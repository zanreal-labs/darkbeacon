// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import type { PlaceMap } from '@darkbeacon/shared';
import { http, HttpResponse } from 'msw/http';
import { routes } from '@darkbeacon/shared';
import { renderWithProviders, setupMockServer } from '../../test/setup';
import { TooltipProvider } from '../../ui';
import { PingCard, pingPeople, pingTime } from './PingDetails';
import { useShowPlaceMap } from './pingPlaces';

const at = Date.UTC(2026, 11, 8, 20, 3);

// Names to characters, for portraits: Ayla Vex is one, Z4NR34L is not known.
setupMockServer(
  http.get(routes.eve.search.path, ({ request }) => {
    const q = new URL(request.url).searchParams.get('q');
    return HttpResponse.json({
      results: q === 'Ayla Vex' ? [{ id: 9, name: 'Ayla Vex', category: 'character', ticker: null }] : [],
      mode: 'exact',
      relinkToSearch: false,
    });
  }),
);

describe('a ping card', () => {
  it('says when in EVE time: the time today, yesterday, else a short date', () => {
    expect(pingTime(at, Date.UTC(2026, 11, 8, 23, 59))).toBe('20:03');
    expect(pingTime(at, Date.UTC(2026, 11, 9, 0, 30))).toBe('yesterday 20:03');
    expect(pingTime(at, Date.UTC(2026, 11, 11, 9))).toBe('8 Dec 20:03');
  });

  it('says who leads and who sent it in one line, with no dots', () => {
    expect(pingPeople('Z4NR34L', 'Z4NR34L')).toBe('Z4NR34L, FC');
    expect(pingPeople('z4nr34l ', 'Z4NR34L')).toBe('Z4NR34L, FC');
    expect(pingPeople('Ayla Vex', 'Z4NR34L')).toBe('FC Ayla Vex, sent by Z4NR34L');
    expect(pingPeople(undefined, 'Z4NR34L')).toBe('Sent by Z4NR34L');
    expect(pingPeople('Ayla Vex', null)).toBe('FC Ayla Vex');
    expect(pingPeople(undefined, null)).toBeNull();
  });

  it('shows the level in words, the time, the title, the message, the place with Copy, and the people', async () => {
    const place: PlaceMap = {
      systems: [],
      connections: [],
      systemLabels: [],
      nameOf: (id) => (id === 31000399 ? 'J164751' : undefined),
    };
    function Open() {
      useShowPlaceMap('m', place);
      return (
        <PingCard
          ping={{
            title: 'Form up',
            body: 'Bring scram.',
            level: 'strategic',
            fields: { formup: 31000399, fc: 'Ayla Vex' },
            solarSystemId: null,
            author: 'Z4NR34L',
            createdAt: at,
          }}
          now={at + 60_000}
          mapId="m"
          onSystem={() => {}}
          onAcknowledge={() => {}}
        />
      );
    }
    renderWithProviders(
      <TooltipProvider>
        <Open />
      </TooltipProvider>,
    );
    const card = screen.getByRole('article');
    expect(card.getAttribute('data-level')).toBe('strategic');
    expect(card.textContent).toBe(
      'Strategic20:03Form upBring scram.J164751FC Ayla Vex, sent by Z4NR34LAcknowledge',
    );
    expect(card.textContent).not.toContain('·');
    // The place centres the map; Copy follows it.
    const system = within(card).getByRole('button', { name: 'J164751' });
    expect(system.parentElement!.contains(within(card).getByRole('button', { name: 'Copy J164751' }))).toBe(
      true,
    );
    // One Acknowledge, no separate close.
    expect(within(card).getByRole('button', { name: 'Acknowledge' })).toBeTruthy();
    expect(within(card).queryByRole('button', { name: /Close|Dismiss/ })).toBeNull();
    // No Undo unless its sender still may.
    expect(within(card).queryByRole('button', { name: 'Undo' })).toBeNull();
    // The FC's portrait next to their name, from CCP's image server.
    await waitFor(() =>
      expect(card.querySelector('img')?.getAttribute('src')).toBe(
        'https://images.evetech.net/characters/9/portrait?size=32',
      ),
    );
    expect(card.querySelectorAll('img')).toHaveLength(1);
  });
});
