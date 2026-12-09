import type { CSSProperties } from 'react';
import type { SignatureGroup } from '@darkbeacon/shared';
import type { ScanColor } from './scan';
import styles from './signatures.module.css';

/**
 * CCP's own bracket icons for each group (the Image Export Collection, see public/eve-icons), at
 * their native 16 px; an unknown result is a plain "?".
 */
const ICON: Record<Exclude<SignatureGroup, 'unknown'>, string> = {
  wormhole: '/eve-icons/wormhole.png',
  combat: '/eve-icons/combat.png',
  relic: '/eve-icons/relic.png',
  data: '/eve-icons/data.png',
  gas: '/eve-icons/gas.png',
  ore: '/eve-icons/ore.png',
};

/**
 * The same glyphs as tint masks (public/eve-icons/tint, see its README): the grey becomes the
 * opacity and the baked drop shadow is gone (as an alpha mask it showed as a second, offset copy),
 * at 1x, 2x and 3x (nearest-neighbour) so phones get sharp pixels instead of a blurred upscale.
 */
const mask = (group: Exclude<SignatureGroup, 'unknown'>) =>
  `image-set(url(/eve-icons/tint/${group}.png) 1x, url(/eve-icons/tint/${group}@2x.png) 2x, url(/eve-icons/tint/${group}@3x.png) 3x)`;

/**
 * A signature group's icon at its native 16 px. CCP ships these glyphs grey and the client tints
 * them: the probe scanner, the solar system map and the Agency colour each result's icon by how far
 * it was scanned, never by its group (mapMarkerUtil.GetResultColor, used by scannerListEntries,
 * mapMarkerScanResult and signatureContentPiece). So with a `tint` the glyph is a mask over that
 * scan colour (`--scan-*`, see scan.tsx); without one (menus, selects) it is the PNG as shipped.
 * Decorative: whatever shows it names the group (an accessible label, a menu or select row's text).
 */
export function GroupIcon({ group, tint }: { group: SignatureGroup; tint?: ScanColor }) {
  const color = tint ? `var(--scan-${tint})` : undefined;
  if (group === 'unknown')
    return (
      <span
        className={styles.groupIcon}
        data-unknown
        data-tint={tint}
        style={color ? { color } : undefined}
        aria-hidden
      >
        ?
      </span>
    );
  if (!color)
    return <img className={styles.groupIcon} src={ICON[group]} width={16} height={16} alt="" aria-hidden />;
  return (
    <span
      className={styles.groupIcon}
      data-tint={tint}
      style={{ '--group-icon': mask(group), backgroundColor: color } as CSSProperties}
      aria-hidden
    />
  );
}
