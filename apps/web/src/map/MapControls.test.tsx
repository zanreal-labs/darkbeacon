// @vitest-environment jsdom
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReactFlow, ReactFlowProvider } from '@xyflow/react';
import { mapPermissions } from '../lib/roles';
import { MAP_ID } from '../test/fixtures';
import { installFlowMocks, renderWithProviders } from '../test/setup';
import { TooltipProvider } from '../ui';
import { edgeInnerStyle, edgeOuterStyle, edgeVisual } from './edgeStyle';
import { LEGEND_EDGE_STATES, LEGEND_NOW } from './MapLegend';
import { MapControls } from './MapControls';

installFlowMocks();

function Harness({ onFit, onCenterMe }: { onFit(): void; onCenterMe(): void }) {
  const [legend, setLegend] = useState(false);
  return (
    <TooltipProvider>
      <ReactFlowProvider>
        <div style={{ width: 800, height: 600 }}>
          <ReactFlow nodes={[]} edges={[]}>
            <MapControls
              mapId={MAP_ID}
              can={mapPermissions('member')}
              onFit={onFit}
              onCenterMe={onCenterMe}
              located
              legend={legend}
              onLegend={setLegend}
            />
          </ReactFlow>
        </div>
      </ReactFlowProvider>
    </TooltipProvider>
  );
}

describe('MapControls', () => {
  it('fits the chain and centres on me', async () => {
    const onFit = vi.fn();
    const onCenterMe = vi.fn();
    renderWithProviders(<Harness onFit={onFit} onCenterMe={onCenterMe} />);
    await userEvent.click(screen.getByRole('button', { name: 'Fit chain (F)' }));
    await userEvent.click(screen.getByRole('button', { name: 'Center on me (C)' }));
    expect(onFit).toHaveBeenCalledOnce();
    expect(onCenterMe).toHaveBeenCalledOnce();
  });

  it("folds into one button (shown on phones) that a tap outside or one of the bar's actions closes", async () => {
    const onFit = vi.fn();
    renderWithProviders(<Harness onFit={onFit} onCenterMe={() => {}} />);
    const toggle = screen.getByRole('button', { name: 'Map tools' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    await userEvent.click(toggle);
    expect(screen.getByRole('button', { name: 'Close the map tools' }).getAttribute('aria-expanded')).toBe(
      'true',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Fit chain (F)' }));
    expect(onFit).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: 'Map tools' }).getAttribute('aria-expanded')).toBe('false');

    await userEvent.click(screen.getByRole('button', { name: 'Map tools' }));
    fireEvent.pointerDown(document.body);
    expect(screen.getByRole('button', { name: 'Map tools' }).getAttribute('aria-expanded')).toBe('false');
  });

  it('toggles the legend, which draws every state exactly like the edge, and Escape closes it', async () => {
    renderWithProviders(<Harness onFit={() => {}} onCenterMe={() => {}} />);
    expect(screen.queryByRole('region', { name: 'Map legend' })).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Show the legend (L)' }));
    const legend = screen.getByRole('region', { name: 'Map legend' });
    expect(legend.textContent).toContain('less than 4 hours remaining');
    expect(legend.textContent).toContain('less than 1 hour remaining, or expired');
    expect(legend.textContent).toContain('bubbled at that end');
    expect(legend.textContent).toContain('Target');

    const samples = [...legend.querySelectorAll<HTMLElement>('[data-legend-edge]')];
    expect(samples).toHaveLength(LEGEND_EDGE_STATES.length);
    LEGEND_EDGE_STATES.forEach((state, i) => {
      const v = edgeVisual(state.connection, LEGEND_NOW);
      const outer = edgeOuterStyle(v);
      const line = samples[i]!.querySelector<SVGPathElement>('[data-line]')!;
      expect(line.style.stroke).toBe(outer.stroke);
      expect(line.style.strokeWidth).toBe(outer.strokeWidth);
      expect(line.style.strokeDasharray).toBe(outer.strokeDasharray ?? '');
      expect(samples[i]!.querySelector<SVGPathElement>('[data-layer="mass"]')?.style.stroke).toBe(
        edgeInnerStyle(v)?.stroke,
      );
      // The halo, the bubbles and the size letter: each sample shows what tells its row apart.
      expect(!!samples[i]!.querySelector('[data-underlay="dangerous"]')).toBe(v.halo);
      expect(
        [...samples[i]!.querySelectorAll<SVGCircleElement>('[data-bubble]')].map((b) => b.dataset.bubble),
      ).toEqual(v.bubbles);
      expect(samples[i]!.textContent).toBe(v.size ?? '');
    });
    // The bubble is a circle in the drawing, around the end at the card, not an empty box.
    const bubbled = samples[LEGEND_EDGE_STATES.findIndex((s) => s.key === 'bubbled')]!;
    expect(bubbled.querySelector('svg circle[data-bubble]')).toBeTruthy();
    // The game's four sizes, L included.
    expect(legend.textContent).toContain('L, up to battleships');
    expect(legend.textContent).not.toContain('C: capitals');
    expect(legend.querySelectorAll('[data-legend-status]')).toHaveLength(8);
    // The holder's standing: five game levels, blue sov first; neutral draws no tint.
    const standings = [...legend.querySelectorAll<HTMLElement>('[data-legend-standing]')];
    expect(standings.map((s) => s.dataset.legendStanding)).toEqual([
      'excellent',
      'good',
      'neutral',
      'bad',
      'terrible',
    ]);
    expect(standings[0]!.style.getPropertyValue('--status-tint')).toContain('var(--dbk-standing-excellent)');
    expect(standings[2]!.style.getPropertyValue('--status-tint')).toBe('none');
    expect(legend.textContent).toContain('Blue sov +10');

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('region', { name: 'Map legend' })).toBeNull();
  });
});
