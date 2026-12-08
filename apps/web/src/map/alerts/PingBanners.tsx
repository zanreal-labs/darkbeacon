'use client';

import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Megaphone, X } from 'lucide-react';
import { routes, type NotificationDto, type NotificationsDto, type TypedEvent } from '@darkbeacon/shared';
import { api } from '../../lib/api';
import { useStream } from '../../lib/RealtimeProvider';
import { IconButton } from '../../ui';
import { CopySystemName } from '../copy/CopySystemName';
import { notificationsKey } from './api';
import { PingDetails, SentBy } from './PingDetails';
import { dismissPing, nextCollapse, openPings, readDismissed } from './pings';
import styles from './alerts.module.css';

/**
 * Alerts sent to the map, the moment they go out: everyone on the map hears `alert.sent` on its
 * stream, which adds it to the bell's list (no wait for the next poll).
 */
export function useLiveAlerts(mapId: string) {
  const client = useQueryClient();
  useStream(`map:${mapId}`, (message) => {
    if (message.op !== 'event') return;
    const event = message.event as TypedEvent;
    if (event.type !== 'alert.sent') return;
    const alert = event.data as NotificationDto;
    client.setQueryData<NotificationsDto>(notificationsKey, (data) => {
      const list = data?.notifications ?? [];
      if (list.some((n) => n.id === alert.id)) return data;
      return { unread: (data?.unread ?? 0) + 1, notifications: [{ ...alert, unread: true }, ...list] };
    });
  });
}

/**
 * Strategic pings, open on the map for their first five minutes: under the top bar, in the middle
 * where the widgets do not stand, newest on top, three at most and "+N" for the rest. Each says
 * what (title, message), its details (FC, Formup, Type, Comms, Doctrine: only those set; a system
 * centres the map on a click, its real name copies), and who sent it when, in EVE time; its X
 * closes it for good in this browser. Peacetime pings stay in the bell.
 */
export function PingBanners({
  mapId,
  systemName,
  onSelectSystem,
}: {
  mapId: string;
  /** How the map names a system, and its real name; null when it is not on the map. */
  systemName(solarSystemId: number): { shown: string; name: string } | null;
  onSelectSystem(solarSystemId: number): void;
}) {
  useLiveAlerts(mapId);
  const list = useQuery({
    queryKey: notificationsKey,
    queryFn: () => api<NotificationsDto>(routes.notifications.list.path),
    staleTime: 30_000,
    retry: false,
  });
  const [dismissed, setDismissed] = useState(readDismissed);
  const [now, setNow] = useState(() => Date.now());
  const { shown, more } = useMemo(
    () => openPings(list.data?.notifications ?? [], mapId, dismissed, now),
    [list.data, mapId, dismissed, now],
  );

  // A ping newer than `now` counts as just sent; the next one to close is waited for exactly.
  const collapse = nextCollapse(shown);
  useEffect(() => {
    if (collapse === null) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, collapse - Date.now()) + 50);
    return () => clearTimeout(timer);
  }, [collapse]);

  if (shown.length === 0) return null;
  return (
    <section className={styles.banners} aria-label="Strategic pings">
      {shown.map((ping) => {
        const system = ping.solarSystemId ? systemName(ping.solarSystemId) : null;
        return (
          <article key={ping.id} className={styles.banner} role="alert">
            <header className={styles.bannerHead}>
              <Megaphone aria-hidden />
              <span className={styles.bannerLevel}>Strategic ping</span>
              <IconButton
                size="sm"
                label="Close this ping"
                tooltipSide="left"
                icon={<X />}
                className={styles.bannerClose}
                onClick={() => setDismissed(dismissPing(ping.id, Date.now()))}
              />
            </header>
            <p className={styles.bannerTitle}>{ping.title}</p>
            {ping.body && <p className={styles.bannerBody}>{ping.body}</p>}
            <PingDetails ping={ping} systemName={systemName} onFormup={onSelectSystem} />
            <footer className={styles.bannerMeta}>
              <SentBy ping={ping} now={now} />
              {ping.solarSystemId && system && ping.solarSystemId !== ping.fields?.formup && (
                <span className={styles.bannerSystem}>
                  <button type="button" onClick={() => onSelectSystem(ping.solarSystemId!)}>
                    {system.shown}
                  </button>
                  <CopySystemName name={system.name} tooltipSide="bottom" />
                </span>
              )}
            </footer>
          </article>
        );
      })}
      {more > 0 && <p className={styles.bannerMore}>+{more} more in the bell</p>}
    </section>
  );
}
