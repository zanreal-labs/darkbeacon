'use client';

import { MessageCircle } from 'lucide-react';
import { canLinkDiscord, linkDiscordHref } from '../lib/notices';
import { useMe, useProviders } from '../lib/session';
import { usePingsToDiscord } from '../map/routes/api';
import { Button, cx } from '../ui';
import styles from './AccessPrompt.module.css';

/**
 * Where pings are sent or read, on a map whose pings go to Discord, for someone without Discord
 * linked: one line and "Link Discord". Nothing otherwise.
 */
export function DiscordPrompt({
  mapId,
  returnTo,
  className,
}: {
  mapId: string | null | undefined;
  returnTo: string;
  className?: string;
}) {
  const me = useMe();
  const providers = useProviders();
  const linkable = canLinkDiscord(me.data, providers.data);
  const pings = usePingsToDiscord(mapId, linkable);
  if (!linkable || pings.data !== true) return null;
  return (
    <p className={cx(styles.prompt, className)}>
      <span className={styles.text}>Link Discord to be mentioned in this map&apos;s pings.</span>
      <Button asChild size="sm" icon={<MessageCircle />}>
        <a href={linkDiscordHref(returnTo)}>Link Discord</a>
      </Button>
    </p>
  );
}
