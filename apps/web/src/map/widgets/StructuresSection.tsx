'use client';

import { useCallback, useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Building2, Pencil, Plus, UsersRound } from 'lucide-react';
import {
  buildPath,
  routes,
  STRUCTURE_STATUS_LABEL,
  TIMED_STRUCTURE_STATUSES,
  type PasteStructuresResult,
  type KnownStructureDto,
  type StructureDto,
} from '@darkbeacon/shared';
import { AccessPrompt } from '../../components/AccessPrompt';
import { EvePicker, type EveOption } from '../../components/pickers';
import { structureKindText, structureLabel, useKnownStructures } from '../../lib/known-structures';
import { api, ApiError } from '../../lib/api';
import type { MapPermissions } from '../../lib/roles';
import {
  Avatar,
  Button,
  corporationLogoUrl,
  Dialog,
  DialogClose,
  DialogContent,
  Field,
  IconButton,
  Skeleton,
  useToast,
} from '../../ui';
import { WidgetWindow } from './WidgetWindow';
import { ownerOf, StructureEditor, type StructureDraft } from './StructureEditor';
import { replacedByEve, StructureStatusLine } from './StructureStatus';
import { StructureFuelSheet } from './StructureFuelSheet';
import { useSystemList } from './useSystemList';
import { useStandings } from '../../lib/intel';
import { NodeHint } from '../NodeIntel';
import { OwnerTag } from '../OwnerTag';
import styles from './widgets.module.css';
import own from './records.module.css';

const byAdded = (a: StructureDto, b: StructureDto) => a.createdAt - b.createdAt || a.id.localeCompare(b.id);

/** Time left as `HH:MM:SS` (hours not capped), or `00:00:00` once it ran out. */
export function countdown(endsAt: number, now: number): string {
  const s = Math.max(0, Math.floor((endsAt - now) / 1000));
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
}

function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** Known space: systems below this id (wormhole systems start at 31 000 000). */
const WORMHOLE_IDS = 31_000_000;
const EMPTY_KNOWN: readonly KnownStructureDto[] = [];

/**
 * Sends d-scan rows of Upwell structures, or a structure's timer, for the selected system and
 * reports what changed in a toast. Called for whatever is pasted that `classifyPaste` reads as
 * structures; there is no paste field of its own.
 */
export function useStructurePaste(mapId: string, solarSystemId: number | null) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const submit = useCallback(
    async (text: string, to?: number) => {
      const target = to ?? solarSystemId;
      if (target === null || !text.trim() || busy) return;
      setBusy(true);
      try {
        const r = await api<PasteStructuresResult>(
          buildPath(routes.structures.paste.path, { mapId, solarSystemId: target }),
          { method: 'POST', json: { text } },
        );
        toast({
          title:
            r.added || r.updated
              ? [r.added && `${r.added} added`, r.updated && `${r.updated} timer set`]
                  .filter(Boolean)
                  .join(' / ')
              : 'Nothing new',
          description: r.skipped.length
            ? `${r.skipped.length} ${r.skipped.length === 1 ? 'line' : 'lines'} not understood (d-scan rows of Upwell structures, or a structure's timer)`
            : undefined,
          tone: r.added || r.updated ? 'success' : 'info',
        });
      } catch (error) {
        toast({
          title: 'Could not read the structures',
          description: error instanceof ApiError ? error.message : 'Network error',
          tone: 'danger',
        });
      } finally {
        setBusy(false);
      }
    },
    [mapId, solarSystemId, busy, toast],
  );
  return { busy, submit };
}

/**
 * Structures in the system: d-scan rows (one structure each) or a structure's timer (its
 * three lines) pasted anywhere on the map (Ctrl+V, see MapWidgets); type, name, owner, status and a live countdown in EVE time.
 * Double click (or the pencil) edits; Delete removes the selected one; one owner can be set for
 * all of them. In known space, the stations and structures EVE knows there follow (NPC stations,
 * public structures, those my characters may use), read-only.
 */
export function StructuresSection({
  mapId,
  solarSystemId,
  name,
  can,
}: {
  mapId: string;
  solarSystemId: number;
  name: string;
  can: MapPermissions;
}) {
  const toast = useToast();
  const now = useNow();
  const structures = useSystemList<StructureDto>({
    key: 'structures',
    path: buildPath(routes.structures.list.path, { mapId, solarSystemId }),
    mapId,
    solarSystemId,
    events: { upsert: ['structure.added', 'structure.updated'], remove: 'structure.removed' },
    order: byAdded,
  });
  const [editing, setEditing] = useState<StructureDto | 'new' | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [owners, setOwners] = useState(false);
  const noted = useMemo(() => structures.data ?? [], [structures.data]);
  // In a wormhole EVE lists only my corporations' structures (with their fuel and timers).
  const inEve = useKnownStructures([solarSystemId]);
  const ours = inEve.bySystem.get(solarSystemId) ?? EMPTY_KNOWN;
  // Noted structures EVE reads for their corporation show their fuel and timers to every member
  // of the map, in that corporation or not.
  const notedKey = noted.map((s) => `${s.name}|${s.owner?.id ?? ''}`).join(',');
  const onMap = useQuery({
    queryKey: ['maps', mapId, 'structures', solarSystemId, 'eve', notedKey],
    queryFn: ({ signal }) =>
      api<KnownStructureDto[]>(buildPath(routes.structures.inEve.path, { mapId, solarSystemId }), { signal }),
    enabled: noted.some((s) => s.owner?.id),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const known = useMemo(() => {
    const extra = (onMap.data ?? []).filter((s) => !ours.some((o) => o.id === s.id));
    return extra.length === 0 ? ours : [...ours, ...extra];
  }, [ours, onMap.data]);
  // A noted structure that EVE reports as one of ours (same name and owner) is shown as EVE's
  // reading, with fuel and timers, instead of the note.
  const list = useMemo(() => {
    const replaced = replacedByEve(noted, known, name);
    return replaced.size === 0 ? noted : noted.filter((s) => !replaced.has(s.id));
  }, [noted, known, name]);
  // The timer that runs out first, for the title bar.
  const next = list
    .filter((s) => TIMED_STRUCTURE_STATUSES.includes(s.status) && s.endsAt !== null && s.endsAt > now)
    .sort((a, b) => a.endsAt! - b.endsAt!)[0];

  const fail = (title: string) => (error: unknown) =>
    toast({
      title,
      description: error instanceof ApiError ? error.message : 'Network error',
      tone: 'danger',
    });

  const save = async (draft: StructureDraft) => {
    if (editing === 'new') {
      await api(buildPath(routes.structures.add.path, { mapId, solarSystemId }), {
        method: 'POST',
        json: draft,
      }).catch(fail('Could not add the structure'));
    } else if (editing) {
      const { typeId: _t, typeName: _n, ...patch } = draft;
      await api(buildPath(routes.structures.update.path, { mapId, structureId: editing.id }), {
        method: 'PATCH',
        json: patch,
      }).catch(fail('Could not save the structure'));
    }
  };

  const remove = (id: string) =>
    api(buildPath(routes.structures.remove.path, { mapId, structureId: id }), { method: 'DELETE' }).catch(
      fail('Could not remove the structure'),
    );

  const onKeyDown = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input, textarea')) return;
    if ((e.key === 'Delete' || e.key === 'Backspace') && selected && can.edit) {
      e.preventDefault();
      void remove(selected);
      setSelected(null);
    }
  };

  return (
    <WidgetWindow
      id="structures"
      title="Structures"
      count={structures.data ? list.length + known.length : undefined}
      summary={next ? `${STRUCTURE_STATUS_LABEL[next.status]} ${countdown(next.endsAt!, now)}` : undefined}
      alert={!!next}
      actions={
        can.edit && (
          <span className={own.headerActions}>
            {list.length > 1 && (
              <IconButton
                size="sm"
                label="One owner for all"
                tooltipSide="left"
                icon={<UsersRound />}
                onClick={() => setOwners(true)}
              />
            )}
            <IconButton
              size="sm"
              label="Add a structure"
              tooltipSide="left"
              icon={<Plus />}
              onClick={() => setEditing('new')}
            />
          </span>
        )
      }
    >
      <div className={own.structures} tabIndex={-1} onKeyDown={onKeyDown}>
        {structures.isLoading ? (
          <Skeleton height={14} width="70%" />
        ) : list.length === 0 ? (
          known.length === 0 &&
          !inEve.isLoading && (
            <p className={styles.empty}>
              <Building2 aria-hidden />
              No structures noted here.
            </p>
          )
        ) : (
          <table className={`${styles.table} ${own.structureTable}`}>
            <thead>
              <tr>
                <th scope="col">Type / name</th>
                <th scope="col">Owner</th>
                <th scope="col">Status</th>
                <th scope="col" className={styles.num}>
                  Timer
                </th>
                {can.edit && <th aria-label="Actions" />}
              </tr>
            </thead>
            <tbody>
              {list.map((s) => {
                const timed = TIMED_STRUCTURE_STATUSES.includes(s.status);
                return (
                  <tr
                    key={s.id}
                    data-selected={selected === s.id || undefined}
                    data-status={s.status}
                    onClick={() => setSelected((c) => (c === s.id ? null : s.id))}
                    onDoubleClick={() => can.edit && setEditing(s)}
                  >
                    <td>
                      <NodeHint text={[`${s.typeName}: ${s.name}`, s.notes].filter(Boolean).join('\n')}>
                        <span className={own.structureName}>
                          {s.typeId && (
                            <Avatar
                              src={`https://images.evetech.net/types/${s.typeId}/icon?size=32`}
                              name={s.typeName}
                              size={18}
                              shape="rounded"
                            />
                          )}
                          <span className={styles.ellipsis}>
                            {s.name}
                            {!s.typeId && <span className={own.structureType}> {s.typeName}</span>}
                          </span>
                        </span>
                      </NodeHint>
                    </td>
                    <td>
                      {s.owner ? (
                        <NodeHint text={s.owner.name}>
                          <span className={own.owner}>
                            {s.owner.id && (
                              <Avatar
                                src={corporationLogoUrl(s.owner.id, 32)}
                                name={s.owner.name}
                                size={16}
                                shape="rounded"
                              />
                            )}
                            <span className={styles.ellipsis}>
                              {s.owner.ticker ? `[${s.owner.ticker}]` : s.owner.name}
                            </span>
                          </span>
                        </NodeHint>
                      ) : (
                        <span className="subtle">—</span>
                      )}
                    </td>
                    <td className={own.status}>{STRUCTURE_STATUS_LABEL[s.status]}</td>
                    <td className={`${styles.num} ${styles.age}`}>
                      {timed &&
                        (s.endsAt ? (
                          <NodeHint
                            text={`${new Date(s.endsAt).toISOString().slice(0, 16).replace('T', ' ')} EVE`}
                          >
                            <span className={own.timer} data-over={s.endsAt <= now || undefined}>
                              {countdown(s.endsAt, now)}
                            </span>
                          </NodeHint>
                        ) : (
                          can.edit && (
                            <Button size="sm" onClick={() => setEditing(s)}>
                              Set timer
                            </Button>
                          )
                        ))}
                    </td>
                    {can.edit && (
                      <td className={styles.actionCell}>
                        <IconButton
                          size="sm"
                          tooltip={false}
                          className={styles.rowRemove}
                          label={`Edit ${s.name}`}
                          icon={<Pencil />}
                          onClick={() => setEditing(s)}
                        />
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {known.length > 0 && <KnownStructures structures={known} systemName={name} />}
        {inEve.access === 'scope' && solarSystemId < WORMHOLE_IDS && (
          // EVE only tells which citadels stand here to a character that granted the access.
          <AccessPrompt extra="structures">
            Public citadels (Keepstars, Fortizars) and the ones you may use show here with Citadels access.
          </AccessPrompt>
        )}
      </div>
      {editing && (
        <StructureEditor
          structure={editing === 'new' ? null : editing}
          onSave={save}
          onRemove={editing === 'new' ? undefined : () => remove(editing.id)}
          onClose={() => setEditing(null)}
        />
      )}
      {owners && (
        <OwnersDialog
          structures={list}
          onClose={() => setOwners(false)}
          onSave={(owner) =>
            api(buildPath(routes.structures.setOwners.path, { mapId, solarSystemId }), {
              method: 'PUT',
              json: { owner: ownerOf(owner) },
            }).catch(fail('Could not set the owner'))
          }
        />
      )}
    </WidgetWindow>
  );
}

function OwnersDialog({
  structures,
  onSave,
  onClose,
}: {
  structures: StructureDto[];
  onSave(owner: EveOption | null): Promise<unknown>;
  onClose(): void;
}) {
  const [owner, setOwner] = useState<EveOption | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        title="One owner for all structures"
        description="Sets the owner of every structure noted in this system."
        width={420}
        footer={
          <>
            <DialogClose asChild>
              <Button variant="ghost">Cancel</Button>
            </DialogClose>
            <Button
              variant="primary"
              loading={busy}
              onClick={() => {
                setBusy(true);
                void onSave(owner).finally(() => {
                  setBusy(false);
                  onClose();
                });
              }}
            >
              Save
            </Button>
          </>
        }
      >
        <ul className={own.ownerList}>
          {structures.map((s) => (
            <li key={s.id}>
              {s.typeName}, {s.name}
            </li>
          ))}
        </ul>
        <Field label="Owner">
          <EvePicker category="corporation" value={owner} onChange={setOwner} />
        </Field>
      </DialogContent>
    </Dialog>
  );
}

const SOURCE_LABEL: Record<KnownStructureDto['source'], string> = {
  npc: 'NPC station',
  public: 'Public',
  access: 'You have access',
};

/** Where a row comes from, with "your corporation's" for one whose fuel and state are read. */
const sourceLabel = (s: KnownStructureDto) =>
  s.status ? 'Fuel and state read from EVE for its corporation' : SOURCE_LABEL[s.source];

/** What EVE says is in the system: read-only, owner by ticker, where the row comes from on hover. */
function KnownStructures({
  structures,
  systemName,
}: {
  structures: readonly KnownStructureDto[];
  systemName: string;
}) {
  const standings = useStandings();
  const now = useNow();
  const [opened, setOpened] = useState<number | null>(null);
  const sheet = structures.find((s) => s.id === opened && s.status);
  const open = (s: KnownStructureDto) => s.status && setOpened(s.id);
  return (
    <>
      {sheet?.status && (
        <StructureFuelSheet
          structure={{ ...sheet, status: sheet.status }}
          title={structureLabel(sheet, systemName)}
          open
          onOpenChange={(o) => !o && setOpened(null)}
        />
      )}
      <table className={`${styles.table} ${own.structureTable} ${own.knownTable}`}>
        <thead>
          <tr>
            <th scope="col">In EVE</th>
            <th scope="col" className={own.ownerHead}>
              Owner
            </th>
          </tr>
        </thead>
        <tbody>
          {structures.map((s) => (
            <tr
              key={s.id}
              data-source={s.source}
              {...(s.status
                ? {
                    'data-opens': true,
                    tabIndex: 0,
                    'aria-label': `${structureLabel(s, systemName)}: fuel and details`,
                    onClick: () => open(s),
                    onKeyDown: (e: KeyboardEvent) => {
                      if (e.key !== 'Enter' && e.key !== ' ') return;
                      e.preventDefault();
                      open(s);
                    },
                  }
                : {})}
            >
              <td>
                <NodeHint text={[s.typeName, s.name, sourceLabel(s)].filter(Boolean).join('\n')}>
                  <span className={own.structureName}>
                    {s.typeId ? (
                      <Avatar
                        src={`https://images.evetech.net/types/${s.typeId}/icon?size=32`}
                        name={s.typeName ?? s.name}
                        size={18}
                        shape="rounded"
                      />
                    ) : (
                      <Building2 aria-hidden className={own.stationIcon} />
                    )}
                    {structureKindText(s) && <b className={own.structureKind}>{structureKindText(s)}</b>}
                    <span className={styles.ellipsis}>{structureLabel(s, systemName)}</span>
                  </span>
                </NodeHint>
                {s.status && <StructureStatusLine status={s.status} now={now} />}
              </td>
              <td className={own.ownerCell}>
                {s.owner ? (
                  <span className={own.owner}>
                    <Avatar
                      src={corporationLogoUrl(s.owner.id, 32)}
                      name={s.owner.name ?? ''}
                      size={16}
                      shape="rounded"
                    />
                    <OwnerTag owner={s.owner} standings={standings} className={styles.ellipsis} />
                  </span>
                ) : (
                  <span className="subtle">NPC</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
