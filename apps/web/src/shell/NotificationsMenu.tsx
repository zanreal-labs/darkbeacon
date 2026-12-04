'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, BellOff, BellRing, Megaphone, Smartphone } from 'lucide-react';
import {
  buildPath,
  routes,
  type MapSummaryDto,
  type NotificationDto,
  type NotificationSeverity,
  type NotificationsDto,
} from '@darkbeacon/shared';
import { api, ApiError } from '../lib/api';
import { useCachedData } from '../lib/maps';
import { mapPermissions } from '../lib/roles';
import { mapsKey } from '../lib/session-keys';
import {
  Button,
  Field,
  IconButton,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Select,
  Textarea,
  Tooltip,
  useToast,
} from '../ui';
import shell from './AppShell.module.css';
import { pushState, turnPushOff, turnPushOn, type PushState } from '../lib/push';
import styles from './NotificationsMenu.module.css';

export const notificationsKey = ['notifications'] as const;
const POLL_MS = 60_000;

const SEVERITY: Array<{ value: NotificationSeverity; label: string }> = [
  { value: 'danger', label: 'Urgent: attack, hostiles' },
  { value: 'warning', label: 'Heads-up' },
  { value: 'info', label: 'Info' },
];

/** `5m`, `3h`, `2d` ago. */
function ago(at: number, now: number): string {
  const minutes = Math.max(0, Math.round((now - at) / 60_000));
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.round(hours / 24)}d`;
}

/** The map open at this path (`/m/<slug>`), when I may send it an alert. */
function useAlertableMap(): MapSummaryDto | null {
  const pathname = usePathname();
  const maps = useCachedData<MapSummaryDto[]>(mapsKey);
  const slug = /^\/m\/([^/]+)\/?$/.exec(pathname)?.[1];
  const map = slug ? maps?.find((m) => m.slug === decodeURIComponent(slug)) : undefined;
  return map && mapPermissions(map.role).edit ? map : null;
}

/**
 * The bell, under Help in the rail (in the top bar on phones): the notifications of the maps I may
 * see (alerts members sent, structures in trouble), this device's Web Push switch, and an alert
 * to the map open now.
 */
export function NotificationsMenu({ placement = 'rail' }: { placement?: 'rail' | 'topbar' }) {
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [composing, setComposing] = useState(false);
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
      setComposing(false);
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
            <PopoverTrigger className={shell.railLink} aria-label={label}>
              {icon}
            </PopoverTrigger>
          </Tooltip>
        ) : (
          <PopoverTrigger asChild>
            <IconButton label={label} icon={icon} tooltip={false} />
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
      >
        <header className={styles.head}>
          <h2>Notifications</h2>
          <PushSwitch />
        </header>
        {composing ? (
          <AlertForm onDone={() => setComposing(false)} />
        ) : (
          <>
            <NotificationList
              data={list.data}
              loading={list.isLoading}
              onNavigate={() => onOpenChange(false)}
            />
            <SendAlertButton onClick={() => setComposing(true)} />
          </>
        )}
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
  if (loading) return <p className={styles.empty}>Loading…</p>;
  if (!data || data.notifications.length === 0)
    return (
      <p className={styles.empty}>
        Nothing yet. Alerts from your maps and structures running low on fuel or under attack show here.
      </p>
    );
  return (
    <ul className={styles.list}>
      {data.notifications.map((n) => (
        <NotificationItem key={n.id} n={n} now={now} onNavigate={onNavigate} />
      ))}
    </ul>
  );
}

function NotificationItem({ n, now, onNavigate }: { n: NotificationDto; now: number; onNavigate(): void }) {
  const content = (
    <>
      <span className={styles.dot} data-severity={n.severity} aria-hidden />
      <span className={styles.text}>
        <span className={styles.title}>{n.title}</span>
        {n.body && <span className={styles.body}>{n.body}</span>}
        <span className={styles.meta}>
          {n.mapName}
          {n.author && ` · ${n.author}`}
          {' · '}
          <time dateTime={new Date(n.createdAt).toISOString()} title={new Date(n.createdAt).toLocaleString()}>
            {ago(n.createdAt, now)}
          </time>
        </span>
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
    </li>
  );
}

function SendAlertButton({ onClick }: { onClick(): void }) {
  const map = useAlertableMap();
  if (!map) return null;
  return (
    <footer className={styles.foot}>
      <Button variant="secondary" size="sm" icon={<Megaphone />} onClick={onClick}>
        Alert everyone on {map.name}
      </Button>
    </footer>
  );
}

function AlertForm({ onDone }: { onDone(): void }) {
  const map = useAlertableMap();
  const client = useQueryClient();
  const toast = useToast();
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [severity, setSeverity] = useState<NotificationSeverity>('danger');
  const send = useMutation({
    mutationFn: () =>
      api<NotificationDto>(buildPath(routes.notifications.send.path, { mapId: map!.id }), {
        method: 'POST',
        json: { title, body, severity },
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: notificationsKey });
      toast({ title: 'Alert sent', description: `Everyone on ${map!.name} gets it.`, tone: 'success' });
      onDone();
    },
    onError: (error) =>
      toast({
        title: 'Could not send the alert',
        description: error instanceof ApiError ? error.message : 'Network error',
        tone: 'danger',
      }),
  });
  if (!map) return null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (title.trim()) send.mutate();
  };
  return (
    <form className={styles.form} onSubmit={submit}>
      <p className={styles.formLead}>To everyone on {map.name}, in the bell and on their devices.</p>
      <Field label="What">
        <Input
          value={title}
          maxLength={80}
          placeholder="Hostiles in home, Loki fleet"
          autoFocus
          onChange={(e) => setTitle(e.target.value)}
        />
      </Field>
      <Field label="Details" optional>
        <Textarea value={body} maxLength={500} rows={3} onChange={(e) => setBody(e.target.value)} />
      </Field>
      <Field label="How urgent">
        <Select
          value={severity}
          onValueChange={(v) => setSeverity(v as NotificationSeverity)}
          options={SEVERITY}
          size="sm"
        />
      </Field>
      <div className={styles.actions}>
        <Button type="button" variant="ghost" size="sm" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" size="sm" variant="primary" disabled={!title.trim() || send.isPending}>
          Send alert
        </Button>
      </div>
    </form>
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
