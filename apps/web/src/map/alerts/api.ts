'use client';

import { useCallback } from 'react';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import {
  buildPath,
  isMapFc,
  routes,
  type MapFcDto,
  type MeDto,
  type AlertPresetDto,
  type NotificationDto,
  type NotificationsDto,
  type SaveAlertPresetInput,
  type SendAlertRequest,
  type TypedEvent,
} from '@darkbeacon/shared';
import { api, ApiError } from '../../lib/api';
import { useStream } from '../../lib/RealtimeProvider';
import { closePing, useToast } from '../../ui';
import { useCachedData } from '../../lib/maps';
import { meKey } from '../../lib/session-keys';

export const alertPresetsKey = (mapId: string) => ['alert-presets', mapId] as const;
/** The bell's list (`NotificationsMenu`), refreshed after an alert goes out. */
export const notificationsKey = ['notifications'] as const;

/** The map's ping presets; only those who may alert the map ask for them. */
export function useAlertPresets(mapId: string, enabled = true) {
  return useQuery({
    queryKey: alertPresetsKey(mapId),
    queryFn: () => api<AlertPresetDto[]>(buildPath(routes.notifications.presets.path, { mapId })),
    staleTime: 60_000,
    retry: false,
    enabled,
  });
}

/** Adding, changing and removing presets; the list is updated from what the server answers. */
export function useAlertPresetCommands(mapId: string) {
  const client = useQueryClient();
  const set = useCallback(
    (update: (list: AlertPresetDto[]) => AlertPresetDto[]) =>
      client.setQueryData<AlertPresetDto[]>(alertPresetsKey(mapId), (list = []) => update(list)),
    [client, mapId],
  );
  const create = useCallback(
    async (preset: SaveAlertPresetInput) => {
      const saved = await api<AlertPresetDto>(buildPath(routes.notifications.createPreset.path, { mapId }), {
        method: 'POST',
        json: preset,
      });
      set((list) => [...list, saved]);
      return saved;
    },
    [mapId, set],
  );
  const update = useCallback(
    async (presetId: string, preset: SaveAlertPresetInput) => {
      const saved = await api<AlertPresetDto>(
        buildPath(routes.notifications.updatePreset.path, { mapId, presetId }),
        { method: 'PUT', json: preset },
      );
      set((list) => list.map((p) => (p.id === presetId ? saved : p)));
      return saved;
    },
    [mapId, set],
  );
  const remove = useCallback(
    async (presetId: string) => {
      await api(buildPath(routes.notifications.removePreset.path, { mapId, presetId }), { method: 'DELETE' });
      set((list) => list.filter((p) => p.id !== presetId));
    },
    [mapId, set],
  );
  return { create, update, remove };
}

/** Sends an alert to everyone on the map: the one way alerts go out, presets or written. */
export function useSendAlert(mapId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (alert: SendAlertRequest) =>
      api<NotificationDto>(buildPath(routes.notifications.send.path, { mapId }), {
        method: 'POST',
        json: alert,
      }),
    onSuccess: () => void client.invalidateQueries({ queryKey: notificationsKey }),
  });
}

/** Drops a notification from the bell's list (and so from the strategic pings open on the map). */
export function forgetAlert(client: QueryClient, notificationId: string): void {
  client.setQueryData<NotificationsDto>(notificationsKey, (data) => {
    if (!data) return data;
    const gone = data.notifications.find((n) => n.id === notificationId);
    if (!gone) return data;
    return {
      unread: Math.max(0, data.unread - (gone.unread ? 1 : 0)),
      notifications: data.notifications.filter((n) => n.id !== notificationId),
    };
  });
}

/**
 * Acknowledges a notification (a ping's Acknowledge, the bell's X): out of my bell, off the map
 * and out of the unread count at once, here and, through the server, on every tab and device.
 */
export function useAcknowledge(): (id: string) => void {
  const client = useQueryClient();
  const toast = useToast();
  return (id: string) => {
    const before = client.getQueryData<NotificationsDto>(notificationsKey);
    // Off the map (its card in the pings toaster) and out of the bell at once.
    closePing(id);
    forgetAlert(client, id);
    api<void>(routes.notifications.dismiss.path, { method: 'POST', json: { ids: [id] } }).catch(
      (e: unknown) => {
        if (before) client.setQueryData(notificationsKey, before);
        toast({
          title: 'Could not change the list',
          description: e instanceof ApiError ? e.message : 'Network error',
          tone: 'danger',
        });
      },
    );
  };
}

/**
 * My bell on my other tabs and devices: what was acknowledged or cleared there leaves here at once
 * (`bell.changed` on my own `bell:<accountId>` stream); what was put back comes back.
 */
export function useBellSync(accountId: string | null | undefined): void {
  const client = useQueryClient();
  useStream(accountId ? `bell:${accountId}` : null, (message) => {
    if (message.op !== 'event') return;
    const event = message.event as TypedEvent;
    if (event.type !== 'bell.changed') return;
    const change = event.data as { dismissed?: string[]; restored?: string[] };
    for (const id of change.dismissed ?? []) forgetAlert(client, id);
    if (change.restored?.length) void client.invalidateQueries({ queryKey: notificationsKey });
  });
}

/** Opens the map's alert composer from anywhere on the page (the bell, a system's menu). */
export const OPEN_ALERT_EVENT = 'dbk:alert-map';

/** What opens the composer: the system it is about, and a message of one's own to start from. */
export interface AlertComposerRequest {
  /** The system it is about (a system's or a signature's "Ping"). */
  solarSystemId?: number;
  /** Opens "Custom message" with these filled in (a signature's ping). */
  message?: { title: string; body?: string };
  /** Where the focus goes back when it closes, when what opened it is gone by then (the bell). */
  returnFocus?: HTMLElement | null;
}
export type OpenAlertDetail = AlertComposerRequest;

export function openAlertComposer(detail: AlertComposerRequest = {}): void {
  window.dispatchEvent(new CustomEvent(OPEN_ALERT_EVENT, { detail }));
}

/** Centres a map on one of its systems from outside it (the bell's Formup of a ping). */
export const CENTRE_SYSTEM_EVENT = 'dbk:centre-system';

export function centreSystem(detail: { mapId: string; solarSystemId: number }): void {
  window.dispatchEvent(new CustomEvent(CENTRE_SYSTEM_EVENT, { detail }));
}

export const mapFcsKey = (mapId: string) => ['map-fcs', mapId] as const;

/** The map's FCs (everyone on the map sees them). */
export function useMapFcs(mapId: string | null | undefined) {
  return useQuery({
    queryKey: mapFcsKey(mapId ?? ''),
    queryFn: () => api<MapFcDto[]>(buildPath(routes.notifications.fcs.path, { mapId: mapId! })),
    enabled: !!mapId,
    staleTime: 60_000,
    retry: false,
  });
}

/** True when I am an FC of the map: my account, or one of my characters. */
export function useIsFc(mapId: string | null | undefined): boolean {
  const fcs = useMapFcs(mapId);
  const me = useCachedData<MeDto | null>(meKey);
  if (!me || !fcs.data || fcs.data.length === 0) return false;
  return isMapFc(fcs.data, { accountId: me.account.id, characterIds: me.characters.map((c) => c.id) });
}
