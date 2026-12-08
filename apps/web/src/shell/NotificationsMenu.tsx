'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, BellOff, BellRing, Megaphone, Smartphone } from 'lucide-react';
import {
  hasPingFields,
  isPinnedPing,
  mayPing,
  orderNotifications,
  routes,
  type MapDto,
  type MapSummaryDto,
  type NotificationDto,
  type NotificationsDto,
} from '@darkbeacon/shared';
import { api } from '../lib/api';
import { useCachedData } from '../lib/maps';
import { mapPermissions } from '../lib/roles';
import { mapsKey } from '../lib/session-keys';
import {
  Button,
  IconButton,
  Popover,
  PopoverContent,
  PopoverTrigger,
  SkeletonRows,
  Tooltip,
  useToast,
} from '../ui';
import shell from './AppShell.module.css';
import { pushState, turnPushOff, turnPushOn, type PushState } from '../lib/push';
import { centreSystem, openAlertComposer } from '../map/alerts/api';
import { PingDetails, SentBy } from '../map/alerts/PingDetails';
import styles from './NotificationsMenu.module.css';

export const notificationsKey = ['notifications'] as const;
const POLL_MS = 60_000;

/** `5m`, `3h`, `2d` ago. */
function ago(at: number, now: number): string {
  const minutes = Math.max(0, Math.round((now - at) / 60_000));
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.round(hours / 24)}d`;
}

/**
 * The map open at this path (`/m/<slug>`), when I may ping it: a member or more, and as high as
 * its admins asked (`settings.pings`, read from the map the page loaded).
 */
function useAlertableMap(): MapSummaryDto | null {
  const pathname = usePathname();
  const maps = useCachedData<MapSummaryDto[]>(mapsKey);
  const slug = /^\/m\/([^/]+)\/?$/.exec(pathname)?.[1];
  const decoded = slug ? decodeURIComponent(slug) : null;
  const map = decoded ? maps?.find((m) => m.slug === decoded) : undefined;
  const full = useCachedData<MapDto>(['map', decoded]);
  if (!map || !mapPermissions(map.role).edit) return null;
  return mayPing(map.role, full?.settings.pings) ? map : null;
}

/**
 * The bell, under Help in the rail (in the top bar on phones): the notifications of the maps I may
 * see (alerts members sent, structures in trouble), this device's Web Push switch, and the way to
 * alert the map open now.
 */
export function NotificationsMenu({ placement = 'rail' }: { placement?: 'rail' | 'topbar' }) {
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  // Set while the bell hands over to the ping composer: the focus must not go back to the bell's
  // button as the bell closes, or the composer, opened that moment, takes it as a focus outside
  // itself and closes again (the bell's ping button did nothing).
  const handingOver = useRef(false);
  // The bell's own button: where the focus goes back once the ping dialog it opened closes.
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useQuery({
    queryKey: notificationsKey,
    queryFn: () => api<NotificationsDto>(routes.notifications.list.path),
    refetchInterval: POLL_MS,
    refetchIntervalInBackground: false,
    staleTime: POLL_MS / 2,
    retry: false,
  });
  const seen = useMutation({
    mutationFn: () => api<void>(routes.notifications.seen.path, { method: 'POST' }),
  });

  // A push that arrived while a page is open refreshes the bell at once.
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const onMessage = (event: MessageEvent) => {
      if ((event.data as { type?: string } | null)?.type === 'NOTIFICATION')
        void client.invalidateQueries({ queryKey: notificationsKey });
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  }, [client]);

  const unread = list.data?.unread ?? 0;
  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) {
      // What was shown is seen once the list closes (it stays marked while it is open).
      if (unread > 0)
        seen.mutate(undefined, {
          onSuccess: () =>
            client.setQueryData<NotificationsDto>(notificationsKey, (data) =>
              data
                ? { unread: 0, notifications: data.notifications.map((n) => ({ ...n, unread: false })) }
                : data,
            ),
        });
    }
  };

  const label = unread > 0 ? `Notifications, ${unread} new` : 'Notifications';
  const icon = unread > 0 ? <BellRing /> : <Bell />;
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <span className={placement === 'rail' ? shell.railHelp : shell.topbarHelp}>
        {placement === 'rail' ? (
          <Tooltip content={label} side="right">
            <PopoverTrigger ref={trigger} className={shell.railLink} aria-label={label}>
              {icon}
            </PopoverTrigger>
          </Tooltip>
        ) : (
          <PopoverTrigger asChild>
            <IconButton ref={trigger} label={label} icon={icon} tooltip={false} />
          </PopoverTrigger>
        )}
        {unread > 0 && (
          <span className={styles.badge} aria-hidden>
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </span>
      <PopoverContent
        width={360}
        side={placement === 'rail' ? 'right' : 'bottom'}
        align="end"
        className={styles.panel}
        aria-label="Notifications"
        onCloseAutoFocus={(e) => {
          if (!handingOver.current) return;
          handingOver.current = false;
          e.preventDefault();
        }}
      >
        <header className={styles.head}>
          <h2>Notifications</h2>
          <PushSwitch />
        </header>
        <NotificationList data={list.data} loading={list.isLoading} onNavigate={() => onOpenChange(false)} />
        <SendAlertButton
          onClick={() => {
            handingOver.current = true;
            onOpenChange(false);
          }}
          returnFocus={() => trigger.current}
        />
      </PopoverContent>
    </Popover>
  );
}

function NotificationList({
  data,
  loading,
  onNavigate,
}: {
  data: NotificationsDto | undefined;
  loading: boolean;
  onNavigate(): void;
}) {
  const [now] = useState(Date.now);
  if (loading) return <SkeletonRows count={3} avatar={false} />;
  if (!data || data.notifications.length === 0)
    return (
      <p className={styles.empty}>
        Nothing yet. Alerts from your maps and structures running low on fuel or under attack show here.
      </p>
    );
  return (
    <ul className={styles.list}>
      {orderNotifications(data.notifications, now).map((n) => (
        <NotificationItem key={n.id} n={n} now={now} onNavigate={onNavigate} />
      ))}
    </ul>
  );
}

function NotificationItem({ n, now, onNavigate }: { n: NotificationDto; now: number; onNavigate(): void }) {
  const pathname = usePathname();
  const router = useRouter();
  const alert = n.kind === 'alert';
  // A ping with details: the whole item still leads to its map (a link stretched over it), and
  // its Formup and Comms links work on their own above it.
  const card = alert && hasPingFields(n.fields) && !!n.url;
  const meta = (
    <span className={styles.meta}>
      {n.mapName}
      {' · '}
      {alert && n.author ? (
        <SentBy ping={n} now={now} />
      ) : (
        <>
          {n.author && `${n.author} · `}
          <time dateTime={new Date(n.createdAt).toISOString()} title={new Date(n.createdAt).toLocaleString()}>
            {ago(n.createdAt, now)}
          </time>
        </>
      )}
    </span>
  );
  const heading = (
    <>
      {alert && (
        <span className={styles.ping} data-level={n.level ?? 'peacetime'}>
          {n.level === 'strategic' ? 'Strategic ping' : 'Ping'}
        </span>
      )}
      {card ? (
        <Link href={n.url!} className={styles.title} data-stretched onClick={onNavigate}>
          {n.title}
        </Link>
      ) : (
        <span className={styles.title}>{n.title}</span>
      )}
      {n.body && <span className={styles.body}>{n.body}</span>}
    </>
  );
  const content = (
    <>
      <span className={styles.dot} data-severity={n.severity} aria-hidden />
      <span className={styles.text}>
        {heading}
        {card && (
          <PingDetails
            ping={n}
            onFormup={(id) => {
              onNavigate();
              if (n.url === pathname) centreSystem({ mapId: n.mapId, solarSystemId: id });
              else router.push(n.url!);
            }}
          />
        )}
        {meta}
      </span>
    </>
  );
  return (
    <li
      className={styles.item}
      data-unread={n.unread || undefined}
      data-pinned={isPinnedPing(n, now) || undefined}
    >
      {card ? (
        <div className={styles.link} data-card>
          {content}
        </div>
      ) : n.url ? (
        <Link href={n.url} className={styles.link} onClick={onNavigate}>
          {content}
        </Link>
      ) : (
        <span className={styles.link}>{content}</span>
      )}
    </li>
  );
}

/**
 * The way to ping the map open now: at the bottom of the bell, large and filled like the top bar's
 * megaphone (the same `inverse` button), opening the same ping dialog.
 */
function SendAlertButton({ onClick, returnFocus }: { onClick(): void; returnFocus(): HTMLElement | null }) {
  const map = useAlertableMap();
  if (!map) return null;
  return (
    <footer className={styles.foot}>
      <Button
        variant="inverse"
        size="lg"
        block
        icon={<Megaphone />}
        onClick={() => {
          onClick();
          openAlertComposer({ returnFocus: returnFocus() });
        }}
      >
        Ping
      </Button>
    </footer>
  );
}

const PUSH_TEXT: Record<PushState, string> = {
  unsupported: 'This browser cannot show notifications',
  install: 'Add Darkbeacon to the Home Screen to get notifications on this iPhone',
  denied: 'Notifications are blocked for this site in the browser settings',
  off: 'Get these on this device',
  on: 'This device gets these',
};

/** This device's Web Push: on, off, or why it cannot be. */
function PushSwitch() {
  const toast = useToast();
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    void pushState()
      .then((s) => live && setState(s))
      .catch(() => live && setState('unsupported'));
    return () => {
      live = false;
    };
  }, []);
  if (state === null) return null;
  const toggle = async () => {
    setBusy(true);
    try {
      setState(state === 'on' ? await turnPushOff() : await turnPushOn());
    } catch (error) {
      toast({
        title: 'Could not turn notifications on',
        description: error instanceof Error ? error.message : undefined,
        tone: 'danger',
      });
    } finally {
      setBusy(false);
    }
  };
  const can = state === 'on' || state === 'off';
  return (
    <Tooltip content={PUSH_TEXT[state]} side="bottom">
      <button
        type="button"
        className={styles.push}
        data-on={state === 'on' || undefined}
        aria-pressed={state === 'on'}
        aria-label={PUSH_TEXT[state]}
        disabled={!can || busy}
        onClick={() => void toggle()}
      >
        {state === 'on' ? <Smartphone aria-hidden /> : <BellOff aria-hidden />}
        {state === 'on' ? 'On this device' : can ? 'Turn on for this device' : 'Not on this device'}
      </button>
    </Tooltip>
  );
}
