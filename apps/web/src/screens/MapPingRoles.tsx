'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { buildPath, routes, type MapDto, type PingRole, type PingRoles } from '@darkbeacon/shared';
import { api, ApiError } from '../lib/api';
import { Card, CardBody, CardHeader, Field, Select, useToast } from '../ui';
import styles from './settings.module.css';

const ROLES: Array<{ value: PingRole; label: string }> = [
  { value: 'member', label: 'Members and up' },
  { value: 'manager', label: 'Managers and up' },
  { value: 'admin', label: 'Admins only' },
];

const SAME = 'same';

/**
 * Who may ping the map (the megaphone, the bell's "Ping everyone…", a system's "Ping about this
 * system…", the API) and keep its presets, and who may send strategic pings. Admins set it; it
 * applies at once.
 */
export function MapPingRoles({ map }: { map: MapDto }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const roles: PingRoles = map.settings.pings ?? { send: 'member' };
  const save = useMutation({
    mutationFn: (pings: PingRoles) =>
      api<MapDto>(buildPath(routes.maps.update.path, { mapId: map.id }), {
        method: 'PATCH',
        json: { settings: { pings } },
      }),
    onSuccess: (next) => {
      queryClient.setQueryData(['map', next.slug], next);
      toast({ title: 'Saved', tone: 'success', duration: 2000 });
    },
    onError: (error) =>
      toast({
        title: 'Not saved',
        description: error instanceof ApiError ? error.message : 'Network error',
        tone: 'danger',
      }),
  });
  const set = (next: PingRoles) => {
    const { strategic, ...rest } = next;
    save.mutate(strategic && strategic !== next.send ? next : rest);
  };
  return (
    <Card>
      <CardHeader title="Pings" description="Who may ping everyone on the map and keep its ping presets." />
      <CardBody>
        <div className={styles.grid}>
          <Field label="Who can ping">
            <Select
              value={roles.send}
              disabled={save.isPending}
              onValueChange={(send) => set({ ...roles, send: send as PingRole })}
              options={ROLES}
            />
          </Field>
          <Field label="Who can send strategic pings">
            <Select
              value={roles.strategic ?? SAME}
              disabled={save.isPending}
              onValueChange={(v) =>
                set({ send: roles.send, ...(v === SAME ? {} : { strategic: v as PingRole }) })
              }
              options={[
                { value: SAME, label: 'Same as pings' },
                // Only stricter than who may ping at all.
                ...ROLES.slice(ROLES.findIndex((r) => r.value === roles.send) + 1),
              ]}
            />
          </Field>
        </div>
      </CardBody>
    </Card>
  );
}
