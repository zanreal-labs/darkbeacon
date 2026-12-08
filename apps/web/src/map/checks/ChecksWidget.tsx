'use client';

import { useEffect, useId, useMemo, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import {
  SITE_CHECK_GROUP_LABEL,
  SITE_CHECK_MAX_JUMPS,
  SITE_CHECK_NAME_MAX,
  SITE_CHECKS_MAX,
  SiteCheckGroup,
  normalizeSiteCheck,
  type MapSystemDto,
  type SignatureDto,
  type SiteCheckDto,
  type SystemLabelDto,
  type UniverseSystemDto,
} from '@darkbeacon/shared';
import {
  Button,
  ConfirmDialog,
  cx,
  Field,
  IconButton,
  Input,
  Select,
  Skeleton,
  SkeletonRows,
  Tooltip,
  useToast,
} from '../../ui';
import { CopySystemName } from '../copy/CopySystemName';
import type { MapState } from '../mapState';
import { systemDisplayName } from '../SystemNode';
import { useBookmarkLabels } from '../useBookmarkLabels';
import { useMapPreferences } from '../useMapPreferences';
import { DesignationPill } from '../widgets/SystemDetails';
import { WidgetWindow } from '../widgets/WidgetWindow';
import {
  breakdownText,
  jumpsText,
  matchesCheck,
  validityBasis,
  validityText,
  type CheckResult,
  type CheckSystem,
} from './compute';
import type { SiteChecksState } from './useSiteChecks';
import styles from './checks.module.css';

/**
 * "Gas within 2 jumps", "Combat named "Rampant" in home", "Sites named "Rampant" within 1 jump": a
 * check as a pilot says it, the name part plainly a filter on the sites' names.
 */
export function checkTitle(check: SiteCheckDto): string {
  const where = check.maxJumps === 0 ? 'in home' : `within ${jumpsText(check.maxJumps)}`;
  return `${checkWhat(check)} ${where}`;
}

/** What a check counts, without how far: "Gas", "Combat named "Rampant"", "Sites named "Vast"". */
function checkWhat(check: SiteCheckDto): string {
  const category = check.group ? SITE_CHECK_GROUP_LABEL[check.group] : 'Sites';
  return check.name ? `${category} named "${check.name}"` : category;
}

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

/** The time, once a minute: the ways' hours count down while the window is open. */
function useMinute(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

const newId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID().slice(0, 8)
    : Math.random().toString(36).slice(2, 10);

interface Props {
  checks: SiteChecksState;
  state: Pick<MapState, 'map' | 'systems' | 'connections' | 'signatures' | 'sources'>;
  universe: ReadonlyMap<number, UniverseSystemDto>;
  systemLabels: readonly SystemLabelDto[];
  /** The map's systems and connections arrived. */
  loaded: boolean;
}

/**
 * Site checks (a map widget): each of the viewer's checks with how many sites answer it, by
 * distance from home and by the hole out of home they hang off, then the systems themselves, each
 * with the time its way is likely to stay open. A click on one shows its way on the map; the copy
 * button puts its real name on the clipboard.
 */
export function ChecksWidget({ checks, state, universe, systemLabels, loaded }: Props) {
  const [editing, setEditing] = useState<string | null>(null);
  const now = useMinute();
  const total = checks.results.reduce((sum, r) => sum + r.total, 0);
  const full = checks.checks.length >= SITE_CHECKS_MAX;

  // What the map writes above a system: its Labels (WH1), else its custom label, else its
  // bookmark label (ABC-123), else its name. Branches out of home are named by it.
  const { preferences } = useMapPreferences(checks.mapId);
  const bookmarks = useBookmarkLabels({
    state: state as MapState,
    universe: universe as Map<number, UniverseSystemDto>,
    systemLabels,
    preferences,
  });
  const nameOf = useMemo(() => {
    const labelName = new Map(systemLabels.map((l) => [l.id, l.name]));
    return (id: number): string => {
      const system = state.systems.get(id);
      if (!system) return universe.get(id)?.name ?? String(id);
      const labels = system.systemLabelIds.flatMap((l) => labelName.get(l) ?? []);
      if (labels.length > 0) return labels.join(' ');
      return system.customLabel || bookmarks.get(id) || systemDisplayName(system, universe.get(id));
    };
  }, [systemLabels, state.systems, universe, bookmarks]);

  const ready = checks.settled && loaded;
  return (
    <WidgetWindow
      id="checks"
      title="Site checks"
      count={ready && checks.checks.length > 0 ? total : undefined}
      actions={
        !full &&
        checks.checks.length > 0 && (
          <IconButton
            size="sm"
            label="Add a check"
            tooltipSide="left"
            icon={<Plus />}
            onClick={() => {
              setEditing(null);
              checks.add();
            }}
          />
        )
      }
    >
      {!ready ? (
        <SkeletonRows count={3} avatar={false} />
      ) : checks.checks.length === 0 && !checks.adding ? (
        <div className={styles.body}>
          <div className={styles.empty}>
            <p className={styles.muted}>No site checks yet.</p>
            <Button size="sm" variant="ghost" icon={<Plus />} onClick={checks.add}>
              Add a site check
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
                  if (checks.picked?.checkId === result.check.id) checks.pick(null);
                  await checks.save(checks.checks.filter((c) => c.id !== result.check.id));
                  setEditing(null);
                }}
              />
            ) : (
              <CheckBlock
                key={result.check.id}
                result={result}
                checks={checks}
                state={state}
                universe={universe}
                nameOf={nameOf}
                now={now}
                onEdit={() => {
                  checks.stopAdding();
                  setEditing(result.check.id);
                }}
              />
            ),
          )}
          {/* Last, so the checks themselves stay in view when the column is short. */}
          {!checks.adding && <QuickAdds checks={checks} />}
        </div>
      )}
    </WidgetWindow>
  );
}

/**
 * One tap adds a check of a category within `QUICK_JUMPS` of home ("Gas ≤3j"), for each category
 * the pilot does not count yet (in the empty window, else after the checks); the jumps can then be
 * typed on the check's row.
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
          {`${SITE_CHECK_GROUP_LABEL[group]} ≤${QUICK_JUMPS}j`}
        </Button>
      ))}
    </div>
  );
}

/**
 * Jumps typed in (the phone opens its number pad): digits only, kept on Enter or when the field is
 * left, back to the value on Escape or when nothing valid was typed. Keyed by the value, so a
 * saved change shows.
 */
function JumpsInput({
  value,
  label,
  onCommit,
  className,
}: {
  value: number;
  label: string;
  onCommit(jumps: number): void;
  className?: string;
}) {
  const [text, setText] = useState(String(value));
  const commit = () => {
    const jumps = parseJumps(text);
    setText(String(jumps ?? value));
    if (jumps !== null && jumps !== value) onCommit(jumps);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commit();
    } else if (e.key === 'Escape') setText(String(value));
  };
  return (
    <Input
      size="sm"
      mono
      className={cx(styles.jumps, className)}
      inputMode="numeric"
      pattern="[0-9]*"
      maxLength={2}
      enterKeyHint="done"
      aria-label={label}
      value={text}
      onChange={(e) => setText(e.target.value.replace(/\D/g, ''))}
      onBlur={commit}
      onKeyDown={onKeyDown}
    />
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
        value: 'map',
        label: mapHome ? `${name(mapHome)}, the map's home` : "The map's home",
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
        size="sm"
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
  state,
  universe,
  nameOf,
  now,
  onEdit,
}: {
  result: CheckResult;
  checks: SiteChecksState;
  state: Pick<MapState, 'systems' | 'connections'>;
  universe: ReadonlyMap<number, UniverseSystemDto>;
  nameOf(id: number): string;
  now: number;
  onEdit(): void;
}) {
  const toast = useToast();
  const breakdown = breakdownText(result, nameOf);
  const setJumps = (maxJumps: number) =>
    void checks
      .save(checks.checks.map((c) => (c.id === result.check.id ? { ...c, maxJumps } : c)))
      .catch(() => toast({ title: 'The check was not saved', tone: 'danger' }));
  return (
    <section className={styles.check} aria-label={checkTitle(result.check)}>
      <header className={styles.checkHead}>
        <span className={styles.checkTitle}>{checkWhat(result.check)}</span>
        <span className={styles.within} aria-hidden>
          ≤
        </span>
        <JumpsInput
          key={result.check.maxJumps}
          value={result.check.maxJumps}
          label={`Jumps from home for ${checkWhat(result.check)}`}
          onCommit={setJumps}
        />
        <span className={styles.within} aria-hidden>
          j
        </span>
        <span className={styles.checkTotal} data-none={result.total === 0 || undefined}>
          {result.total}
        </span>
        <IconButton size="sm" label="Edit check" tooltipSide="left" icon={<Pencil />} onClick={onEdit} />
      </header>
      {result.total === 0 ? (
        <p className={styles.muted}>
          {checks.home === null
            ? 'No home to count from.'
            : result.check.name && result.withoutName > 0
              ? `${result.withoutName} ${sitesWord(result.check.group, result.withoutName)} in reach, none named "${result.check.name}".`
              : 'None in reach on the map.'}
        </p>
      ) : (
        <>
          <p className={styles.breakdown}>{breakdown}</p>
          <ul className={styles.results}>
            {result.systems.map((s) => (
              <ResultRow
                key={s.solarSystemId}
                system={s}
                checkId={result.check.id}
                checks={checks}
                state={state}
                universe={universe}
                nameOf={nameOf}
                now={now}
              />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function ResultRow({
  system,
  checkId,
  checks,
  state,
  universe,
  nameOf,
  now,
}: {
  system: CheckSystem;
  checkId: string;
  checks: SiteChecksState;
  state: Pick<MapState, 'systems' | 'connections'>;
  universe: ReadonlyMap<number, UniverseSystemDto>;
  nameOf(id: number): string;
  now: number;
}) {
  const id = system.solarSystemId;
  const info = universe.get(id);
  const onMap = state.systems.get(id);
  const shown = onMap ? systemDisplayName(onMap, info) : (info?.name ?? String(id));
  const { reach } = system;
  const active = checks.picked?.checkId === checkId && checks.picked.solarSystemId === id;
  const where =
    reach.jumps === 0
      ? 'home'
      : `${reach.jumps}j${reach.branch !== null ? ` via ${nameOf(reach.branch)}` : ''}`;

  // The hole that closes first names its far side; holes at critical mass on the way are said too.
  const expiry = reach.expiry;
  const holeInto = (connectionId: string) => {
    const at = reach.connections.indexOf(connectionId);
    return at >= 0 ? nameOf(reach.systems[at + 1]!) : 'the next system';
  };
  const critical = reach.connections
    .filter((c) => state.connections.get(c)?.massStatus === 'critical')
    .map(holeInto);
  const sites = system.names.length > 0 ? system.names.join(', ') : undefined;

  return (
    <li className={styles.result} data-active={active || undefined}>
      <button
        type="button"
        className={styles.resultButton}
        aria-pressed={active}
        title={sites}
        onClick={() => checks.pick(active ? null : { checkId, solarSystemId: id })}
      >
        <DesignationPill info={info} />
        <span className={styles.resultName}>{shown}</span>
        <span className={styles.resultWhere}>{where}</span>
        <span className={styles.resultCount} aria-label={`${system.count} sites`}>
          {system.count}
        </span>
      </button>
      {expiry ? (
        <Tooltip content={validityBasis(expiry, holeInto(expiry.connectionId), now, critical)} side="left">
          <span
            className={styles.validity}
            data-soon={expiry.at - now < 4 * 3_600_000 || undefined}
            tabIndex={0}
          >
            {validityText(expiry.at, now)}
          </span>
        </Tooltip>
      ) : expiry === null && !checks.timed ? (
        <Skeleton width={26} height={10} style={{ justifySelf: 'end' }} />
      ) : (
        <span className={styles.validity} aria-hidden />
      )}
      {info && <CopySystemName name={info.name} tooltipSide="left" />}
    </li>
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
          <Select size="sm" value={group} options={GROUP_OPTIONS} onValueChange={setGroup} />
        </Field>
        <Field label="Jumps from home" hint="0 is home only">
          <Input
            size="sm"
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
          size="sm"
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
              label="Remove check…"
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
