'use client';

import type { ReactNode } from 'react';
import { KeyRound } from 'lucide-react';
import type { OptionalEveScope } from '@darkbeacon/shared';
import { activeCharacter } from '../lib/access';
import { startGrant } from '../lib/grant';
import { useMe } from '../lib/session';
import { Button, cx } from '../ui';
import styles from './AccessPrompt.module.css';

/**
 * Starts Grant access for a character (the given one, else the account's main): EVE's sign-in at
 * once, asking for every optional access, back on this page afterwards.
 */
export function useGrant(characterId?: number | null): () => void {
  const me = useMe();
  const id = characterId ?? activeCharacter(me.data)?.id;
  return () => (id ? startGrant([id]) : undefined);
}

/** "Grant access": EVE's sign-in for these characters at once, one after the other. */
export function GrantAccessButton({
  characterIds,
  variant = 'secondary',
}: {
  characterIds: readonly number[];
  variant?: 'primary' | 'secondary';
}) {
  return (
    <Button size="sm" variant={variant} icon={<KeyRound />} onClick={() => startGrant(characterIds)}>
      Grant access
    </Button>
  );
}

/**
 * Where a feature would show what a missing EVE access keeps from it: one line saying so and
 * "Grant access". `extra` names the access the feature needs; the sign-in asks for all of it.
 */
export function AccessPrompt({
  characterId,
  children,
  className,
}: {
  extra: OptionalEveScope;
  /** Whose access; the account's main when left out. */
  characterId?: number | null;
  children: ReactNode;
  className?: string;
}) {
  const me = useMe();
  const id = characterId ?? activeCharacter(me.data)?.id;
  return (
    <p className={cx(styles.prompt, className)}>
      <span className={styles.text}>{children}</span>
      {id && <GrantAccessButton characterIds={[id]} />}
    </p>
  );
}
