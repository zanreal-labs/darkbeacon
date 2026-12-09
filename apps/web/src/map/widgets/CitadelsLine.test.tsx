// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import userEvent from '@testing-library/user-event';
import { act, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw/http';
import { routes, type KnownStructuresDto } from '@darkbeacon/shared';
import { meFixture } from '../../test/fixtures';
import { catchGrant } from '../../test/grant';
import { renderWithProviders, setupMockServer } from '../../test/setup';
import { TooltipProvider } from '../../ui';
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
  it('says which citadels stand in a system, biggest first, names in the tooltip', async () => {
    renderWithProviders(
      <TooltipProvider>
        <CitadelsLine solarSystemId={PERIMETER} name="Perimeter" />
      </TooltipProvider>,
    );
    const line = await screen.findByTestId('citadels');
    expect(line.textContent).toBe('Keepstar, 2 Fortizar');
    expect(line.querySelector('[title]')).toBeNull();
    act(() => screen.getByText('Keepstar').closest<HTMLElement>('[tabindex]')!.focus());
    expect((await screen.findByRole('tooltip')).textContent).toBe('Tranquility Trading Tower [CRP]');
  });

  it('grants the access in one tap when no character lets EVE tell', async () => {
    renderWithProviders(<CitadelsLine solarSystemId={JITA} name="Jita" />);
    expect((await screen.findByTestId('citadels')).textContent).toBe('Citadels here need Citadels access.');
    // EVE's sign-in for the main character at once.
    const grant = catchGrant();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Grant access' })).toBeTruthy());
    await userEvent.click(screen.getByRole('button', { name: 'Grant access' }));
    expect(grant.signIn()).toMatchObject({ path: '/api/auth/eve/login' });
    expect(grant.chain()).toMatchObject({ left: [], of: 1 });
  });
});
