'use client';

import { useId, useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2, X } from 'lucide-react';
import {
  SITE_CHECK_GROUP_LABEL,
  SITE_CHECK_MAX_JUMPS,
  SITE_CHECK_NAME_MAX,
  SITE_ALERTS_MAX,
  SITE_CHECKS_MAX,
  SiteCheckGroup,
  buildPath,
  normalizeSiteCheck,
  routes,
  type MapDto,
  type MapSystemDto,
  type SignatureDto,
  type SiteCheckDto,
  type UniverseSystemDto,
} from '@darkbeacon/shared';
import {
  Button,
  ConfirmDialog,
  Dialog,
  DialogContent,
  Field,
  IconButton,
  Input,
  Select,
  SkeletonRows,
  useToast,
} from '../../ui';
import { api, ApiError } from '../../lib/api';
import type { MapState } from '../mapState';
import { systemDisplayName } from '../SystemNode';
import { checkTitle, matchesCheck, type CheckResult } from './compute';
import type { SiteChecksState } from './useSiteChecks';
import styles from './checks.module.css';

/** The categories a quick add offers, each within `QUICK_JUMPS` of home: one tap, no form. */
export const QUICK_GROUPS: readonly SiteCheckGroup[] = ['gas', 'relic', 'data', 'combat'];
export const QUICK_JUMPS = 3;

/**
 * Jumps as typed: digits only, 0 (home only) up to `SITE_CHECK_MAX_JUMPS` (more is read as the
 * most); null for nothing typed.
 */
export function parseJumps(text: string): number | null {
  const digits = text.trim();
  if (!/^\d{1,3}$/.test(digits)) return null;
  return Math.min(Number(digits), SITE_CHECK_MAX_JUMPS);
}

/** A free id among the pilot's checks. */
function freeId(existing: readonly SiteCheckDto[]): string {
  let id = newId();
  while (existing.some((c) => c.id === id)) id = newId();
  return id;
}

/** "gas site", "relic sites", "site": what a check's category counts, in running text. */
function sitesWord(group: SiteCheckDto['group'], count = 1): string {
  const site = count === 1 ? 'site' : 'sites';
  return group ? `${SITE_CHECK_GROUP_LABEL[group].toLowerCase()} ${site}` : site;
}

const newId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID().slice(0, 8)
    : Math.random().toString(36).slice(2, 10);

interface Props {
  checks: SiteChecksState;
  state: Pick<MapState, 'systems' | 'signatures'>;
  universe: ReadonlyMap<number, UniverseSystemDto>;
  /** The map's systems and connections arrived. */
  loaded: boolean;
  /** The map, for its site alerts (everyone's); absent: only the viewer's own checks. */
  map?: MapDto;
  /** The viewer is an admin of the map: they keep its site alerts. */
  canAdmin?: boolean;
}

/**
 * Site alerts, in one dialog (the map's toolbar, its right-click menu, a signature's "Tracked"):
 * first the viewer's own checks (where they count from, each as one line, "Gas within 3 jumps",
 * with how many sites answer it, its editor, one-tap adds), shown on the map as the Sites tag on
 * the systems that have them; then the map's site alerts, which tell everyone on the map (the bell,
 * Discord) when such a site is scanned, kept by its admins.
 */
export function ChecksDialog({ checks, state, universe, loaded, map, canAdmin = false }: Props) {
  const [editing, setEditing] = useState<string | null>(null);
  const full = checks.checks.length >= SITE_CHECKS_MAX;
  const ready = checks.settled && loaded;
  return (
    <Dialog
      open={checks.open}
      onOpenChange={(open) => {
        if (!open) setEditing(null);
        checks.setOpen(open);
      }}
    >
      <DialogContent
        title="Site alerts"
        width={420}
        sheetOnPhone
        footer={
          ready &&
          !full &&
          checks.checks.length > 0 &&
          !checks.adding && (
            <Button
              size="sm"
              icon={<Plus />}
              onClick={() => {
                setEditing(null);
                checks.add();
              }}
            >
              Add a check
            </Button>
          )
        }
      >
        {!ready ? (
          <SkeletonRows count={3} avatar={false} />
        ) : checks.checks.length === 0 && !checks.adding ? (
          <div className={styles.body}>
            <div className={styles.empty}>
              <p className={styles.muted}>Nothing you track yet.</p>
              <Button size="sm" variant="ghost" icon={<Plus />} onClick={checks.add}>
                Track sites
              </Button>
            </div>
            <QuickAdds checks={checks} />
          </div>
        ) : (
          <div className={styles.body}>
            <HomeLine checks={checks} state={state} universe={universe} />
            {checks.adding && (
              <CheckEditor
                existing={checks.checks}
                signatures={state.signatures}
                onCancel={checks.stopAdding}
                onSave={async (check) => {
                  await checks.save([...checks.checks, check]);
                  checks.stopAdding();
                }}
              />
            )}
            {checks.results.map((result) =>
              editing === result.check.id ? (
                <CheckEditor
                  key={result.check.id}
                  check={result.check}
                  existing={checks.checks}
                  signatures={state.signatures}
                  onCancel={() => setEditing(null)}
                  onSave={async (check) => {
                    await checks.save(checks.checks.map((c) => (c.id === check.id ? check : c)));
                    setEditing(null);
                  }}
                  onRemove={async () => {
                    await checks.save(checks.checks.filter((c) => c.id !== result.check.id));
                    setEditing(null);
                  }}
                />
              ) : (
                <CheckBlock
                  key={result.check.id}
                  result={result}
                  checks={checks}
                  onEdit={() => {
                    checks.stopAdding();
                    setEditing(result.check.id);
                  }}
                />
              ),
            )}
            {!checks.adding && <QuickAdds checks={checks} />}
          </div>
        )}
        {ready && map && <MapSiteAlerts map={map} canAdmin={canAdmin} />}
      </DialogContent>
    </Dialog>
  );
}

/**
 * One tap adds a check of a category within `QUICK_JUMPS` of home ("+ Gas"), for each category
 * the pilot does not count yet (in the empty dialog, else after the checks); the jumps can then be
 * changed in the check's editor.
 */
function QuickAdds({ checks }: { checks: SiteChecksState }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const tracked = new Set(checks.checks.flatMap((c) => (c.group && c.name === null ? [c.group] : [])));
  const offered = QUICK_GROUPS.filter((g) => !tracked.has(g));
  if (offered.length === 0 || checks.checks.length >= SITE_CHECKS_MAX) return null;
  const add = async (group: SiteCheckGroup) => {
    // One at a time: each save sends the whole list.
    setBusy(true);
    try {
      await checks.save([
        ...checks.checks,
        { id: freeId(checks.checks), group, name: null, maxJumps: QUICK_JUMPS },
      ]);
    } catch {
      toast({ title: 'The check was not saved', tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={styles.quick} role="group" aria-label="Quick add">
      {offered.map((group) => (
        <Button
          key={group}
          size="sm"
          variant="secondary"
          icon={<Plus />}
          disabled={busy}
          aria-label={`Track ${SITE_CHECK_GROUP_LABEL[group].toLowerCase()} within ${QUICK_JUMPS} jumps`}
          onClick={() => void add(group)}
        >
          {SITE_CHECK_GROUP_LABEL[group]}
        </Button>
      ))}
    </div>
  );
}

/** Where the checks count from: the map's home unless the viewer picked another system on the map. */
function HomeLine({
  checks,
  state,
  universe,
}: {
  checks: SiteChecksState;
  state: Pick<MapState, 'systems'>;
  universe: ReadonlyMap<number, UniverseSystemDto>;
}) {
  const toast = useToast();
  const name = (s: MapSystemDto) => {
    const shown = systemDisplayName(s, universe.get(s.solarSystemId));
    const real = universe.get(s.solarSystemId)?.name;
    return real && real !== shown ? `${shown} (${real})` : shown;
  };
  const mapHome = checks.mapHome !== null ? state.systems.get(checks.mapHome) : undefined;
  const options = useMemo(
    () => [
      {
        // One short line: "From Whatever Bay (Home)".
        value: 'map',
        label: mapHome
          ? `${systemDisplayName(mapHome, universe.get(mapHome.solarSystemId))} (Home)`
          : "The map's home",
      },
      ...[...state.systems.values()]
        .filter((s) => s.visible && s.solarSystemId !== checks.mapHome)
        .map((s) => ({ value: String(s.solarSystemId), label: name(s) }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    ],
    // `name` reads `universe`, listed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state.systems, universe, checks.mapHome, mapHome],
  );
  const own = checks.ownHome !== null && checks.home === checks.ownHome;
  if (state.systems.size === 0)
    return <p className={styles.muted}>Add a system to the map to count from it.</p>;
  return (
    <div className={styles.home}>
      <span className={styles.homeLabel}>From</span>
      <Select
        className={styles.homeSelect}
        aria-label="Count from"
        value={own ? String(checks.ownHome) : 'map'}
        options={options}
        onValueChange={(value) =>
          void checks
            .setHome(value === 'map' ? null : Number(value))
            .catch(() => toast({ title: 'Home did not change', tone: 'danger' }))
        }
      />
    </div>
  );
}

function CheckBlock({
  result,
  checks,
  onEdit,
}: {
  result: CheckResult;
  checks: SiteChecksState;
  onEdit(): void;
}) {
  const title = checkTitle(result.check);
  return (
    <section className={styles.check} aria-label={title}>
      <header className={styles.checkHead}>
        <span className={styles.checkTitle}>{title}</span>
        <span className={styles.checkTotal} data-none={result.total === 0 || undefined}>
          {result.total}
        </span>
        <IconButton size="sm" label="Edit check" tooltipSide="left" icon={<Pencil />} onClick={onEdit} />
      </header>
      {result.total === 0 && (
        <p className={styles.muted}>
          {checks.home === null
            ? 'No home to count from.'
            : result.check.name && result.withoutName > 0
              ? `${result.withoutName} ${sitesWord(result.check.group, result.withoutName)} in reach, none named "${result.check.name}".`
              : 'None in reach on the map.'}
        </p>
      )}
    </section>
  );
}

const GROUP_OPTIONS = [
  { value: 'any', label: 'Any category' },
  ...SiteCheckGroup.options.map((g) => ({ value: g, label: SITE_CHECK_GROUP_LABEL[g] })),
];

/**
 * Adds or changes one check: the category from a list, and apart from it, optionally, part of the
 * sites' names, empty until the pilot types one. The names of the category's sites on the map are
 * offered as they type; a category typed as a name ("Gas site") is said to be one and saved as no
 * name, and a name no site on the map has yet is said too.
 */
function CheckEditor({
  check,
  existing,
  signatures,
  onSave,
  onCancel,
  onRemove,
}: {
  check?: SiteCheckDto;
  existing: readonly SiteCheckDto[];
  signatures: ReadonlyMap<string, Pick<SignatureDto, 'group' | 'name'>>;
  onSave(check: SiteCheckDto): Promise<void>;
  onCancel(): void;
  onRemove?(): Promise<void>;
}) {
  const toast = useToast();
  const listId = useId();
  const [group, setGroup] = useState<string>(check?.group ?? 'gas');
  const [name, setName] = useState(check?.name ?? '');
  const [maxJumps, setMaxJumps] = useState(String(check?.maxJumps ?? 1));
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const category = group === 'any' ? null : (group as SiteCheckDto['group']);
  const jumps = parseJumps(maxJumps);
  const draft: SiteCheckDto = {
    id: check?.id ?? '',
    group: category,
    name: name.trim() || null,
    maxJumps: jumps ?? 0,
  };
  const meant = normalizeSiteCheck(draft);
  const valid = jumps !== null && (meant.group !== null || (meant.name ?? '') !== '');
  const typedCategory = draft.name !== null && meant.name === null;

  // The category's site names on the map, offered as the name is typed.
  const named = useMemo(() => {
    const byCategory: SiteCheckDto = { id: '', group: category, name: null, maxJumps: 0 };
    const seen = new Set<string>();
    for (const s of signatures.values()) {
      if (s.name && matchesCheck({ ...s, solarSystemId: 0 }, byCategory)) seen.add(s.name);
    }
    return [...seen].sort((a, b) => a.localeCompare(b));
  }, [signatures, category]);
  const part = meant.name?.toLowerCase();
  const unseen = !!part && !named.some((n) => n.toLowerCase().includes(part));

  const hint = typedCategory
    ? `"${draft.name}" is a category, not a site's name: this counts every ${sitesWord(meant.group)}.`
    : unseen
      ? `No ${sitesWord(meant.group)} on the map has "${meant.name}" in its name yet.`
      : undefined;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid || busy) return;
    let id = check?.id ?? newId();
    while (!check && existing.some((c) => c.id === id)) id = newId();
    setBusy(true);
    try {
      await onSave({ ...meant, id });
    } catch {
      toast({ title: 'The check was not saved', tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className={styles.editor}
      onSubmit={(e) => void submit(e)}
      aria-label={check ? 'Edit check' : 'New check'}
    >
      <div className={styles.editorRow}>
        <Field label="Category">
          <Select value={group} options={GROUP_OPTIONS} onValueChange={setGroup} />
        </Field>
        <Field label="Jumps" hint="0 is home only">
          <Input
            mono
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={2}
            enterKeyHint="done"
            value={maxJumps}
            onChange={(e) => setMaxJumps(e.target.value.replace(/\D/g, ''))}
            onBlur={() => setMaxJumps(String(parseJumps(maxJumps) ?? check?.maxJumps ?? 1))}
          />
        </Field>
      </div>
      <Field label="Only sites named" optional={group !== 'any'} hint={hint}>
        <Input
          value={name}
          maxLength={SITE_CHECK_NAME_MAX}
          placeholder={category ? `Every ${sitesWord(category)}` : "Part of a site's name"}
          autoComplete="off"
          list={named.length > 0 ? listId : undefined}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      {named.length > 0 && (
        <datalist id={listId}>
          {named.map((n) => (
            <option key={n} value={n} />
          ))}
        </datalist>
      )}
      <div className={styles.editorButtons}>
        {onRemove && (
          <>
            <IconButton
              size="sm"
              label="Remove check"
              icon={<Trash2 />}
              className={styles.remove}
              onClick={() => setConfirming(true)}
            />
            <ConfirmDialog
              open={confirming}
              onOpenChange={setConfirming}
              title="Remove this check?"
              description={`${checkTitle(check!)} stops being counted for you on this map.`}
              confirmLabel="Remove check"
              tone="danger"
              onConfirm={onRemove}
            />
          </>
        )}
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" size="sm" disabled={!valid} loading={busy}>
          {check ? 'Save' : 'Add check'}
        </Button>
      </div>
    </form>
  );
}

/**
 * The map's site alerts: part of a site's name each ("Rampant Drone Fabricator"). Whoever scans
 * such a site on the map, everyone on it is told (the bell, and Discord where a notification takes
 * Site alerts). Admins add and remove them; everyone else sees which there are, when there are.
 */
function MapSiteAlerts({ map, canAdmin }: { map: MapDto; canAdmin: boolean }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const alerts = map.settings.siteAlerts ?? [];
  const save = useMutation({
    mutationFn: (siteAlerts: string[]) =>
      api<MapDto>(buildPath(routes.maps.update.path, { mapId: map.id }), {
        method: 'PATCH',
        json: { settings: { siteAlerts } },
      }),
    onSuccess: (next) => {
      queryClient.setQueryData(['map', next.slug], next);
      setName('');
    },
    onError: (error) =>
      toast({
        title: 'Not saved',
        description: error instanceof ApiError ? error.message : 'Network error',
        tone: 'danger',
      }),
  });
  if (!canAdmin && alerts.length === 0) return null;
  const typed = name.trim();
  const known = alerts.some((a) => a.toLowerCase() === typed.toLowerCase());
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!typed || known || save.isPending) return;
    save.mutate([...alerts, typed]);
  };
  return (
    <section className={styles.mapAlerts} aria-label="For everyone on the map">
      <header className={styles.mapAlertsHead}>
        <span className={styles.checkTitle}>For everyone on the map</span>
      </header>
      <p className={styles.muted}>When one of these is scanned, everyone here is told, on Discord too.</p>
      {alerts.length > 0 && (
        <ul className={styles.mapAlertList}>
          {alerts.map((alert) => (
            <li key={alert} className={styles.mapAlert}>
              <span className={styles.mapAlertName}>{alert}</span>
              {canAdmin && (
                <IconButton
                  size="sm"
                  label={`Stop alerting ${alert}`}
                  tooltipSide="left"
                  icon={<X />}
                  disabled={save.isPending}
                  onClick={() => save.mutate(alerts.filter((a) => a !== alert))}
                />
              )}
            </li>
          ))}
        </ul>
      )}
      {canAdmin && alerts.length < SITE_ALERTS_MAX && (
        <form className={styles.mapAlertAdd} onSubmit={submit} aria-label="New site alert">
          <Field label="Site's name" hideLabel>
            <Input
              value={name}
              maxLength={SITE_CHECK_NAME_MAX}
              placeholder="Part of a site's name"
              autoComplete="off"
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <Button type="submit" variant="secondary" disabled={!typed || known} loading={save.isPending}>
            Add
          </Button>
        </form>
      )}
    </section>
  );
}
