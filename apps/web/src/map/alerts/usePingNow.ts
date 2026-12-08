'use client';

import { useQueryClient } from '@tanstack/react-query';
import { buildPath, routes, type NotificationDto, type SendAlertRequest } from '@darkbeacon/shared';
import { api, ApiError } from '../../lib/api';
import { useToast } from '../../ui';
import { forgetAlert, useSendAlert } from './api';

/** How long the toast that offers Undo stays (the server allows a little longer, `PING_UNDO_MS`). */
export const UNDO_TOAST_MS = 5_000;

const message = (e: unknown) => (e instanceof ApiError ? e.message : 'Network error, try again');

/**
 * Sends a ping at once and says so in a toast with Undo for 5 seconds, which takes it back for
 * everyone. A strategic one is said in red: "Strategic ping sent to everyone".
 */
export function usePingNow(mapId: string) {
  const toast = useToast();
  const client = useQueryClient();
  const send = useSendAlert(mapId);
  // A plain request, not a mutation of this hook: the dialog that sent the ping is gone by the time
  // its toast's Undo is pressed.
  const undo = (sent: NotificationDto) =>
    api<void>(buildPath(routes.notifications.retract.path, { mapId, notificationId: sent.id }), {
      method: 'DELETE',
    }).then(
      () => {
        forgetAlert(client, sent.id);
        toast({ title: 'Ping taken back', description: sent.title, tone: 'info' });
      },
      (e: unknown) =>
        toast({ title: 'Could not take the ping back', description: message(e), tone: 'danger' }),
    );
  return {
    pending: send.isPending,
    send(alert: SendAlertRequest, handlers: { onSent?(): void; onError?(message: string): void } = {}) {
      send.mutate(alert, {
        onSuccess: (sent) => {
          const strategic = alert.level === 'strategic';
          toast({
            title: strategic ? 'Strategic ping sent to everyone' : `Ping sent: ${alert.title}`,
            ...(strategic ? { description: alert.title } : {}),
            tone: strategic ? 'danger' : 'success',
            strong: strategic,
            duration: UNDO_TOAST_MS,
            action: { label: 'Undo', onClick: () => void undo(sent) },
          });
          handlers.onSent?.();
        },
        onError: (e) => handlers.onError?.(message(e)),
      });
    },
  };
}
