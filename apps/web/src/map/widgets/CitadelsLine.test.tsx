// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw/http';
import { routes, type KnownStructuresDto } from '@darkbeacon/shared';
import { meFixture } from '../../test/fixtures';
import { renderWithProviders, setupMockServer } from '../../test/setup';
import { CitadelsLine } from './SystemDetails';

const PERIMETER = 30000144;
const JITA = 30000142;

const answers: Record<number, KnownStructuresDto> = {
  [PERIMETER]: {
    access: null,
    structures: [
      {
        id: 1,
        name: 'Perimeter - Tranquility Trading Tower',
        solarSystemId: PERIMETER,
        typeId: 35834,
        typeName: 'Keepstar',
        owner: { id: 98000001, name: 'Corp', ticker: 'CRP' },
        source: 'public',
      },
      ...[2, 3].map((id) => ({
        id,
        name: `Perimeter - Fort ${id}`,
        solarSystemId: PERIMETER,
        typeId: 35833,
        typeName: 'Fortizar',
        owner: null,
        source: 'public' as const,
      })),
    ],
  },
  [JITA]: { access: 'scope', structures: [] },
};

setupMockServer(
  http.get(routes.accounts.me.path, () => HttpResponse.json(meFixture())),
  http.get(routes.routing.structures.path, ({ request }) => {
    const id = Number(new URL(request.url).searchParams.get('systems'));
    return HttpResponse.json(answers[id]);
  }),
);

describe('CitadelsLine', () => {
  it('says which citadels stand in a system, biggest first, names on hover', async () => {
    renderWithProviders(<CitadelsLine solarSystemId={PERIMETER} name="Perimeter" />);
    const line = await screen.findByTestId('citadels');
    expect(line.textContent).toBe('Keepstar · 2 Fortizar');
    expect(screen.getByText('Keepstar').closest('span')!.title).toBe('Tranquility Trading Tower [CRP]');
  });

  it('grants the access in one tap when no character lets EVE tell', async () => {
    renderWithProviders(<CitadelsLine solarSystemId={JITA} name="Jita" />);
    expect((await screen.findByTestId('citadels')).textContent).toBe('Citadels here need Citadels access.');
    const link = screen.getByRole('link', { name: 'Grant access' });
    // The main character's Access page with Citadels ticked.
    await waitFor(() =>
      expect(link.getAttribute('href')).toBe('/characters/access?character=3900000001&add=structures'),
    );
  });
});
