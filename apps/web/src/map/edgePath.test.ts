import { describe, expect, it } from 'vitest';
import { curveBetween, pointAlong } from './edgePath';

describe('pointAlong', () => {
  const straight = curveBetween({ x: 0, y: 0 }, 'right', { x: 200, y: 0 }, 'left');

  it('counts the distance from either end of the curve', () => {
    expect(pointAlong(straight, 44)).toEqual({ x: 44, y: 0 });
    expect(pointAlong(straight, 44, true)).toEqual({ x: 156, y: 0 });
  });

  it('keeps to the ends of a curve shorter than the distance', () => {
    expect(pointAlong(straight, 900).x).toBe(200);
    expect(pointAlong(straight, -5).x).toBe(0);
  });

  it('puts the rings of lines that part on different points', () => {
    const up = curveBetween({ x: 0, y: 0 }, 'right', { x: 300, y: -150 }, 'left');
    const down = curveBetween({ x: 0, y: 0 }, 'right', { x: 300, y: 150 }, 'left');
    const a = pointAlong(up, 64);
    const b = pointAlong(down, 64);
    expect(a.y).toBeLessThan(0);
    expect(b.y).toBeGreaterThan(0);
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(2 * 10);
  });
});
