import { getBezierPath, Position } from '@xyflow/react';
import { sideEnds, type Point, type Rect, type Side } from './geometry';

const POSITION: Record<Side, Position> = {
  top: Position.Top,
  right: Position.Right,
  bottom: Position.Bottom,
  left: Position.Left,
};

/** A connection's drawn route: the SVG path, its two ends and the middle of the curve. */
export interface EdgeCurve {
  path: string;
  from: Point;
  to: Point;
  /** Halfway along the curve, where the size letter sits. */
  mid: Point;
}

/**
 * The smooth curve between two ends, leaving each at a right angle to its side of the card, as
 * Wanderer draws connections (React Flow's bezier with its default curvature).
 */
export function curveBetween(from: Point, fromSide: Side, to: Point, toSide: Side): EdgeCurve {
  const [path, x, y] = getBezierPath({
    sourceX: from.x,
    sourceY: from.y,
    sourcePosition: POSITION[fromSide],
    targetX: to.x,
    targetY: to.y,
    targetPosition: POSITION[toSide],
  });
  return { path, from, to, mid: { x, y } };
}

/** The curve of a connection between two system cards, from the middles of their facing sides. */
export function edgeCurve(source: Rect, target: Rect): EdgeCurve {
  const { from, to, fromSide, toSide } = sideEnds(source, target);
  return curveBetween(from, fromSide, to, toSide);
}

const CUBIC =
  /^M\s*(-?[\d.]+)[ ,]+(-?[\d.]+)\s*C\s*(-?[\d.]+)[ ,]+(-?[\d.]+)[ ,]+(-?[\d.]+)[ ,]+(-?[\d.]+)[ ,]+(-?[\d.]+)[ ,]+(-?[\d.]+)/;
const STEPS = 48;

/**
 * The point `distance` along the curve, counted from its start, or from its end when `fromEnd`.
 * Read from the cubic Bezier `getBezierPath` writes (sampled, which is exact enough for a marker);
 * a path in another shape falls back to the straight line between the ends.
 */
export function pointAlong(curve: EdgeCurve, distance: number, fromEnd = false): Point {
  const m = CUBIC.exec(curve.path);
  const [p0, p1, p2, p3]: Point[] = m
    ? [
        { x: Number(m[1]), y: Number(m[2]) },
        { x: Number(m[3]), y: Number(m[4]) },
        { x: Number(m[5]), y: Number(m[6]) },
        { x: Number(m[7]), y: Number(m[8]) },
      ]
    : [curve.from, curve.from, curve.to, curve.to];
  const at = (t: number): Point => {
    const u = 1 - t;
    const k = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
    return {
      x: k[0]! * p0!.x + k[1]! * p1!.x + k[2]! * p2!.x + k[3]! * p3!.x,
      y: k[0]! * p0!.y + k[1]! * p1!.y + k[2]! * p2!.y + k[3]! * p3!.y,
    };
  };
  const points = Array.from({ length: STEPS + 1 }, (_, i) => at(i / STEPS));
  let total = 0;
  const lengths = points.map(
    (p, i) => (total += i === 0 ? 0 : Math.hypot(p.x - points[i - 1]!.x, p.y - points[i - 1]!.y)),
  );
  const want = Math.min(Math.max(0, distance), total);
  const target = fromEnd ? total - want : want;
  const i = Math.max(
    1,
    lengths.findIndex((l) => l >= target),
  );
  const span = lengths[i]! - lengths[i - 1]! || 1;
  const f = (target - lengths[i - 1]!) / span;
  const a = points[i - 1]!;
  const b = points[i]!;
  return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
}
