// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import {
  ConnectionMode,
  Handle,
  Position,
  ReactFlow,
  ReactFlowProvider,
  type Node as FlowNode,
} from '@xyflow/react';
import type { ConnectionDto } from '@darkbeacon/shared';
import { connectionFixture, MAP_ID } from '../test/fixtures';
import { installFlowMocks, renderWithProviders } from '../test/setup';
import { ConnectionEdge, trafficLine, type ConnectionEdgeType } from './ConnectionEdge';

installFlowMocks();

/** Stands in for the system node: a box with a handle, as the canvas uses loose connections. */
function Box() {
  return (
    <div style={{ width: 160, height: 60 }}>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

const nodes: FlowNode[] = [
  { id: '1', type: 'box', position: { x: 0, y: 0 }, data: {} },
  { id: '2', type: 'box', position: { x: 400, y: 0 }, data: {} },
  { id: '3', type: 'box', position: { x: 30, y: 200 }, data: {} },
];

/** The curve between the cards 1 and 2: from (160, 30) to (400, 30), leaving each side square on. */
const CURVE = 'M160,30 C280,30 280,30 400,30';

async function renderEdge(connection: ConnectionDto, selected = false) {
  const edge: ConnectionEdgeType = {
    id: connection.id,
    type: 'connection',
    source: String(connection.source),
    target: String(connection.target),
    selected,
    data: { mapId: MAP_ID, connection, sourceName: 'J100001', targetName: 'Amamake' },
  };
  const result = renderWithProviders(
    <ReactFlowProvider>
      <div style={{ width: 800, height: 600 }}>
        <ReactFlow
          nodes={nodes}
          edges={[edge]}
          nodeTypes={{ box: Box }}
          edgeTypes={{ connection: ConnectionEdge }}
          connectionMode={ConnectionMode.Loose}
        />
      </div>
    </ReactFlowProvider>,
  );
  await waitFor(() => expect(result.container.querySelector('.react-flow__edge-path')).toBeTruthy());
  return result;
}

const line = (container: HTMLElement) => container.querySelector<SVGPathElement>('.react-flow__edge-path')!;
const core = (container: HTMLElement) => container.querySelector<SVGPathElement>('[data-layer="mass"]');
const label = (container: HTMLElement) => container.querySelector<HTMLElement>('[data-edge-label]')!;

describe('ConnectionEdge', () => {
  it('draws a healthy wormhole as a thin two-layer curve between facing sides, without any text', async () => {
    const { container } = await renderEdge(connectionFixture('c1', 1, 2));
    expect(container.querySelector('[data-underlay="dangerous"]')).toBeNull();
    expect(container.querySelectorAll('[data-bubble]')).toHaveLength(0);
    expect(line(container).style.stroke).toBe('var(--dbk-edge-color)');
    expect(line(container).style.strokeWidth).toBe('var(--dbk-edge-width)');
    expect(core(container)?.style.stroke).toBe('var(--dbk-edge-mass-fresh)');
    // A bezier from the middle of the source's right side to the middle of the target's left side.
    expect(line(container).getAttribute('d')).toBe(CURVE);
    // The pointer takes a wider invisible copy of the same curve.
    expect(container.querySelector('.react-flow__edge-interaction')?.getAttribute('d')).toBe(CURVE);
    expect(label(container).textContent).toBe('');
    expect(label(container).style.transform).toContain('translate(280px, 30px)');
  });

  it('runs from the bottom of one card to the top of another stacked below it', async () => {
    const { container } = await renderEdge(connectionFixture('c4', 1, 3));
    expect(line(container).getAttribute('d')).toMatch(/^M80,60 C80,[0-9.]+ 110,[0-9.]+ 110,200$/);
  });

  it('shows time outside, mass inside, a halo and bubbles outside both systems; only the size as text', async () => {
    const { container } = await renderEdge(
      connectionFixture('c2', 1, 2, {
        timeStatus: 'eol',
        eolAt: Date.now() - 90 * 60_000,
        massStatus: 'critical',
        shipSize: 'small',
        dangerous: true,
        bubbled: 'both',
      }),
    );
    const halo = container.querySelector('[data-underlay="dangerous"]')!;
    expect(halo.getAttribute('d')).toBe(CURVE);
    // The halo is drawn first, so it sits beneath the line.
    expect(halo.compareDocumentPosition(line(container))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);

    // Centred on the line's ends at the node borders (160 and 400), under the cards.
    const bubbles = [...container.querySelectorAll<SVGCircleElement>('[data-bubble]')];
    expect(bubbles.map((b) => [b.dataset.bubble, b.getAttribute('cx'), b.getAttribute('cy')])).toEqual([
      ['source', '160', '30'],
      ['target', '400', '30'],
    ]);

    expect(line(container).style.stroke).toBe('var(--dbk-edge-time-eol)');
    // End of life widens the outer layer so its colour shows beside the core.
    expect(line(container).style.strokeWidth).toBe('calc(var(--dbk-edge-width) + 2px)');
    expect(core(container)?.style.stroke).toBe('var(--dbk-edge-mass-critical)');
    expect(label(container).textContent).toBe('S');
  });

  it('marks only the bubbled end and explains everything on hover', async () => {
    const { container } = await renderEdge(
      connectionFixture('c3', 1, 2, { bubbled: 'target', massStatus: 'reduced', massSaved: true }),
    );
    expect(
      [...container.querySelectorAll<SVGCircleElement>('[data-bubble]')].map((b) => b.dataset.bubble),
    ).toEqual(['target']);
    expect(label(container).textContent).toBe('');
    expect(screen.queryByRole('tooltip')).toBeNull();
    fireEvent.mouseEnter(container.querySelector('.react-flow__edge g')!);
    const tip = await screen.findByRole('tooltip');
    expect(tip.textContent).toContain('J100001 ↔ Amamake');
    // Short rows: the key, the value; the off-normal one coloured.
    const mass = within(tip).getByText('Reduced (< 50 %)');
    expect(mass.getAttribute('data-tone')).toBe('warning');
    expect(within(tip).getByText('Normal').getAttribute('data-tone')).toBeNull();
    expect(tip.textContent).toContain('Bubble at Amamake');
    expect(tip.textContent).toContain('Mass saved');
  });

  it('draws gates as a green line around the fresh core and bridges dotted lime, without text', async () => {
    const gate = await renderEdge(connectionFixture('g', 1, 2, { type: 'gate', shipSize: 'capital' }));
    expect(line(gate.container).style.stroke).toBe('var(--dbk-edge-gate)');
    expect(line(gate.container).style.strokeDasharray).toBe('');
    expect(core(gate.container)?.style.stroke).toBe('var(--dbk-edge-mass-fresh)');
    expect(label(gate.container).textContent).toBe('');
    gate.unmount();

    const bridge = await renderEdge(connectionFixture('b', 1, 2, { type: 'bridge', shipSize: 'capital' }));
    expect(line(bridge.container).style.stroke).toBe('var(--dbk-edge-bridge)');
    expect(line(bridge.container).style.strokeDasharray).toMatch(/^0\.01 /);
    expect(core(bridge.container)).toBeNull();
  });

  it('writes the game sizes S, M and XL on the line, XL for capital holes too, and nothing for L', async () => {
    for (const [shipSize, text] of [
      ['small', 'S'],
      ['medium', 'M'],
      ['large', ''],
      ['xlarge', 'XL'],
      ['capital', 'XL'],
    ] as const) {
      const { container, unmount } = await renderEdge(connectionFixture(`s-${shipSize}`, 1, 2, { shipSize }));
      expect(label(container).textContent).toBe(text);
      unmount();
    }
  });

  it('shows a saved hole with an icon on the line, no text, and only on a wormhole', async () => {
    const saved = await renderEdge(connectionFixture('saved', 1, 2, { massSaved: true }));
    const icon = within(label(saved.container)).getByRole('img', { name: 'Mass saved: do not roll it' });
    expect(icon.querySelector('svg')).toBeTruthy();
    expect(label(saved.container).textContent).toBe('');
    saved.unmount();
    const gate = await renderEdge(
      connectionFixture('gate', 1, 2, { type: 'gate', shipSize: 'capital', massSaved: true }),
    );
    expect(within(label(gate.container)).queryByRole('img')).toBeNull();
  });
});

describe('the hover card traffic line', () => {
  it('counts the jumps and their mass, and says nothing without any', () => {
    expect(trafficLine({ passages: 3, passed: 445_200_000 })).toBe('3 jumps counted, 445 200 t');
    expect(trafficLine({ passages: 1, passed: 98_400_000 })).toBe('1 jump counted, 98 400 t');
    expect(trafficLine({ passages: 0, passed: 0 })).toBeNull();
    expect(trafficLine(undefined)).toBeNull();
  });
});
