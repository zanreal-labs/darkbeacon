// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReactFlow, ReactFlowProvider } from '@xyflow/react';
import type { LabelDto, SystemIntelDto, SystemLabelDto, UniverseSystemDto } from '@darkbeacon/shared';
import { installFlowMocks, renderWithProviders } from '../test/setup';
import { MAP_ID, systemFixture } from '../test/fixtures';
import { Toaster, TooltipProvider } from '../ui';
import { mapPopups } from './mapPopups';
import { statusTint } from './nodeFacts';
import { SystemNode, type SystemNodeData, type SystemNodeType } from './SystemNode';

installFlowMocks();

const info: UniverseSystemDto = {
  id: 31000001,
  name: 'J100001',
  regionName: 'A-R00001',
  constellationName: 'A-C00001',
  security: -0.99,
  whClass: 3,
  statics: [],
  effect: null,
};

const tag = (id: string, name: string): LabelDto => ({ id, name, color: '#336699', description: '' });
const systemLabel = (id: string, name: string): SystemLabelDto => ({ id, name, description: '' });

function renderNode(data: Partial<SystemNodeData>, connectable = true) {
  const node: SystemNodeType = {
    id: '31000001',
    type: 'system',
    position: { x: 0, y: 0 },
    data: {
      mapId: MAP_ID,
      system: systemFixture(31000001),
      info,
      systemLabels: [],
      tags: [],
      characters: 0,
      ...data,
    },
  };
  return renderWithProviders(
    <>
      <TooltipProvider>
        <ReactFlowProvider>
          <div style={{ width: 800, height: 600 }}>
            <ReactFlow
              nodes={[node]}
              edges={[]}
              nodeTypes={{ system: SystemNode }}
              nodesConnectable={connectable}
            />
          </div>
        </ReactFlowProvider>
      </TooltipProvider>
      <Toaster />
    </>,
  );
}

const box = (container: HTMLElement) => container.querySelector<HTMLElement>('[data-status]')!;

/** The node's own tooltip: a mouse on the node shows it at once (there is no native title). */
const nodeHint = (container: HTMLElement) => {
  expect(box(container).getAttribute('title')).toBeNull();
  fireEvent.pointerMove(box(container), { pointerType: 'mouse' });
  return screen.getByRole('tooltip').textContent ?? '';
};

/** The hint of a part of the node: a mouse on it, the app's tooltip after its delay, then away. */
const hintOf = async (el: Element) => {
  expect(el.getAttribute('title')).toBeNull();
  fireEvent.pointerEnter(el, { pointerType: 'mouse' });
  fireEvent.pointerMove(el, { pointerType: 'mouse' });
  const text = (await screen.findByRole('tooltip', {}, { timeout: 2000 })).textContent ?? '';
  // Gone as the pointer leaves it: hints on the node never stand two at once.
  fireEvent.pointerLeave(el, { pointerType: 'mouse' });
  await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());
  return text;
};

describe('SystemNode', () => {
  it('tints the background with the status, with the rest in the tooltip', () => {
    const { container } = renderNode({
      system: systemFixture(31000001, {
        status: 'hostile',
        tag: 'A1',
        description: 'Rattlesnakes',
        locked: true,
      }),
    });
    expect(box(container).dataset.status).toBe('hostile');
    const tint = box(container).style.getPropertyValue('--node-tint-image');
    expect(tint).toContain('linear-gradient(');
    expect(tint).toContain(
      'color-mix(in oklab, var(--dbk-status-hostile) var(--dbk-node-tint-standing), transparent)',
    );
    expect(screen.getByText('C3')).toBeTruthy();
    expect(screen.getByText('J100001')).toBeTruthy();
    // Notes and lock are not on the node, only in its tooltip; the old free-text tag is nowhere.
    expect(screen.queryByText('A1')).toBeNull();
    const title = nodeHint(container);
    expect(title).toContain('Status: Hostile');
    // A wormhole's region and constellation are codes: not shown.
    expect(title).not.toContain('A-R00001');
    expect(title).not.toContain('A1');
    expect(title).toContain('Locked');
    expect(title).toContain('Notes: Rattlesnakes');
  });

  it('keeps the plain background for systems without a status, and a faint grey once scouted empty', () => {
    const { container, unmount } = renderNode({});
    expect(box(container).style.getPropertyValue('--node-tint-image')).toBe('none');
    unmount();
    const empty = renderNode({ system: systemFixture(31000001, { status: 'empty' }) });
    expect(box(empty.container).style.getPropertyValue('--node-tint-image')).toContain(
      'var(--dbk-status-empty)',
    );
  });

  it('shows a custom name with the real one in the tooltip, and fills known space with its security', () => {
    const { container } = renderNode({
      system: systemFixture(30002537, { customName: 'Staging' }),
      info: { ...info, id: 30002537, name: 'Amamake', whClass: 8, security: 0.38 },
    });
    expect(screen.getByText('Staging')).toBeTruthy();
    expect(nodeHint(container).split('\n')[0]).toBe('Staging (Amamake)');
    const pill = screen.getByText('0.4');
    expect(pill.dataset.kind).toBe('security');
    expect(pill.style.background).not.toBe('');
  });

  it('shows only where statics lead and puts Labels, custom label, bookmark and Tags above the node', async () => {
    const { container } = renderNode({
      system: systemFixture(31000001, { customLabel: 'bait' }),
      info: { ...info, statics: ['D845', 'U210'] },
      bookmark: 'ABC-123',
      systemLabels: [systemLabel('wh1', 'WH1')],
      tags: [tag('a', 'Staging'), tag('b', 'Sites')],
    });
    const statics = screen.getByRole('list', { name: 'Statics' });
    // Only where each static leads on the card; its code is in the tooltip.
    const items = [...statics.querySelectorAll('li')];
    expect(items.map((li) => li.textContent)).toEqual(['HS', 'LS']);
    expect(await hintOf(items[0]!)).toContain('D845');
    const labels = screen.getByRole('list', { name: 'Labels' });
    expect([...labels.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['WH1', 'bait']);
    const tags = screen.getByRole('list', { name: 'Tags' });
    expect([...tags.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['Staging', 'Sites']);
    // Left to right: Labels, the custom label, the bookmark code, Tags; none inside the node's rows.
    const above = labels.parentElement!;
    expect(tags.parentElement).toBe(above);
    const chips = [...above.querySelectorAll('li, button')].map((el) => el.textContent);
    expect(chips).toEqual(['WH1', 'bait', 'ABC-123', 'Staging', 'Sites']);
    // Labels are neutral text markers; only Tags carry a colour.
    expect(labels.querySelector('[style]')).toBeNull();
    expect(tags.querySelector('li')!.getAttribute('style')).toContain('--label-color');
    expect(container.querySelector('[data-status] > [class*="line"]')?.textContent).toBe('HSLS');
  });

  it('marks the Home tag to be drawn filled, the other Tags quiet', () => {
    renderNode({ tags: [tag('home', 'Home'), tag('exit', 'Exit'), tag('x1', ' home ')] });
    const tags = [...screen.getByRole('list', { name: 'Tags' }).querySelectorAll<HTMLElement>('li')];
    expect(tags.map((li) => li.dataset.home ?? null)).toEqual(['true', null, 'true']);
  });

  it('shows a custom label alone, without Labels', () => {
    renderNode({ system: systemFixture(31000001, { customLabel: 'scout' }) });
    const labels = screen.getByRole('list', { name: 'Labels' });
    expect(labels.textContent).toBe('scout');
    expect(screen.queryByRole('list', { name: 'Tags' })).toBeNull();
  });

  it('shows the nearest hub under an exit, with a square only for one kind of space', async () => {
    const { container, unmount } = renderNode({
      hub: { name: 'Jita', jumps: 4, space: 'high', rules: 'viewer' },
    });
    expect(screen.getByText('Jita 4j')).toBeTruthy();
    // The square is the client's own 0.8, no theme's.
    expect((container.querySelector('[data-space="high"]') as HTMLElement).style.background).toBe(
      'rgb(77, 203, 245)',
    );
    expect(await hintOf(screen.getByText('Jita 4j'))).toMatch(
      /^Nearest hub: Jita, 4 jumps from .+, all in high-sec; the shortest way over stargates and the map's Ansiblex bridges$/,
    );
    unmount();
    const mixed = renderNode({ hub: { name: 'Amarr', jumps: 9, space: 'mixed', rules: 'viewer' } });
    expect(screen.getByText('Amarr 9j')).toBeTruthy();
    expect(mixed.container.querySelector('[data-space]')).toBeNull();
    mixed.unmount();
    renderNode({ hub: null });
    expect(screen.queryByText(/\dj$/)).toBeNull();
  });

  it('counts pilots on the right, in the accent colour where I am, with no portraits', () => {
    const { container, unmount } = renderNode({ characters: 3, mine: true });
    const pilots = screen.getByLabelText('3 tracked pilots here, you among them');
    expect(pilots.textContent).toBe('3');
    expect(pilots.dataset.mine).toBe('true');
    expect(container.querySelector('img')).toBeNull();
    unmount();
    renderNode({ characters: 1 });
    expect(screen.getByLabelText('1 tracked pilot here').dataset.mine).toBeUndefined();
  });

  it('copies the bookmark label on click', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    renderNode({ bookmark: 'ABC-123' });
    await userEvent.click(screen.getByRole('button', { name: 'ABC-123' }));
    expect(writeText).toHaveBeenCalledWith('ABC-123');
    await waitFor(() => expect(screen.getByText('Copied ABC-123')).toBeTruthy());
  });

  it('marks hidden systems and falls back to the id while static data loads', () => {
    const { container } = renderNode({
      system: systemFixture(31000001, { visible: false }),
      info: undefined,
    });
    expect(screen.getByText('31000001')).toBeTruthy();
    expect(screen.getByText('?')).toBeTruthy();
    expect(container.querySelector('[data-hidden]')).toBeTruthy();
  });

  it('offers connection handles only when the user may connect', () => {
    const { container, unmount } = renderNode({}, true);
    expect(container.querySelectorAll('.react-flow__handle.connectable')).toHaveLength(4);
    unmount();
    const viewer = renderNode({}, false);
    expect(viewer.container.querySelectorAll('.react-flow__handle.connectable')).toHaveLength(0);
  });

  const intel = (patch: Partial<SystemIntelDto>): SystemIntelDto => ({
    solarSystemId: 31000001,
    sovereignty: null,
    regionHolder: null,
    kills1h: 0,
    npcKills1h: null,
    jumps1h: null,
    lastKillAt: null,
    ...patch,
  });
  const nullSec: UniverseSystemDto = {
    id: 30004759,
    name: '1DQ1-A',
    regionName: 'Delve',
    constellationName: '1-2J4P',
    security: -0.39,
    whClass: 9,
    statics: [],
    effect: null,
  };

  it('shows one popup at a time: on the kills badge only the kills, nothing of the node or the region', async () => {
    renderNode({
      info: nullSec,
      system: systemFixture(30004759),
      characters: 2,
      pilots: [{ id: 1, name: 'Me Myself', ship: 'Loki', mine: true }],
      intel: intel({
        kills1h: 1,
        podKills1h: 0,
        sovereignty: {
          kind: 'alliance',
          holder: { id: 1354830081, name: 'Goonswarm Federation', ticker: 'CONDI' },
          corporation: null,
        },
      }),
    });
    const node = screen.getByText('1DQ1-A').closest<HTMLElement>('[data-status]')!;
    const badge = screen.getByRole('button', { name: /^1 kill in the last hour/ });
    // Over the node and the region on the way: the node's tooltip, alone.
    fireEvent.pointerEnter(node, { pointerType: 'mouse' });
    fireEvent.pointerMove(node, { pointerType: 'mouse' });
    expect(screen.getAllByRole('tooltip')).toHaveLength(1);
    fireEvent.pointerEnter(screen.getByText('Delve'), { pointerType: 'mouse' });
    fireEvent.pointerMove(screen.getByText('Delve'), { pointerType: 'mouse' });
    fireEvent.pointerLeave(screen.getByText('Delve'), { pointerType: 'mouse' });
    // Onto the kills badge: the node's tooltip goes at once, then the kills and nothing else.
    fireEvent.pointerEnter(badge, { pointerType: 'mouse' });
    fireEvent.pointerMove(badge, { pointerType: 'mouse' });
    expect(screen.queryAllByRole('tooltip')).toHaveLength(0);
    await waitFor(() => expect(screen.getAllByRole('tooltip')).toHaveLength(1));
    expect(screen.getByRole('tooltip').textContent).toContain('1 kill in the last hour');
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(screen.getAllByRole('tooltip')).toHaveLength(1);
    expect(mapPopups.current()?.key.startsWith('peek:')).toBe(false);
    // Back on the node: the kills close, the node's tooltip shows.
    fireEvent.pointerLeave(badge, { pointerType: 'mouse' });
    fireEvent.pointerMove(node, { pointerType: 'mouse' });
    expect(screen.getAllByRole('tooltip')).toHaveLength(1);
    expect(screen.getByRole('tooltip').textContent).toContain('1DQ1-A');
    fireEvent.pointerLeave(node, { pointerType: 'mouse' });
    mapPopups.clear();
  });

  it('tags the kills of the last hour under the node, split into ships and pods, nothing without kills', () => {
    const { container, unmount } = renderNode({
      characters: 2,
      intel: intel({ kills1h: 3, podKills1h: 1 }),
      hub: { name: 'Dodixie', jumps: 7, space: 'mixed', rules: 'viewer' },
    });
    const tag = screen.getByRole('button', { name: '3 kills in the last hour: 2 ships, 1 pod' });
    expect(tag.textContent).toBe('3');
    expect(tag.dataset.heat).toBe('active');
    // In the row under the node, before the hub chip; not on the node's own rows.
    expect(tag.nextElementSibling).toBe(screen.getByText('Dodixie 7j'));
    expect(tag.parentElement!.parentElement).toBe(box(container));
    const line = box(container).querySelector(':scope > [class*="line"]')!;
    expect(line.querySelector('svg.lucide-skull')).toBeNull();
    unmount();
    // A count whose source has no split says the total alone.
    const busy = renderNode({ intel: intel({ kills1h: 7, podKills1h: null }) });
    expect(screen.getByRole('button', { name: '7 kills in the last hour' }).dataset.heat).toBe('hot');
    // The node's own tooltip, at once under a mouse; no native title.
    const node = busy.container.querySelector<HTMLElement>('[data-status]')!;
    expect(node.getAttribute('title')).toBeNull();
    fireEvent.pointerMove(node, { pointerType: 'mouse' });
    expect(screen.getByRole('tooltip').textContent).toContain('Kills in the last hour: 7');
    fireEvent.pointerLeave(node, { pointerType: 'mouse' });
    expect(screen.queryByRole('tooltip')).toBeNull();
    busy.unmount();
    renderNode({ intel: intel({ kills1h: 0 }) });
    expect(screen.queryByRole('button', { name: /kills? in the last hour/ })).toBeNull();
  });

  it('tags a gate camp or an eviction under the node, first in the row', async () => {
    renderNode({
      intel: intel({
        kills1h: 6,
        threats: [
          {
            kind: 'eviction',
            solarSystemId: 31000001,
            since: Date.now() - 7_200_000,
            lastAt: Date.now() - 600_000,
            kills: 5,
            pilots: 40,
            structures: 2,
            value: 9e9,
            gate: null,
            groups: [
              {
                kind: 'alliance',
                entity: { id: 99000002, name: 'Hole Control', ticker: 'HOLE' },
                pilots: 40,
              },
            ],
          },
        ],
      }),
    });
    const tag = screen.getByRole('button', { name: 'Eviction' });
    expect(tag.nextElementSibling).toBe(screen.getByRole('button', { name: /^6 kills in the last hour/ }));
    fireEvent.click(tag);
    const popup = await screen.findByRole('dialog', { name: 'Eviction' });
    expect(popup.textContent).toContain('2 structures');
    expect(popup.textContent).toContain('40+ pilots');
    expect(popup.textContent).toContain('10m ago');
    expect(popup.textContent).toContain('HOLE');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('says CAMPED, looks like a warning, and tells more only on a click', async () => {
    const { container } = renderNode({
      system: { ...systemFixture(31000001), status: 'unknown' },
      intel: intel({
        threats: [
          {
            kind: 'gate-camp',
            solarSystemId: 31000001,
            since: Date.now() - 1_800_000,
            lastAt: Date.now() - 300_000,
            kills: 3,
            pilots: 6,
            structures: 0,
            value: 2e8,
            gate: null,
            groups: [],
          },
        ],
      }),
    });
    const node = container.querySelector<HTMLElement>('[data-status]')!;
    expect(node.style.getPropertyValue('--node-tint-image')).toBe(statusTint('warning'));
    const tag = screen.getByRole('button', { name: 'CAMPED' });
    vi.useFakeTimers();
    fireEvent.pointerEnter(tag, { pointerType: 'mouse' });
    fireEvent.pointerMove(tag, { pointerType: 'mouse' });
    act(() => void vi.advanceTimersByTime(1000));
    vi.useRealTimers();
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(tag);
    expect((await screen.findByRole('dialog', { name: 'CAMPED' })).textContent).toContain('5m ago');
    act(() => mapPopups.clear());
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(tag);
    expect(await screen.findByRole('dialog')).toBeTruthy();
    fireEvent.click(tag);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('says CAMPED once for a camp reported in an intel channel, quoted on a click', async () => {
    renderNode({
      reports: [
        {
          id: 'r1',
          time: Date.now() - 120_000,
          channel: 'Intel',
          author: 'Scout One',
          text: 'J100001 3 reds on the hole',
          systems: [{ id: 31000001, name: 'J100001' }],
          clear: false,
        },
      ],
    });
    fireEvent.click(screen.getByRole('button', { name: 'CAMPED' }));
    const popup = await screen.findByRole('dialog');
    expect(popup.textContent).toContain('3 reds on the hole');
    expect(popup.textContent).toContain('Scout One, 2m ago');
    act(() => mapPopups.clear());
  });

  it('leaves a battle to the kills tag', () => {
    renderNode({
      intel: intel({
        kills1h: 9,
        threats: [
          {
            kind: 'battle',
            solarSystemId: 31000001,
            since: Date.now() - 600_000,
            lastAt: Date.now() - 60_000,
            kills: 9,
            pilots: 40,
            structures: 0,
            value: 2e9,
            gate: null,
            groups: [],
          },
        ],
      }),
    });
    expect(screen.getByRole('button', { name: /^9 kills in the last hour/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Battle' })).toBeNull();
  });

  it('hangs the holder below the node on the right, a faction by its short name, nothing in wormholes', async () => {
    const { container, unmount } = renderNode({
      info: nullSec,
      system: systemFixture(30004759),
      intel: intel({
        solarSystemId: 30004759,
        sovereignty: {
          kind: 'alliance',
          holder: { id: 1354830081, name: 'Goonswarm Federation', ticker: 'CONDI' },
          corporation: null,
        },
      }),
    });
    const ticker = screen.getByText('[CONDI]');
    expect(await hintOf(ticker)).toBe('Sovereignty: Goonswarm Federation [CONDI]');
    // Known space without a custom name names its region on the bottom row.
    expect(screen.getByText('Delve')).toBeTruthy();
    // Below the box, not on it: a chip of the node itself, outside both rows.
    expect(ticker.parentElement).toBe(box(container));
    expect(box(container).querySelector('[class*="line"]')!.textContent).not.toContain('CONDI');
    unmount();
    const faction = renderNode({
      info: { ...nullSec, regionName: 'Stain' },
      system: systemFixture(30004759),
      intel: intel({
        sovereignty: {
          kind: 'faction',
          holder: { id: 500019, name: "Sansha's Nation", ticker: 'Sansha' },
          corporation: null,
        },
      }),
    });
    expect(await hintOf(screen.getByText('Sansha'))).toBe("Faction space: Sansha's Nation");
    faction.unmount();
    // Under an exit, the hub chip sits on the left of the same row and the holder on the right.
    const exit = renderNode({
      info: nullSec,
      system: systemFixture(30004759),
      hub: { name: 'Dodixie', jumps: 7, space: 'mixed', rules: 'viewer' },
      intel: intel({
        sovereignty: {
          kind: 'alliance',
          holder: { id: 1354830081, name: 'Goonswarm Federation', ticker: 'CONDI' },
          corporation: null,
        },
      }),
    });
    const hubChip = screen.getByText('Dodixie 7j');
    // The nearest hub (and any pinned system) in one row below the left edge.
    expect(hubChip.parentElement!.parentElement).toBe(box(exit.container));
    expect(hubChip.parentElement!.nextElementSibling).toBe(screen.getByText('[CONDI]'));
    exit.unmount();
    renderNode({ intel: intel({}) });
    expect(screen.queryByText(/^\[/)).toBeNull();
  });

  it('sizes to its own content and keeps the pilot count in a fixed slot on the second row', () => {
    const { container, unmount } = renderNode({ intel: intel({ kills1h: 12 }), characters: 1 });
    const node = box(container);
    // No invisible sizers: nothing in the node is hidden from assistive technology.
    expect(node.querySelector('[aria-hidden="true"]:not(svg)')).toBeNull();
    const head = node.querySelector(':scope > [class*="row"]')!;
    const line = node.querySelector(':scope > [class*="line"]')!;
    expect(head.textContent).not.toContain('12');
    // Pilots sit on the second row in a slot of their own; kills are a tag under the node.
    const slots = [...line.querySelectorAll<HTMLElement>('[data-slot]')];
    expect(slots.map((s) => s.dataset.slot)).toEqual(['pilots']);
    expect(slots[0]!.textContent).toBe('1');
    expect(line.textContent).not.toContain('12');
    unmount();
    // No count, no slot: a quiet empty system takes no room for them.
    const quiet = renderNode({ intel: intel({ kills1h: 0 }), characters: 0 });
    expect(box(quiet.container).querySelector('[data-slot]')).toBeNull();
  });

  it('draws the effect as a small square in its colour and rings softly when a kill comes in', () => {
    const { container } = renderNode({ info: { ...info, effect: 'pulsar' }, pulse: true });
    const dot = container.querySelector<HTMLElement>('[data-effect="pulsar"]')!;
    expect(dot.style.background).toBe('var(--dbk-effect-pulsar)');
    expect(container.querySelector('[data-pulse]')).toBeTruthy();
  });

  describe("the holder's standing, in the game colours", () => {
    const held = intel({
      sovereignty: {
        kind: 'alliance',
        holder: { id: 1354830081, name: 'Goonswarm Federation', ticker: 'CONDI' },
        corporation: null,
      },
    });
    const tintOf = (container: HTMLElement) => box(container).style.getPropertyValue('--node-tint-image');
    const chip = () => screen.getByText('[CONDI]');

    it('tints an unmarked system in my own alliance dark blue (+10), never the green of friendly', () => {
      const { container } = renderNode({ info: nullSec, intel: held, standing: 10 });
      expect(box(container).dataset.status).toBe('unknown');
      expect(box(container).dataset.standingTint).toBe('excellent');
      expect(tintOf(container)).toContain(
        'color-mix(in oklab, var(--dbk-standing-excellent) var(--dbk-node-tint-standing), transparent)',
      );
      expect(tintOf(container)).not.toContain('status-friendly');
      expect(nodeHint(container)).toContain('Tinted by your standing towards the holder: +10 Excellent');
      // The chip below is filled with the game colour itself.
      expect(chip().dataset.standing).toBe('excellent');
      expect(chip().style.getPropertyValue('--sov-color')).toBe('var(--dbk-standing-excellent)');
    });

    it('tints +5 light blue, -5 orange and -10 red, each with its chip', () => {
      for (const [standing, tone] of [
        [5, 'good'],
        [-5, 'bad'],
        [-10, 'terrible'],
      ] as const) {
        const { container, unmount } = renderNode({ info: nullSec, intel: held, standing });
        expect(box(container).dataset.standingTint).toBe(tone);
        expect(tintOf(container)).toContain(`var(--dbk-standing-${tone})`);
        expect(chip().dataset.standing).toBe(tone);
        expect(chip().style.getPropertyValue('--sov-color')).toBe(`var(--dbk-standing-${tone})`);
        unmount();
      }
    });

    it('leaves a neutral holder plain: no tint, a plain chip', () => {
      for (const standing of [0, null]) {
        const { container, unmount } = renderNode({ info: nullSec, intel: held, standing });
        expect(tintOf(container)).toBe('none');
        expect(box(container).dataset.standingTint).toBeUndefined();
        expect(chip().style.getPropertyValue('--sov-color')).toBe('');
        unmount();
      }
    });

    it('lets a status someone set win, friendly and hostile alike, while the chip stays blue', () => {
      for (const status of ['friendly', 'hostile'] as const) {
        const { container, unmount } = renderNode({
          info: nullSec,
          system: systemFixture(31000001, { status }),
          intel: held,
          standing: 10,
        });
        expect(box(container).dataset.status).toBe(status);
        expect(box(container).dataset.standingTint).toBeUndefined();
        expect(tintOf(container)).toContain(`var(--dbk-status-${status})`);
        expect(tintOf(container)).not.toContain('var(--dbk-standing-');
        expect(chip().dataset.standing).toBe('excellent');
        unmount();
      }
    });
  });

  it('marks notes and route hubs in the corner and lists the pilots behind the count on hover', async () => {
    const user = userEvent.setup();
    const { container } = renderNode({
      system: systemFixture(31000001, { description: 'Hostile POS on planet 3' }),
      routeHub: 'map',
      characters: 2,
      mine: true,
      pilots: [
        { id: 1, name: 'Me Myself', ship: 'Loki', mine: true },
        { id: 2, name: 'Other Pilot', ship: null, mine: false },
      ],
    });
    expect(await hintOf(container.querySelector('[data-notes]')!)).toBe('Notes: Hostile POS on planet 3');
    expect(await hintOf(container.querySelector('[data-hub="map"]')!)).toBe("One of the map's route hubs");
    await user.hover(screen.getByLabelText('2 tracked pilots here, you among them'));
    const list = await screen.findByRole('list', { name: 'Pilots here' });
    expect(list.textContent).toContain('Me MyselfLoki');
    expect(list.textContent).toContain('ship unknown');
  });

  it('marks a system the viewer has on other maps, naming them', async () => {
    const { container, unmount } = renderNode({
      system: systemFixture(31000001),
      elsewhere: [
        { mapId: 'a', slug: 'thera', name: 'Thera', home: null },
        { mapId: 'b', slug: 'scouts', name: 'Scouts', home: 31000002 },
      ],
    });
    const mark = container.querySelector('[data-elsewhere]')!;
    expect(await hintOf(mark)).toBe('Also on Thera, Scouts');
    expect(screen.getByLabelText('Also on Thera, Scouts')).toBeTruthy();
    unmount();
    // On no other map: no mark.
    expect(
      renderNode({ system: systemFixture(31000001), elsewhere: [] }).container.querySelector(
        '[data-elsewhere]',
      ),
    ).toBeNull();
  });

  it('draws the padlock for a lock of its own and for one a merged map holds, naming that map', async () => {
    const own = renderNode({ system: systemFixture(31000001, { locked: true }) });
    const mine = own.container.querySelector('[data-locked]')!;
    expect(mine.getAttribute('data-locked')).toBe('here');
    expect(await hintOf(mine)).toBe('Locked: cannot be moved or removed');
    own.unmount();

    const { container } = renderNode({
      system: systemFixture(31000001, {
        locked: true,
        lockedBy: 'source',
        lockedOn: [{ sourceId: 'a', name: 'Corp A' }],
      }),
    });
    const theirs = container.querySelector('[data-locked]')!;
    expect(theirs.getAttribute('data-locked')).toBe('source');
    expect(await hintOf(theirs)).toBe('Locked on Corp A: cannot be moved or removed');
    expect(screen.getByLabelText('Locked on Corp A')).toBeTruthy();
  });

  it('draws no padlock while nothing locks it', () => {
    const { container } = renderNode({ system: systemFixture(31000001) });
    expect(container.querySelector('[data-locked]')).toBeNull();
  });

  it('marks a shattered system after its name and in its tooltip', async () => {
    const { container } = renderNode({ info: { ...info, effect: 'redGiant', shattered: true } });
    expect(await hintOf(container.querySelector('[data-shattered]')!)).toBe('Shattered system');
    expect(nodeHint(container)).toContain('Shattered system');
  });
});
