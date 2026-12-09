import type { CSSProperties } from 'react';
import type { SignatureGroup } from '@darkbeacon/shared';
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
 * A signature group's icon, drawn in the current text colour (a mask of the game's icon), so it
 * takes the colour of where it stands: muted, or a wormhole's own colour in the list. Decorative:
 * whatever shows it names the group (an accessible label, a menu or select row's text).
 */
export function GroupIcon({ group }: { group: SignatureGroup }) {
  if (group === 'unknown')
    return (
      <span className={styles.groupIcon} data-unknown aria-hidden>
        ?
      </span>
    );
  return (
    <span
      className={styles.groupIcon}
      data-group={group}
      style={{ '--group-icon': `url(${ICON[group]})` } as CSSProperties}
      aria-hidden
    />
  );
}
