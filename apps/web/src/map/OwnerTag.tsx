'use client';

import { standingTone, type KnownStructureDto } from '@darkbeacon/shared';
import { cssVar } from '@darkbeacon/theme-sdk';
import { NodeHint } from './NodeIntel';
import { STANDING_COLOR, STANDING_LABEL } from './nodeFacts';
import styles from './OwnerTag.module.css';

/**
 * My standing towards a structure's owner: its alliance's when I set one (the game's way of
 * setting blues), else its corporation's; null when neither has one.
 */
export function ownerStanding(
  owner: KnownStructureDto['owner'],
  standings: ReadonlyMap<number, number>,
): number | null {
  if (!owner) return null;
  return (owner.allianceId ? standings.get(owner.allianceId) : undefined) ?? standings.get(owner.id) ?? null;
}

/**
 * A structure owner's ticker as a tag in the game colour of my standing towards it (blue, light
 * blue, orange, red; white text reads on all of them, in both themes); neutral owners stay plain.
 * The owner's name and the standing level are in its hint.
 */
export function OwnerTag({
  owner,
  standings,
  className,
}: {
  owner: KnownStructureDto['owner'];
  standings: ReadonlyMap<number, number>;
  className?: string;
}) {
  if (!owner) return null;
  const tone = standingTone(ownerStanding(owner, standings));
  const text = owner.ticker ? `[${owner.ticker}]` : (owner.name ?? `#${owner.id}`);
  return (
    <NodeHint text={`${owner.name ?? text}, ${STANDING_LABEL[tone]}`}>
      <em
        className={[styles.tag, className].filter(Boolean).join(' ')}
        data-tone={tone}
        style={tone === 'neutral' ? undefined : { background: cssVar(STANDING_COLOR[tone]) }}
      >
        {text}
      </em>
    </NodeHint>
  );
}
