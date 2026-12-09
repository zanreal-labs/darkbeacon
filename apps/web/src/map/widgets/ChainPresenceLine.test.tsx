// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';
import {
  routes,
  type ChainPresenceListDto,
  type ConnectionDto,
  type MapSystemDto,
  type UniverseSystemDto,
} from '@darkbeacon/shared';
import { chainPresenceText, useChainPresence } from '../../lib/chain-presence';
import { connectionFixture, MAP_ID, meFixture, systemFixture } from '../../test/fixtures';
import { renderWithProviders, setupMockServer } from '../../test/setup';
import { TooltipProvider } from '../../ui';
import { AddSystemSearch } from '../AddSystemSearch';
import { SystemInfoWidget } from './SystemDetails';

const HOME = 31000001;
const HOLE = 31000002;
const OLD = 31000003;
const BACK = 31000005;
const DAY = 24 * 60 * 60 * 1000;
const now = Date.now();

const info = (id: number): UniverseSystemDto => ({
  id,
  name: `J${id}`,
  regionName: 'A-R00001',
  constellationName: 'A-C00001',
  security: -0.99,
  whClass: 3,
  statics: [],
  effect: null,
});

const record: ChainPresenceListDto = {
  recordedSince: now - 30 * DAY,
  systems: [
    { solarSystemId: HOME, joinedAt: now - 30 * DAY, leftAt: null, previousLeftAt: null },
    { solarSystemId: HOLE, joinedAt: now - 2 * 60 * 60 * 1000, leftAt: null, previousLeftAt: null },
    { solarSystemId: OLD, joinedAt: now - 6 * DAY, leftAt: now - 3 * DAY, previousLeftAt: null },
    { solarSystemId: BACK, joinedAt: now - 60 * 60 * 1000, leftAt: null, previousLeftAt: now - 5 * DAY },
  ],
};

setupMockServer(
  http.get(routes.accounts.me.path, () => HttpResponse.json(meFixture())),
  http.get(routes.chainPresence.list.path, () => HttpResponse.json(record)),
  http.get(routes.intel.system.path, () => new Promise<never>(() => {})),
  http.get(routes.intel.standings.path, () => new Promise<never>(() => {})),
  http.get(routes.universe.searchSystems.path, () => HttpResponse.json([info(OLD), info(31000009)])),
);

/** System info for one system of a map whose home has a hole out to HOLE; OLD sits apart. */
function Info({ solarSystemId }: { solarSystemId: number }) {
  const systems = new Map<number, MapSystemDto>(
    [
      systemFixture(HOME, { status: 'home' }),
      systemFixture(HOLE),
      systemFixture(OLD),
      systemFixture(31000004),
      systemFixture(BACK),
    ].map((s) => [s.solarSystemId, s]),
  );
  const connections = new Map<string, ConnectionDto>([
    ['c1', connectionFixture('c1', HOME, HOLE)],
    ['c2', connectionFixture('c2', HOLE, BACK)],
  ]);
  const chain = useChainPresence(MAP_ID, systems, connections);
  return (
    <SystemInfoWidget
      mapId={MAP_ID}
      system={systems.get(solarSystemId)!}
      info={info(solarSystemId)}
      canEdit={false}
      chain={chain(solarSystemId)}
    />
  );
}

const show = (solarSystemId: number) =>
  renderWithProviders(
    <TooltipProvider>
      <Info solarSystemId={solarSystemId} />
    </TooltipProvider>,
  );

/** The moment itself: the line's tooltip, as the keyboard opens it. */
async function tooltipOf(line: HTMLElement): Promise<string> {
  const more = screen.getByRole('button', { name: 'More' });
  if (more.getAttribute('aria-expanded') === 'false') await userEvent.click(more);
  act(() => line.focus());
  return (await screen.findByRole('tooltip')).textContent ?? '';
}

describe('when a system was last in the chain from home', () => {
  it("says so in one line under System info's More, with the moment itself in the tooltip", async () => {
    show(OLD);
    await waitFor(() => expect(screen.getByTestId('chain-presence').textContent).toBe('3 d ago'));
    // Under More, opened with a real button.
    const more = screen.getByRole('button', { name: 'More' });
    expect(more.getAttribute('aria-expanded')).toBe('false');
    await userEvent.click(more);
    expect(more.getAttribute('aria-expanded')).toBe('true');
    const line = screen.getByTestId('chain-presence');
    expect(line.closest('div')!.parentElement!.textContent).toBe('Last in our chain3 d ago');
    expect(line.title).toBe('');
    expect(await tooltipOf(line)).toBe(chainPresenceText({ kind: 'past', at: now - 3 * DAY }).title);
  });

  it('leaves the stint going on now out: when it was in the chain before, or never', async () => {
    const { unmount } = show(HOLE);
    await waitFor(() => expect(screen.getByTestId('chain-presence').textContent).toBe('Never before'));
    expect(await tooltipOf(screen.getByTestId('chain-presence'))).toMatch(
      /^In the chain from home since .*; recorded since /,
    );
    unmount();
    const back = show(BACK);
    await waitFor(() => expect(screen.getByTestId('chain-presence').textContent).toBe('5 d ago'));
    expect(await tooltipOf(screen.getByTestId('chain-presence'))).toMatch(/\(in the chain from home since /);
    back.unmount();
  });

  it('says nothing on the home itself', () => {
    show(HOME);
    expect(screen.queryByTestId('chain-presence')).toBeNull();
  });

  it('says never for a system the record does not hold', async () => {
    show(31000004);
    await waitFor(() => expect(screen.getByTestId('chain-presence').textContent).toBe('Never'));
    expect(await tooltipOf(screen.getByTestId('chain-presence'))).toMatch(/^Recorded since /);
  });

  it('tells in the search which systems not on the map the chain held before', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <AddSystemSearch
        onMap={new Set()}
        onPick={() => {}}
        chainHint={(id) => (id === OLD ? 'In chain 4 d ago' : null)}
      />,
    );
    await user.type(screen.getByRole('combobox'), 'J31');
    const old = await screen.findByRole('option', { name: /J31000003/ });
    expect(old.textContent).toContain('In chain 4 d ago');
    expect(screen.getByRole('option', { name: /J31000009/ }).textContent).not.toContain('In chain');
  });
});
