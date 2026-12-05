import type { CSSProperties } from 'react';
import { edgeInnerStyle, edgeOuterStyle, edgeOuterWidth, type EdgeVisual } from './edgeStyle';
import { pointAlong, type EdgeCurve } from './edgePath';
import styles from './ConnectionEdge.module.css';

/**
 * Bubble ring radius, and how far along the line from the bubbled system its centre sits. A card's
 * connections all leave from the middle of the same side, so a ring on the card would be the same
 * ring for every one of them; out on the line it sits on the right connection, where the lines
 * have begun to part, and can take the pointer.
 */
export const BUBBLE_RADIUS = 10;
export const BUBBLE_OFFSET = 64;

/**
 * The drawn layers of one connection, bottom up: the danger halo, the hover and selection
 * underlay, the outer (time) layer, the core (mass) and the bubbles. The map's edges and the
 * legend's samples both draw with it, so the legend always shows what the map shows.
 */
export function EdgeShape({
  curve,
  visual,
  lineClassName,
  bubbleTitle,
}: {
  curve: EdgeCurve;
  visual: EdgeVisual;
  /** Extra class of the outer layer (React Flow's edge path class on the map). */
  lineClassName?: string;
  bubbleTitle?(end: 'source' | 'target'): string;
}) {
  const { path } = curve;
  const inner = edgeInnerStyle(visual);
  // A short line (the legend's sample) keeps the ring in its first third.
  const offset = Math.min(
    BUBBLE_OFFSET,
    Math.hypot(curve.to.x - curve.from.x, curve.to.y - curve.from.y) / 3,
  );
  return (
    <g style={{ '--edge-outer': edgeOuterWidth(visual) } as CSSProperties}>
      {visual.halo && <path d={path} className={styles.halo} data-underlay="dangerous" />}
      <path d={path} className={styles.highlight} data-underlay="highlight" />
      <path
        d={path}
        fill="none"
        className={lineClassName ? `${styles.line} ${lineClassName}` : styles.line}
        style={edgeOuterStyle(visual)}
        data-line
      />
      {inner && <path d={path} fill="none" className={styles.core} style={inner} data-layer="mass" />}
      {visual.bubbles.map((end) => {
        const at = pointAlong(curve, offset, end === 'target');
        return (
          <circle
            key={end}
            className={styles.bubble}
            data-bubble={end}
            cx={Math.round(at.x * 10) / 10}
            cy={Math.round(at.y * 10) / 10}
            r={BUBBLE_RADIUS}
          >
            {bubbleTitle && <title>{bubbleTitle(end)}</title>}
          </circle>
        );
      })}
    </g>
  );
}
