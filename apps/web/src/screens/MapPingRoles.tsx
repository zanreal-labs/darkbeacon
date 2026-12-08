'use client';

import { useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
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
import {
  AccountPicker,
  EvePicker,
  eveImage,
  type AccountOption,
  type EveOption,
} from '../components/pickers';
import { api, ApiError } from '../lib/api';
import { mapFcsKey, useMapFcs } from '../map/alerts/api';
import {
  Avatar,
  Button,
  Card,
  CardBody,
  CardFooter,
  CardHeader,
  Field,
  IconButton,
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
 * Who may ping the map (the megaphone, the bell's "Ping", a system's "Ping about this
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

const FC_KINDS: Array<{ value: MapFcSubjectKind; label: string }> = [
  { value: 'character', label: 'Character' },
  { value: 'account', label: 'Person' },
];

/**
 * The map's FCs, beside who may ping: characters or people its admins name. They may ping the
 * map whatever their role (unless pings are kept for admins only) and lead the pings they send.
 */
export function MapFcsCard({ map }: { map: MapDto }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const fcs = useMapFcs(map.id);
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
  const add = useMutation({
    mutationFn: (fc: AddMapFcRequest) =>
      api<MapFcDto>(buildPath(routes.notifications.addFc.path, { mapId: map.id }), {
        method: 'POST',
        json: fc,
      }),
    onSuccess: () => {
      setCharacter(null);
      setPerson(null);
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
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (picked) add.mutate(picked);
  };
  return (
    <Card>
      <CardHeader
        title="FCs"
        description="They may ping the map whatever their role, unless pings are for admins only, and lead the pings they send."
      />
      {(fcs.data ?? []).length > 0 && (
        <ul className={styles.list} aria-label="FCs">
          {fcs.data!.map((fc) => (
            <li key={`${fc.subjectKind}:${fc.subjectId}`} className={`${styles.item} ${styles.itemCenter}`}>
              <Avatar
                src={fc.subjectKind === 'character' ? eveImage('character', Number(fc.subjectId)) : undefined}
                name={fc.name}
                size={32}
              />
              <div className={styles.rowBody}>
                <div className={styles.rowTitle}>{fc.name}</div>
                <div className={styles.rowMeta}>
                  {fc.subjectKind === 'character' ? 'Character' : 'Person'}
                </div>
              </div>
              <div className={styles.rowActions}>
                <IconButton
                  size="sm"
                  label={`Remove ${fc.name} from the FCs`}
                  icon={<Trash2 />}
                  disabled={remove.isPending}
                  onClick={() => remove.mutate(fc)}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={submit}>
        <CardBody>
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
        </CardBody>
        <CardFooter>
          <Button type="submit" variant="primary" icon={<Plus />} loading={add.isPending} disabled={!picked}>
            Add FC
          </Button>
        </CardFooter>
      </form>
    </Card>
  );
}
