'use client';

import { standingTone, type KnownStructureDto } from '@darkbeacon/shared';
import { cssVar } from '@darkbeacon/theme-sdk';
import { STANDING_COLOR, STANDING_LABEL } from './nodeFacts';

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
 * A structure owner's ticker in the game colour of my standing towards it (blue, neutral, red),
 * with a dot so the colour reads even at a glance; the standing level in its title.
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
  const color = tone === 'neutral' ? undefined : cssVar(STANDING_COLOR[tone]);
  return (
    <em
      className={className}
      data-tone={tone}
      title={`${owner.name ?? text} · ${STANDING_LABEL[tone]}`}
      style={color ? { color, fontWeight: 600 } : undefined}
    >
      {color && (
        <span
          aria-hidden
          style={{
            display: 'inline-block',
            width: 7,
            height: 7,
            marginRight: 4,
            borderRadius: '50%',
            background: color,
            verticalAlign: 'middle',
          }}
        />
      )}
      {text}
    </em>
  );
}
