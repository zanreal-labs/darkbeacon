'use client';

import Link from 'next/link';
import { KeyRound, X } from 'lucide-react';
import { accessHref, activeCharacter, OPTIONAL_FEATURES, onlyBaseAccess } from '../lib/access';
import { usePreference, usePreferences } from '../lib/preferences';
import { useMe, useProviders } from '../lib/session';
import { Button, IconButton } from '../ui';
import styles from './AccessIntro.module.css';

/** My preferences area for notices shown once, kept on the server per account. */
export const NOTICES_AREA = 'notices';

export interface SeenNotices {
  /** The map's card about optional EVE access was dismissed or followed. */
  eveAccess: boolean;
}

const DEFAULTS: SeenNotices = { eveAccess: false };
const isSeenNotices = (v: unknown): v is SeenNotices =>
  typeof v === 'object' && v !== null && typeof (v as { eveAccess?: unknown }).eveAccess === 'boolean';

/**
 * Once per account, on the map: the active character signed in with only what every link asks
 * for, so say what its EVE access could add, with one button to its Access page. Dismissing it or
 * following the button puts it away for good (my preferences, on the server); granting anything
 * puts it away too.
 */
export function AccessIntro() {
  const me = useMe();
  const eve = useProviders().data?.eve ?? false;
  const loaded = usePreferences().isSuccess;
  const [seen, setSeen] = usePreference<SeenNotices>(NOTICES_AREA, DEFAULTS, isSeenNotices);
  const character = activeCharacter(me.data);
  if (!eve || !loaded || seen.eveAccess || !character || !onlyBaseAccess(character)) return null;
  const done = () => setSeen({ eveAccess: true });
  return (
    <section className={styles.card} aria-labelledby="access-intro-title">
      <div className={styles.head}>
        <KeyRound aria-hidden className={styles.icon} />
        <h2 className={styles.title} id="access-intro-title">
          Unlock more with EVE access
        </h2>
        <IconButton size="sm" label="Dismiss" tooltip={false} icon={<X />} onClick={done} />
      </div>
      <p className={styles.text}>{character.name} signed in with the basics. One more EVE sign-in can add:</p>
      <ul className={styles.list}>
        {OPTIONAL_FEATURES.map((f) => (
          <li key={f.id}>{f.title}</li>
        ))}
      </ul>
      <div className={styles.actions}>
        <Button asChild variant="primary" icon={<KeyRound />}>
          <Link href={accessHref(character.id)} onClick={done}>
            Choose access
          </Link>
        </Button>
      </div>
    </section>
  );
}
