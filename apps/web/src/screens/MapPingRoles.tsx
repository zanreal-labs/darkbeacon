'use client';

import { useState, type ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import {
  buildPath,
  routes,
  type AddMapFcRequest,
  type MapDto,
  type MapFcDto,
  type MapFcSubjectKind,
  type PingRole,
  type PingRoles,
} from '@darkbeacon/shared';
import { AccountPicker, EvePicker, type AccountOption, type EveOption } from '../components/pickers';
import { api, ApiError } from '../lib/api';
import { mapFcsKey, useMapFcs } from '../map/alerts/api';
import {
  Avatar,
  Button,
  characterPortraitUrl,
  Dialog,
  DialogClose,
  DialogContent,
  Field,
  Select,
  useToast,
} from '../ui';
import styles from './settings.module.css';

const ROLES: Array<{ value: PingRole; label: string }> = [
  { value: 'member', label: 'Members and up' },
  { value: 'manager', label: 'Managers and up' },
  { value: 'fc', label: 'FCs and admins' },
  { value: 'admin', label: 'Admins only' },
];

const SAME = 'same';

/**
 * One setting in a card's list: its label on the left, the control on the right. The map
 * settings search finds it by `label`.
 */
export function SettingRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <li className={`${styles.item} ${styles.itemCenter} ${styles.settingRow}`} data-setting={label}>
      <div className={styles.rowBody}>
        <div className={styles.rowTitle}>{label}</div>
      </div>
      <div className={styles.rowActions}>{children}</div>
    </li>
  );
}

/**
 * Who may ping the map (the megaphone, the bell's "Ping", a system's or a signature's "Ping",
 * the API) and keep its presets, and who may send strategic pings, as two rows of the Roles
 * list. Admins set it; it applies at once.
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
    <>
      <SettingRow label="Who can ping">
        <Select
          className={styles.settingSelect}
          aria-label="Who can ping"
          value={roles.send}
          disabled={save.isPending}
          onValueChange={(send) => set({ ...roles, send: send as PingRole })}
          options={ROLES}
        />
      </SettingRow>
      <SettingRow label="Who can send strategic pings">
        <Select
          className={styles.settingSelect}
          aria-label="Who can send strategic pings"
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
      </SettingRow>
    </>
  );
}

const FC_KINDS: Array<{ value: MapFcSubjectKind; label: string }> = [
  { value: 'character', label: 'Character' },
  { value: 'account', label: 'Person' },
];

/**
 * The map's FCs, a row of the Roles list under who may ping: characters or people its admins
 * name. Those who are at least members may ping the map whatever is chosen (unless pings are
 * kept for admins only) and lead the pings they send; an FC who only views the map pings nothing.
 */
export function MapFcsRow({ map }: { map: MapDto }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const fcs = useMapFcs(map.id);
  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState<MapFcSubjectKind>('character');
  const [character, setCharacter] = useState<EveOption | null>(null);
  const [person, setPerson] = useState<AccountOption | null>(null);
  const failed = (error: unknown) =>
    toast({
      title: 'Not saved',
      description: error instanceof ApiError ? error.message : 'Network error',
      tone: 'danger',
    });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: mapFcsKey(map.id) });
  const close = () => {
    setAdding(false);
    setCharacter(null);
    setPerson(null);
  };
  const add = useMutation({
    mutationFn: (fc: AddMapFcRequest) =>
      api<MapFcDto>(buildPath(routes.notifications.addFc.path, { mapId: map.id }), {
        method: 'POST',
        json: fc,
      }),
    onSuccess: () => {
      close();
      refresh();
    },
    onError: failed,
  });
  const remove = useMutation({
    mutationFn: (fc: MapFcDto) =>
      api<void>(
        buildPath(routes.notifications.removeFc.path, {
          mapId: map.id,
          subjectKind: fc.subjectKind,
          subjectId: fc.subjectId,
        }),
        { method: 'DELETE' },
      ),
    onSuccess: refresh,
    onError: failed,
  });
  const picked: AddMapFcRequest | null =
    kind === 'character' && character
      ? { subjectKind: 'character', subjectId: String(character.entity.id), name: character.entity.name }
      : kind === 'account' && person
        ? { subjectKind: 'account', subjectId: person.account.id, name: person.account.name }
        : null;
  const list = fcs.data ?? [];
  return (
    <li className={`${styles.item} ${styles.itemCenter} ${styles.settingRow}`} data-setting="FCs">
      <div className={styles.rowBody}>
        <div className={styles.rowTitle}>FCs</div>
        {list.length > 0 && (
          <ul className={styles.chips} aria-label="FCs">
            {list.map((fc) => (
              <li key={`${fc.subjectKind}:${fc.subjectId}`} className={`${styles.chip} ${styles.chipAvatar}`}>
                <Avatar
                  src={
                    fc.subjectKind === 'character'
                      ? characterPortraitUrl(Number(fc.subjectId), 64)
                      : undefined
                  }
                  name={fc.name}
                  size={20}
                />
                {fc.name}
                <button
                  type="button"
                  className={styles.chipRemove}
                  aria-label={`Remove ${fc.name} from the FCs`}
                  disabled={remove.isPending}
                  onClick={() => remove.mutate(fc)}
                >
                  <X />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className={styles.rowActions}>
        <Button size="sm" icon={<Plus />} onClick={() => setAdding(true)}>
          Add FC
        </Button>
      </div>
      <Dialog open={adding} onOpenChange={(open) => !open && close()}>
        <DialogContent
          title="Add an FC"
          description="If they are members of the map, they may ping it unless pings are for admins only, and lead the pings they send."
          width={480}
          footer={
            <>
              <DialogClose asChild>
                <Button variant="ghost">Cancel</Button>
              </DialogClose>
              <Button
                variant="primary"
                icon={<Plus />}
                loading={add.isPending}
                disabled={!picked}
                onClick={() => picked && add.mutate(picked)}
              >
                Add FC
              </Button>
            </>
          }
        >
          <div className={styles.grid}>
            <Field label="Add">
              <Select value={kind} onValueChange={(k) => setKind(k as MapFcSubjectKind)} options={FC_KINDS} />
            </Field>
            {kind === 'character' ? (
              <Field label="Character">
                <EvePicker category="character" value={character} onChange={setCharacter} />
              </Field>
            ) : (
              <Field label="Person">
                <AccountPicker value={person} onChange={setPerson} />
              </Field>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </li>
  );
}
