'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { buildPath, routes, type NotificationDto, type SendAlertRequest } from '@darkbeacon/shared';
import { api, ApiError } from '../../lib/api';
import { useToast } from '../../ui';
import { forgetAlert, useSendAlert } from './api';

/** How long the toast that offers Undo stays (the server allows a little longer, `PING_UNDO_MS`). */
export const UNDO_TOAST_MS = 5_000;
/** How long a strategic ping's own card offers its sender Undo (inside the server's 10 s). */
export const UNDO_WINDOW_MS = 8_000;

const message = (e: unknown) => (e instanceof ApiError ? e.message : 'Network error, try again');

/** Pings sent from this tab, by id, with when: their cards offer Undo for a few seconds. */
const sentHere = new Map<string, number>();

const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/**
 * A ping just sent from this tab: its card offers its sender Undo. Its card may be on screen
 * already (the map's stream can be quicker than the answer to the send), so it is told.
 */
export function rememberSent(id: string, at = Date.now()): void {
  sentHere.set(id, at);
  listeners.forEach((listener) => listener());
}

/** Takes a ping back for everyone, saying only when it could not. */
function useRetract(mapId: string) {
  const toast = useToast();
  const client = useQueryClient();
  // A plain request, not a mutation of this hook: the dialog that sent the ping is gone by the time
  // its Undo is pressed.
  return (sent: Pick<NotificationDto, 'id' | 'title'>, said = false) =>
    api<void>(buildPath(routes.notifications.retract.path, { mapId, notificationId: sent.id }), {
      method: 'DELETE',
    }).then(
      () => {
        sentHere.delete(sent.id);
        listeners.forEach((listener) => listener());
        forgetAlert(client, sent.id);
        if (said) toast({ title: 'Ping taken back', description: sent.title, tone: 'info' });
      },
      (e: unknown) =>
        toast({ title: 'Could not take the ping back', description: message(e), tone: 'danger' }),
    );
}

/**
 * Undo on a ping's own card (a strategic ping, on the map and in the bell): for its sender, in
 * this tab, for `UNDO_WINDOW_MS` after it went out; null otherwise.
 */
export function useCardUndo(mapId: string, ping: Pick<NotificationDto, 'id' | 'title'>): (() => void) | null {
  const retract = useRetract(mapId);
  const at = useSyncExternalStore(
    subscribe,
    () => sentHere.get(ping.id),
    () => undefined,
  );
  const [now, setNow] = useState(() => Date.now());
  const open = at !== undefined && now - at < UNDO_WINDOW_MS;
  useEffect(() => {
    if (at === undefined) return;
    const left = at + UNDO_WINDOW_MS - Date.now();
    if (left <= 0) return;
    const timer = setTimeout(() => setNow(Date.now()), left + 20);
    return () => clearTimeout(timer);
  }, [at]);
  return open ? () => void retract(ping) : null;
}

/**
 * Sends a ping at once. A peacetime one is said in a toast with Undo for 5 seconds; a strategic
 * one says nothing more, as its own card opens on the map with Undo in it for its sender.
 */
export function usePingNow(mapId: string) {
  const toast = useToast();
  const send = useSendAlert(mapId);
  const retract = useRetract(mapId);
  return {
    pending: send.isPending,
    send(alert: SendAlertRequest, handlers: { onSent?(): void; onError?(message: string): void } = {}) {
      send.mutate(alert, {
        onSuccess: (sent) => {
          rememberSent(sent.id);
          if (alert.level !== 'strategic')
            toast({
              title: `Ping sent: ${alert.title}`,
              tone: 'success',
              duration: UNDO_TOAST_MS,
              action: { label: 'Undo', onClick: () => void retract(sent, true) },
            });
          handlers.onSent?.();
        },
        onError: (e) => handlers.onError?.(message(e)),
      });
    },
  };
}
