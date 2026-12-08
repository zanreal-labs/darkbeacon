'use client';

import { useEffect, useState, type MouseEvent } from 'react';
import { Check, Copy } from 'lucide-react';
import { copyText } from '../../lib/clipboard';
import { IconButton } from '../../ui';
import styles from './copy.module.css';

/** How long "Copied" stays next to the button. */
const CONFIRM_MS = 1600;

/**
 * Copies a system's real EVE name (`J123456`, never a custom name) for the game's search, chat or
 * a bookmark: a small icon button that says "Copied" beside itself for a moment.
 */
export function CopySystemName({
  name,
  tooltipSide,
  className,
}: {
  /** The name as the game knows it. */
  name: string;
  tooltipSide?: 'top' | 'right' | 'bottom' | 'left';
  className?: string;
}) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  useEffect(() => {
    if (state === 'idle') return;
    const timer = setTimeout(() => setState('idle'), CONFIRM_MS);
    return () => clearTimeout(timer);
  }, [state]);

  const copy = (e: MouseEvent) => {
    // Inside clickable rows and title bars: copying selects nothing and drags nothing.
    e.stopPropagation();
    void copyText(name).then((ok) => setState(ok ? 'copied' : 'failed'));
  };

  return (
    <span className={className ? `${styles.copy} ${className}` : styles.copy} data-no-drag>
      <IconButton
        size="sm"
        label={`Copy ${name}`}
        tooltip={state === 'idle'}
        tooltipSide={tooltipSide}
        icon={state === 'copied' ? <Check /> : <Copy />}
        data-copied={state === 'copied' || undefined}
        onClick={copy}
      />
      <span className={styles.confirm} role="status" data-state={state}>
        {state === 'copied' ? 'Copied' : state === 'failed' ? 'Could not copy' : ''}
      </span>
    </span>
  );
}
