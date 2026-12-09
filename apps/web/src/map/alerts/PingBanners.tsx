'use client';

import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { routes, type NotificationDto, type NotificationsDto, type TypedEvent } from '@darkbeacon/shared';
import { api } from '../../lib/api';
import { useStream } from '../../lib/RealtimeProvider';
import { forgetAlert, notificationsKey, useAcknowledge } from './api';
import { PingCard } from './PingDetails';
import { nextCollapse, openPings } from './pings';
import { useCardUndo } from './usePingNow';
import styles from './alerts.module.css';

/**
 * Alerts sent to the map, the moment they go out: everyone on the map hears `alert.sent` on its
 * stream, which adds it to the bell's list (no wait for the next poll), and `alert.retracted` when
 * its sender takes it back, which drops it from the list and the map.
 */
export function useLiveAlerts(mapId: string) {
  const client = useQueryClient();
  useStream(`map:${mapId}`, (message) => {
    if (message.op !== 'event') return;
    const event = message.event as TypedEvent;
    // Taken back by its sender (Undo): out of the bell, off the map.
    if (event.type === 'alert.retracted') return forgetAlert(client, (event.data as { id: string }).id);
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
 * Strategic pings, open on the map for their first five minutes: the same card as in the bell
 * (`PingCard`), at the top right under the top bar (on phones under it, full width), newest on
 * top, three at most and "+N" for the rest. Acknowledge takes it off the map and out of the bell
 * on every device; its sender gets Undo in it for a few seconds. Peacetime pings stay in the bell.
 */
export function PingBanners({
  mapId,
  onSelectSystem,
}: {
  mapId: string;
  onSelectSystem(solarSystemId: number): void;
}) {
  useLiveAlerts(mapId);
  const list = useQuery({
    queryKey: notificationsKey,
    queryFn: () => api<NotificationsDto>(routes.notifications.list.path),
    staleTime: 30_000,
    retry: false,
  });
  const acknowledge = useAcknowledge();
  const [now, setNow] = useState(() => Date.now());
  const { shown, more } = useMemo(
    () => openPings(list.data?.notifications ?? [], mapId, now),
    [list.data, mapId, now],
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
      {shown.map((ping) => (
        <BannerCard
          key={ping.id}
          mapId={mapId}
          ping={ping}
          now={now}
          onSelectSystem={onSelectSystem}
          onAcknowledge={() => acknowledge(ping.id)}
        />
      ))}
      {more > 0 && <p className={styles.bannerMore}>+{more} more in the bell</p>}
    </section>
  );
}

function BannerCard({
  mapId,
  ping,
  now,
  onSelectSystem,
  onAcknowledge,
}: {
  mapId: string;
  ping: NotificationDto;
  now: number;
  onSelectSystem(solarSystemId: number): void;
  onAcknowledge(): void;
}) {
  const undo = useCardUndo(mapId, ping);
  return (
    <div role="alert" className={styles.banner}>
      <PingCard
        ping={ping}
        now={now}
        mapId={mapId}
        onSystem={onSelectSystem}
        onAcknowledge={onAcknowledge}
        undo={undo}
      />
    </div>
  );
}
