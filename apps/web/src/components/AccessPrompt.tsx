'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { KeyRound } from 'lucide-react';
import type { OptionalEveScope } from '@darkbeacon/shared';
import { accessHref, activeCharacter } from '../lib/access';
import { useMe } from '../lib/session';
import { Button, cx } from '../ui';
import styles from './AccessPrompt.module.css';

/**
 * A character's Access page with one feature ticked: the given character, else the account's main.
 * Other access can go in the same sign-in there.
 */
export function useGrantHref(extra: OptionalEveScope, characterId?: number | null): string {
  const me = useMe();
  const id = characterId ?? activeCharacter(me.data)?.id;
  return id ? accessHref(id, [extra]) : '/characters/access';
}

/**
 * Where a feature would show what a missing EVE access keeps from it: one line saying so and a
 * "Grant access" button to the character's Access page with that feature ticked.
 */
export function AccessPrompt({
  extra,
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
  const href = useGrantHref(extra, characterId);
  return (
    <p className={cx(styles.prompt, className)}>
      <span className={styles.text}>{children}</span>
      <Button asChild size="sm" icon={<KeyRound />}>
        <Link href={href}>Grant access</Link>
      </Button>
    </p>
  );
}
