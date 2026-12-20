'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, BellOff, BellRing, Megaphone, Smartphone, X } from 'lucide-react';
import {
  mayPing,
  orderNotifications,
  routes,
  type MapDto,
  type MapSummaryDto,
  type MeDto,
  type NotificationDto,
  type NotificationsDto,
} from '@darkbeacon/shared';
import { DiscordPrompt } from '../components/DiscordPrompt';
import { api, ApiError } from '../lib/api';
import { useCachedData } from '../lib/maps';
import { mapsKey, meKey } from '../lib/session-keys';
import {
  Avatar,
  Button,
  DialogPanel,
  IconButton,
  Popover,
  PopoverContent,
  PopoverTrigger,
  SheetFooter,
  ShipRender,
  SheetHeader,
  SkeletonRows,
  Tooltip,
  usePhone,
  useToast,
} from '../ui';
import shell from './AppShell.module.css';
import { nativeApp } from '../lib/native';
import { pushState, turnPushOff, turnPushOn, type PushState } from '../lib/push';
import { centreSystem, openAlertComposer, useAcknowledge, useBellSync, useIsFc } from '../map/alerts/api';
import { PingCard } from '../map/alerts/PingDetails';
import { useCardUndo } from '../map/alerts/usePingNow';
import styles from './NotificationsMenu.module.css';
import { timeLeft } from '../map/widgets/StructureStatus';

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
  const isFc = useIsFc(map?.id);
  if (!map) return null;
  return mayPing(map.role, full?.settings.pings, 'peacetime', isFc) ? map : null;
}

/**
 * The bell, under Help in the rail (in the top bar on phones): the notifications of the maps I may
 * see (alerts members sent, structures in trouble), this device's Web Push switch, and the way to
 * alert the map open now. On phones it opens in the phone sheet every panel over the map is.
 */
export function NotificationsMenu({ placement = 'rail' }: { placement?: 'rail' | 'topbar' }) {
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const phone = usePhone();
  // Set while the bell hands over to the ping composer: the focus must not go back to the bell's
  // button as the bell closes, or the composer, opened that moment, takes it as a focus outside
  // itself and closes again (the bell's ping button did nothing).
  const handingOver = useRef(false);
  // The bell's own button: where the focus goes back once the ping dialog it opened closes.
  const trigger = useRef<HTMLButtonElement>(null);
  // What I acknowledge or clear on another tab or device leaves this bell at once.
  const me = useCachedData<MeDto | null>(meKey);
  useBellSync(me?.account.id);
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
  const dismiss = useDismiss();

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
  const headActions = (
    <>
      {(list.data?.notifications.length ?? 0) > 0 && (
        <Button
          size="sm"
          variant="ghost"
          onClick={() => dismiss.clearAll(list.data!.notifications.map((n) => n.id))}
        >
          Clear all
        </Button>
      )}
      <PushSwitch />
    </>
  );
  const content = (
    <>
      <NotificationList
        data={list.data}
        loading={list.isLoading}
        onNavigate={() => onOpenChange(false)}
        onDismiss={dismiss.one}
      />
      <SendAlertButton
        onClick={() => {
          handingOver.current = true;
          onOpenChange(false);
        }}
        returnFocus={() => trigger.current}
      />
    </>
  );
  /** Handing over to the ping composer: the focus stays where the composer puts it. */
  const onCloseAutoFocus = (e: Event) => {
    if (!handingOver.current) return;
    handingOver.current = false;
    e.preventDefault();
  };
  return (
    <>
      {/* On phones the button opens the sheet below; the popover stays closed. */}
      <Popover open={open && !phone} onOpenChange={onOpenChange}>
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
          onCloseAutoFocus={onCloseAutoFocus}
        >
          <header className={styles.head}>
            <h2>Notifications</h2>
            <span className={styles.headActions}>{headActions}</span>
          </header>
          {content}
        </PopoverContent>
      </Popover>
      <DialogPanel
        open={open && phone}
        onOpenChange={onOpenChange}
        width={360}
        aria-describedby={undefined}
        // The sheet itself takes the focus: no focus ring greets a tap.
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement | null)?.focus();
        }}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <SheetHeader title="Notifications" actions={headActions} />
        {content}
      </DialogPanel>
    </>
  );
}

/**
 * Taking notifications out of my bell, on every device: one with its X, all with Clear all (and
 * Undo in the toast). They leave the list at once; a strategic ping leaves the map with it.
 */
function useDismiss() {
  const client = useQueryClient();
  const toast = useToast();
  const set = (update: (list: NotificationDto[]) => NotificationDto[]) =>
    client.setQueryData<NotificationsDto>(notificationsKey, (data) => {
      if (!data) return data;
      const notifications = update(data.notifications);
      return { notifications, unread: notifications.filter((n) => n.unread).length };
    });
  const post = (path: string, ids: readonly string[]) => api<void>(path, { method: 'POST', json: { ids } });
  const failed = (e: unknown) => {
    void client.invalidateQueries({ queryKey: notificationsKey });
    toast({
      title: 'Could not change the list',
      description: e instanceof ApiError ? e.message : 'Network error',
      tone: 'danger',
    });
  };
  const acknowledge = useAcknowledge();
  const take = (ids: readonly string[]) => {
    const gone = new Set(ids);
    set((list) => list.filter((n) => !gone.has(n.id)));
    return post(routes.notifications.dismiss.path, ids);
  };
  return {
    one: acknowledge,
    clearAll: (ids: readonly string[]) => {
      const before = client.getQueryData<NotificationsDto>(notificationsKey);
      take(ids).then(
        () =>
          toast({
            title: ids.length === 1 ? 'Cleared 1 notification' : `Cleared ${ids.length} notifications`,
            tone: 'success',
            duration: 5000,
            action: {
              label: 'Undo',
              onClick: () => {
                if (before) client.setQueryData(notificationsKey, before);
                post(routes.notifications.restore.path, ids).then(
                  () => void client.invalidateQueries({ queryKey: notificationsKey }),
                  failed,
                );
              },
            },
          }),
        failed,
      );
    },
  };
}

function NotificationList({
  data,
  loading,
  onNavigate,
  onDismiss,
}: {
  data: NotificationsDto | undefined;
  loading: boolean;
  onNavigate(): void;
  onDismiss(id: string): void;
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
        <NotificationItem key={n.id} n={n} now={now} onNavigate={onNavigate} onDismiss={onDismiss} />
      ))}
    </ul>
  );
}

function NotificationItem({
  n,
  now,
  onNavigate,
  onDismiss,
}: {
  n: NotificationDto;
  now: number;
  onNavigate(): void;
  onDismiss(id: string): void;
}) {
  if (n.kind === 'alert') return <PingItem n={n} now={now} onNavigate={onNavigate} onDismiss={onDismiss} />;
  const parts = n.kind === 'structure' ? structureParts(n.data) : [];
  const meta = (
    <span className={styles.meta}>
      <span className={styles.metaLine}>{n.author ? `by ${n.author} on ${n.mapName}` : n.mapName}</span>
      <time
        className={styles.metaLine}
        dateTime={new Date(n.createdAt).toISOString()}
        title={new Date(n.createdAt).toLocaleString()}
      >
        {ago(n.createdAt, now)}
      </time>
    </span>
  );
  const content = (
    <>
      <span className={styles.dot} data-severity={n.severity} aria-hidden />
      <span className={styles.text}>
        <span className={styles.title}>{n.title}</span>
        {parts.length > 0 ? (
          <StructureParts parts={parts} now={now} />
        ) : (
          n.body && <span className={styles.body}>{n.body}</span>
        )}
        {meta}
      </span>
    </>
  );
  return (
    <li className={styles.item} data-unread={n.unread || undefined}>
      {n.url ? (
        <Link href={n.url} className={styles.link} onClick={onNavigate}>
          {content}
        </Link>
      ) : (
        <span className={styles.link}>{content}</span>
      )}
      <IconButton
        size="sm"
        label="Dismiss"
        tooltip={false}
        icon={<X />}
        className={styles.dismiss}
        onClick={() => onDismiss(n.id)}
      />
    </li>
  );
}

interface StructurePart {
  structure: string;
  trouble: string;
  typeId: number | null;
  at: number | null;
  lead: string | null;
}

/** The structures of a structure notice, each that changed (older notices: none, the body). */
function structureParts(data: NotificationDto['data']): StructurePart[] {
  const list = Array.isArray(data?.structures) ? (data.structures as unknown[]) : [];
  return list.flatMap((d) => {
    if (!d || typeof d !== 'object') return [];
    const p = d as Record<string, unknown>;
    if (typeof p.structure !== 'string' || typeof p.trouble !== 'string') return [];
    return [
      {
        structure: p.structure,
        trouble: p.trouble,
        typeId: typeof p.typeId === 'number' ? p.typeId : null,
        at: typeof p.at === 'number' ? p.at : null,
        lead: typeof p.lead === 'string' ? p.lead : null,
      },
    ];
  });
}

/** What happened and when, in one line: "Refuelled, fuel runs out in 50d 2h", "Fuel runs out in 6d". */
function structureLine(p: StructurePart, now: number): string {
  if (p.at === null || !p.lead) return p.trouble;
  const when = `in ${timeLeft(p.at - now)}`;
  if (p.trouble.startsWith('Fuel')) return `${p.lead} ${when}`;
  return `${p.trouble}, ${p.lead.charAt(0).toLowerCase()}${p.lead.slice(1)} ${when}`;
}

/** A section for each structure: its picture, name, what happened and when, counting down. */
function StructureParts({ parts, now }: { parts: StructurePart[]; now: number }) {
  return (
    <span className={styles.structures}>
      {parts.map((p) => (
        <span key={p.structure} className={styles.structure}>
          {p.typeId !== null ? (
            <ShipRender typeId={p.typeId} name={p.structure} size={32} />
          ) : (
            <Avatar name={p.structure} size={32} shape="rounded" />
          )}
          <span className={styles.text}>
            <span className={styles.structureName}>{p.structure}</span>
            <span className={styles.structureWhen}>{structureLine(p, now)}</span>
          </span>
        </span>
      ))}
    </span>
  );
}

/**
 * A ping in the bell: the same card as on the map (`PingCard`), its title the link to its map
 * stretched over the card; Acknowledge takes it out of the bell and off the map on every device,
 * Undo while its sender still may.
 */
function PingItem({
  n,
  now,
  onNavigate,
  onDismiss,
}: {
  n: NotificationDto;
  now: number;
  onNavigate(): void;
  onDismiss(id: string): void;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const here = n.url === pathname;
  const undo = useCardUndo(n.mapId, n);
  return (
    <li className={styles.pingItem}>
      <PingCard
        ping={n}
        now={now}
        mapId={n.mapId}
        title={
          n.url ? (
            <Link href={n.url} className={styles.pingLink} data-stretched onClick={onNavigate}>
              {n.title}
            </Link>
          ) : undefined
        }
        onSystem={(id) => {
          onNavigate();
          if (here) centreSystem({ mapId: n.mapId, solarSystemId: id });
          else router.push(n.url!);
        }}
        mapName={here ? null : n.mapName}
        onAcknowledge={() => onDismiss(n.id)}
        undo={undo}
      />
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
    <SheetFooter className={styles.foot}>
      <DiscordPrompt mapId={map.id} returnTo={`/m/${map.slug}`} className={styles.discordPrompt} />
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
    </SheetFooter>
  );
}

const PUSH_TEXT: Record<PushState, string> = {
  unsupported: 'This browser cannot show notifications',
  install: 'Add Darkbeacon to the Home Screen to get notifications on this iPhone',
  denied: 'Notifications are blocked for this site in the browser settings',
  off: 'Get these on this device',
  on: 'This device gets these',
};

/** In the native apps the blocking is the system's, not a site's. */
const NATIVE_DENIED = 'Notifications are off for Darkbeacon in the system settings';

/** This device's notifications (Web Push, or APNs in the native apps): on, off, or why it cannot be. */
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
  const text = state === 'denied' && nativeApp() ? NATIVE_DENIED : PUSH_TEXT[state];
  return (
    <Tooltip content={text} side="bottom">
      <Button
        size="sm"
        variant={state === 'on' ? 'secondary' : 'ghost'}
        icon={state === 'on' ? <Smartphone /> : <BellOff />}
        aria-pressed={state === 'on'}
        aria-label={text}
        disabled={!can || busy}
        onClick={() => void toggle()}
      >
        {state === 'on' ? 'On this device' : can ? 'Turn on for this device' : 'Not on this device'}
      </Button>
    </Tooltip>
  );
}
