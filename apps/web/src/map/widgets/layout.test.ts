import { describe, expect, it } from 'vitest';
import { EMPTY_LAYOUT, fitToContent, GUTTER, resolveBoxes, sideCover } from './layout';

const area = { width: 1600, height: 900 };

describe('what the widget windows cover of the map', () => {
  it('is the docked column on the right, as far in and down as it reaches', () => {
    const column = [
      { x: 1240, y: 10, w: 350, h: 300 },
      { x: 1240, y: 320, w: 350, h: 200 },
    ];
    expect(sideCover(column, area)).toEqual({ left: 0, right: 360 + GUTTER, rightBottom: 520 + GUTTER });
  });

  it('counts windows dragged to the left from the left edge', () => {
    const left = [
      { x: 20, y: 40, w: 320, h: 400 },
      { x: 300, y: 300, w: 400, h: 200 },
    ];
    expect(sideCover(left, area)).toEqual({ left: 700 + GUTTER, right: 0, rightBottom: 0 });
  });

  it('keeps room in the middle: covers that leave too little keep the larger side only', () => {
    const both = [
      { x: 0, y: 0, w: 700, h: 300 },
      { x: 820, y: 0, w: 780, h: 300 },
    ];
    expect(sideCover(both, area)).toEqual({ left: 0, right: 780 + GUTTER, rightBottom: 300 + GUTTER });
    expect(sideCover([], area)).toEqual({ left: 0, right: 0, rightBottom: 0 });
  });
});

describe('Fit heights to content', () => {
  const ids = ['info', 'signatures', 'routes', 'kills'];
  const natural = { info: 120, signatures: 200, routes: 150, kills: 140 };
  const room = { area, ids, natural };
  const foot = (layout: typeof EMPTY_LAYOUT) => {
    const r = resolveBoxes(layout, area, ids, natural);
    return Math.max(...ids.map((id) => r.boxes[id]!.y + r.boxes[id]!.h));
  };

  it('gives Signatures the free height at the column’s foot; the others fit their content', () => {
    // Resized by hand before: Routes kept 400 px.
    const fitted = fitToContent({ ...EMPTY_LAYOUT, caps: { routes: 400 } }, undefined, room);
    const boxes = resolveBoxes(fitted, area, ids, natural).boxes;
    expect([boxes.info!.h, boxes.routes!.h, boxes.kills!.h]).toEqual([120, 150, 140]);
    expect(boxes.signatures!.h).toBeGreaterThan(200);
    expect(foot(fitted)).toBe(area.height - GUTTER);
    expect(fitted.caps).toEqual({ signatures: boxes.signatures!.h });
  });

  it('puts Routes first: whole even past its share, Signatures the rest and scrolling', () => {
    // Routes' and Signatures' content together are taller than the column.
    const tall = { info: 120, signatures: 600, routes: 300 };
    const three = ['info', 'signatures', 'routes'];
    const fitted = fitToContent(EMPTY_LAYOUT, undefined, { area, ids: three, natural: tall });
    const { boxes } = resolveBoxes(fitted, area, three, tall);
    expect(boxes.routes!.h).toBe(300);
    expect(boxes.info!.h).toBe(120);
    expect(boxes.signatures!.h).toBeLessThan(600);
    expect(Math.max(...three.map((id) => boxes[id]!.y + boxes[id]!.h))).toBe(area.height - GUTTER);
  });

  it('shrinks Signatures first when the column runs past the bottom', () => {
    const tall = { info: 300, signatures: 405, routes: 180, kills: 190 };
    const { boxes } = resolveBoxes(EMPTY_LAYOUT, area, ids, tall);
    expect([boxes.info!.h, boxes.routes!.h, boxes.kills!.h]).toEqual([300, 180, 190]);
    expect(boxes.signatures!.h).toBeLessThan(405);
    expect(boxes.kills!.y + boxes.kills!.h).toBe(area.height - GUTTER);
  });

  it('fits one window or a layout without room to its content only, and leaves a floating Signatures', () => {
    expect(fitToContent({ ...EMPTY_LAYOUT, caps: { routes: 400 } }, 'routes', room).caps).toBeUndefined();
    expect(fitToContent(EMPTY_LAYOUT).caps).toBeUndefined();
    const floating = { ...EMPTY_LAYOUT, boxes: { signatures: { x: 20, y: 20, w: 400, h: 300 } } };
    expect(fitToContent(floating, undefined, room).caps).toBeUndefined();
  });
});
