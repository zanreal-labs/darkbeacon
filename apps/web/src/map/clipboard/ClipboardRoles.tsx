'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { buildPath, routes, type MapDto, type MapRole } from '@darkbeacon/shared';
import { api, ApiError } from '../../lib/api';
import { SettingRow } from '../../screens/MapPingRoles';
import { Select, useToast } from '../../ui';
import styles from '../../screens/settings.module.css';

const ROLES: Array<{ value: MapRole; label: string }> = [
  { value: 'viewer', label: 'Viewers and up' },
  { value: 'member', label: 'Members and up' },
  { value: 'manager', label: 'Managers and up' },
  { value: 'admin', label: 'Admins only' },
];

/**
 * Who may copy systems off this map and paste systems onto it (Wanderer's copy and paste roles),
 * as two rows of the Roles list in Access. Pasting changes the map, so viewers never may.
 * Managers set it; it applies at once.
 */
export function ClipboardRoles({ map }: { map: MapDto }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const roles = map.settings.clipboard ?? { copy: 'viewer', paste: 'member' };
  const save = useMutation({
    mutationFn: (next: { copy: MapRole; paste: MapRole }) =>
      api<MapDto>(buildPath(routes.clipboard.setRoles.path, { mapId: map.id }), {
        method: 'PUT',
        json: next,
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
  return (
    <>
      <SettingRow label="Who can copy systems">
        <Select
          size="sm"
          className={styles.settingSelect}
          aria-label="Who can copy systems"
          value={roles.copy}
          disabled={save.isPending}
          onValueChange={(copy) => save.mutate({ ...roles, copy: copy as MapRole })}
          options={ROLES}
        />
      </SettingRow>
      <SettingRow label="Who can paste systems">
        <Select
          size="sm"
          className={styles.settingSelect}
          aria-label="Who can paste systems"
          value={roles.paste}
          disabled={save.isPending}
          onValueChange={(paste) => save.mutate({ ...roles, paste: paste as MapRole })}
          options={ROLES.filter((r) => r.value !== 'viewer')}
        />
      </SettingRow>
    </>
  );
}
