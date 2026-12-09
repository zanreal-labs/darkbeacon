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
 * A signature group's icon, CCP's PNG exactly as the game ships it (its own grey, no tint), at its
 * native 16 px. Decorative: whatever shows it names the group (an accessible label, a menu or
 * select row's text).
 */
export function GroupIcon({ group }: { group: SignatureGroup }) {
  if (group === 'unknown')
    return (
      <span className={styles.groupIcon} data-unknown aria-hidden>
        ?
      </span>
    );
  return <img className={styles.groupIcon} src={ICON[group]} width={16} height={16} alt="" aria-hidden />;
}
