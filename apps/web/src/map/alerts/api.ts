'use client';

import { useCallback } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  buildPath,
  routes,
  type AlertPresetDto,
  type NotificationDto,
  type SaveAlertPresetInput,
  type SendAlertRequest,
} from '@darkbeacon/shared';
import { api } from '../../lib/api';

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

/** Opens the map's alert composer from anywhere on the page (the bell, a system's menu). */
export const OPEN_ALERT_EVENT = 'dbk:alert-map';

/** What opens the composer: the system it is about, and a message of one's own to start from. */
export interface AlertComposerRequest {
  /** The system it is about (a system's or a signature's "Ping about this…"). */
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
