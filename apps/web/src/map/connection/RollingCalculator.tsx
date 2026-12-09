'use client';

import { useMemo, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ClipboardPaste, Minus, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import {
  jumpMass,
  type ConnectionIntelDto,
  type FitMassDto,
  type MassModifiersDto,
  type MassRange,
  type MassStatus,
  type RollPlanDto,
  type RollStepDto,
  type ShipTypeDto,
} from '@darkbeacon/shared';
import { ApiError } from '../../lib/api';
import {
  Button,
  Callout,
  Checkbox,
  Dialog,
  DialogClose,
  DialogPanel,
  DialogTitle,
  Field,
  FieldGroup,
  IconButton,
  Input,
  SearchPicker,
  Segmented,
  Skeleton,
} from '../../ui';
import { requestRollPlan, searchShips, useShipCatalog } from './data';
import { formatRange, formatTonnes, MASS_WORD, ROLL_HEADLINE as HEADLINE } from './format';
import { FitPaste } from './FitPaste';
import { shipIcon, shipOption, type ShipOption } from './ShipPicker';
import styles from './roll.module.css';

interface CrewEntry {
  ship: ShipTypeDto;
  higgs: boolean;
  entangler: boolean;
  count: number;
  /** A pasted fit: its masses come from the fit (plates, rigs and all). */
  fit?: { text: string; name: string | null; cold: number; hot: number };
}

const MAX_SHIPS = 8;
const MAX_COUNT = 5;

/**
 * What each in-game mass status says is left, as a share of the hole's real total ("more than
 * 50 %", "less than 50 %", "less than 10 %"), and the ±10 % the game varies that total by: the
 * same bands the server's estimate uses (mapping/domain/mass.ts).
 */
const BAND: Record<MassStatus, { min: number; max: number }> = {
  fresh: { min: 0.5, max: 1 },
  reduced: { min: 0.1, max: 0.5 },
  critical: { min: 0, max: 0.1 },
};
const VARIANCE = 0.1;

/** What a hole showing `status` may have left, from its type's nominal total. */
export function statusRange(status: MassStatus, total: number): MassRange {
  return {
    min: Math.round(BAND[status].min * total * (1 - VARIANCE)),
    max: Math.round(BAND[status].max * total * (1 + VARIANCE)),
  };
}

const STATUS_OPTIONS = (['fresh', 'reduced', 'critical'] as const).map((value) => ({
  value,
  label: MASS_WORD[value],
}));

/** "Megathron", "Megathron Roller" for a named fit. */
const entryName = (e: CrewEntry) => (e.fit?.name ? `${e.ship.name} ${e.fit.name}` : e.ship.name);

/** The masses an entry puts on the hole, as the server counts them (entangler on going out only). */
function entryMasses(
  e: CrewEntry,
  modifiers: MassModifiersDto | undefined,
): { cold: number; hot: number } | null {
  if (e.fit) {
    const entangled = e.entangler && e.ship.entangler ? 1 + (modifiers?.entanglerPercent ?? 0) / 100 : 1;
    return { cold: Math.round(e.fit.cold * entangled), hot: e.fit.hot };
  }
  if (!modifiers) return null;
  return {
    cold: jumpMass(e.ship, { massMode: 'cold', higgs: e.higgs, entangler: e.entangler }, modifiers)!,
    hot: jumpMass(e.ship, { massMode: 'hot', higgs: e.higgs }, modifiers)!,
  };
}

/** Tonnes typed by hand, in kg; null when empty or not a number. */
function parseTonnes(text: string): number | null {
  const clean = text.replace(/[\s,]/g, '');
  if (!clean) return null;
  const t = Number(clean);
  return Number.isFinite(t) && t >= 0 ? Math.round(t * 1000) : null;
}

/** What a step says about the hole closing: on a jump home that is the plan, going out it strands. */
function stepFlag(step: RollStepDto): { text: string; tone: 'close' | 'strand' } | null {
  if (step.collapse === 'none') return null;
  if (step.direction === 'out') return { text: 'May strand', tone: 'strand' };
  return { text: step.collapse === 'will' ? 'Closes it' : 'May close it', tone: 'close' };
}

/**
 * "Plan a roll": the crew's ships, what is left of the hole (the state it shows in game, or the
 * tonnes the crew knows) and the plan the server works out: round trips out cold and home hot, so
 * the hole closes on a jump home and every ship ends home.
 */
export function RollingCalculator({
  open,
  onOpenChange,
  mapId,
  connectionId,
  intel,
  rolling = false,
  onRolling,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
  mapId: string;
  connectionId: string;
  intel: ConnectionIntelDto | undefined;
  /** The connection is marked as rolling. */
  rolling?: boolean;
  /** Marks or clears it; absent when the viewer may not change the connection. */
  onRolling?(rolling: boolean): void;
}) {
  const catalog = useShipCatalog();
  const modifiers = catalog.data?.modifiers;
  const [crew, setCrew] = useState<CrewEntry[]>([]);
  const [status, setStatus] = useState<MassStatus | null>(null);
  const [tonnesText, setTonnesText] = useState('');
  const [pasting, setPasting] = useState(false);
  const [fit, setFit] = useState<{ text: string; mass: FitMassDto } | null>(null);

  const stored = intel?.massStatus ?? 'fresh';
  const chosen = status ?? stored;
  const total = intel?.mass.total ?? null;
  const limit = intel?.maxJumpMass ?? null;
  const tonnes = parseTonnes(tonnesText);
  // The estimate (with what passed since the status was set) unless the crew says otherwise.
  const remaining: MassRange | undefined =
    tonnes !== null
      ? { min: tonnes, max: tonnes }
      : chosen !== stored && total !== null
        ? statusRange(chosen, total)
        : undefined;
  const left = remaining ?? intel?.mass.range ?? null;

  const body = useMemo(
    () => ({
      ships: crew.map((c) => ({
        shipTypeId: c.ship.id,
        ...(c.higgs ? { higgs: true } : {}),
        ...(c.entangler ? { entangler: true } : {}),
        count: c.count,
        ...(c.fit ? { fit: c.fit.text } : {}),
      })),
      ...(remaining ? { remaining } : {}),
    }),
    // `remaining` is a new object each render; its numbers are what matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [crew, remaining?.min, remaining?.max],
  );

  const plan = useQuery({
    queryKey: ['roll-plan', mapId, connectionId, body],
    queryFn: () => requestRollPlan(mapId, connectionId, body),
    enabled: open && crew.length > 0,
    placeholderData: keepPreviousData,
    staleTime: 10_000,
    retry: false,
  });
  const result: RollPlanDto | undefined = crew.length > 0 ? plan.data : undefined;

  // Each pilot by name, in the order the server numbers them (a kind sent twice is two ships).
  const pilots = crew.flatMap((e) =>
    Array.from({ length: e.count }, (_, i) => `${entryName(e)}${e.count > 1 ? ` ${i + 1}` : ''}`),
  );
  const pilotName = (step: RollStepDto) => (!plan.isPlaceholderData && pilots[step.ship]) || step.shipName;

  const add = (option: ShipOption | null) => {
    if (!option) return;
    setCrew((c) => {
      const at = c.findIndex((e) => e.ship.id === option.ship.id && !e.fit);
      if (at >= 0) return c.map((e, i) => (i === at ? { ...e, count: Math.min(MAX_COUNT, e.count + 1) } : e));
      return [...c, { ship: option.ship, higgs: false, entangler: option.ship.entangler, count: 1 }];
    });
  };
  const addFit = () => {
    if (!fit) return;
    const { ship, name, cold, hot } = fit.mass;
    setCrew((c) => [
      ...c,
      { ship, higgs: false, entangler: ship.entangler, count: 1, fit: { text: fit.text, name, cold, hot } },
    ]);
    setFit(null);
    setPasting(false);
  };
  const change = (index: number, patch: Partial<CrewEntry>) =>
    setCrew((c) => c.map((e, i) => (i === index ? { ...e, ...patch } : e)));

  const suggested = catalog.data?.suggested;
  const searchCrew = async (q: string) => ({
    options: q ? (await searchShips(q)).map(shipOption) : (suggested ?? []).map(shipOption),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPanel
        width={560}
        aria-describedby={undefined}
        // The map's own keys stay with the map while the dialog has the focus.
        onKeyDown={(e) => e.stopPropagation()}
        // Escape in the open ship list closes the list, not the dialog.
        onEscapeKeyDown={(e) => {
          const at = document.activeElement;
          if (at?.getAttribute('role') === 'combobox' && at.getAttribute('aria-expanded') === 'true')
            e.preventDefault();
        }}
        onOpenAutoFocus={(e) => {
          // The dialog itself: no focus ring greets the click, no keyboard pops up on a phone.
          e.preventDefault();
          (e.currentTarget as HTMLElement | null)?.focus();
        }}
      >
        <header className={styles.head}>
          <DialogTitle className={styles.title}>Plan a roll</DialogTitle>
          <DialogClose asChild>
            <IconButton size="sm" label="Close" icon={<X />} tooltip={false} className={styles.close} />
          </DialogClose>
        </header>
        <div className={styles.body}>
          <FieldGroup label="Ships">
            {crew.length > 0 && (
              <ul className={styles.crew} aria-label="Crew">
                {crew.map((entry, i) => {
                  const mass = entryMasses(entry, modifiers);
                  const tooHeavy = mass !== null && limit !== null && mass.cold > limit;
                  const name = entryName(entry);
                  return (
                    <li key={`${entry.ship.id}:${entry.fit?.text ?? ''}`} className={styles.ship}>
                      <img src={shipIcon(entry.ship.id, 64)} alt="" width={32} height={32} />
                      <span className={styles.shipText}>
                        <span className={styles.shipName}>{name}</span>
                        {mass && (
                          <span className={styles.shipMass}>
                            <span>{formatTonnes(mass.cold)} cold</span>
                            <span>{formatTonnes(mass.hot)} hot</span>
                            {tooHeavy && <span className={styles.danger}>Too heavy</span>}
                          </span>
                        )}
                      </span>
                      <Count value={entry.count} name={name} onChange={(count) => change(i, { count })} />
                      <IconButton
                        size="sm"
                        label={`Remove ${name}`}
                        icon={<Trash2 />}
                        onClick={() => setCrew((c) => c.filter((_, j) => j !== i))}
                      />
                      {((entry.ship.higgs && !entry.fit) || entry.ship.entangler) && (
                        <span className={styles.shipOptions}>
                          {entry.ship.higgs && !entry.fit && (
                            <Checkbox
                              checked={entry.higgs}
                              onCheckedChange={(on) => change(i, { higgs: on })}
                              label="Higgs Anchor"
                            />
                          )}
                          {entry.ship.entangler && (
                            <Checkbox
                              checked={entry.entangler}
                              onCheckedChange={(on) => change(i, { entangler: on })}
                              label="Entangler out"
                            />
                          )}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {crew.length < MAX_SHIPS &&
              (pasting ? (
                <div className={styles.paste}>
                  <FitPaste
                    onWeighed={setFit}
                    describe={(m) =>
                      `${m.ship.name}${m.name ? ` ${m.name}` : ''}: ${formatTonnes(m.cold)} cold, ${formatTonnes(m.hot)} hot`
                    }
                  />
                  <div className={styles.actions}>
                    <Button
                      variant="ghost"
                      onClick={() => {
                        setPasting(false);
                        setFit(null);
                      }}
                    >
                      Cancel
                    </Button>
                    <Button variant="primary" icon={<Plus />} disabled={!fit} onClick={addFit}>
                      Add fit
                    </Button>
                  </div>
                </div>
              ) : (
                <div className={styles.add}>
                  <SearchPicker<ShipOption>
                    value={null}
                    onChange={add}
                    cacheKey={['roll-ships', suggested ? 'suggested' : 'none']}
                    minLength={0}
                    placeholder="Add a ship"
                    aria-label="Add a ship"
                    search={searchCrew}
                    empty="No ship with that name"
                  />
                  <Button icon={<ClipboardPaste />} onClick={() => setPasting(true)}>
                    Paste a fit
                  </Button>
                </div>
              ))}
          </FieldGroup>

          <div className={styles.mass}>
            <FieldGroup label="Mass left">
              <Segmented
                aria-label="Mass state"
                className={styles.segmented}
                value={chosen}
                onValueChange={(v) => setStatus(v as MassStatus)}
                options={STATUS_OPTIONS}
              />
            </FieldGroup>
            <Field label="Tonnes left" optional>
              <Input
                inputMode="numeric"
                value={tonnesText}
                trailing={<span className={styles.unit}>t</span>}
                aria-invalid={tonnesText.trim() !== '' && tonnes === null}
                onChange={(e) => setTonnesText(e.target.value)}
              />
            </Field>
            <dl className={styles.values}>
              <div>
                <dt>Left</dt>
                <dd>{left ? formatRange(left, formatTonnes) : 'Unknown'}</dd>
              </div>
              <div>
                <dt>Per jump</dt>
                <dd>{limit !== null ? formatTonnes(limit) : 'Unknown'}</dd>
              </div>
            </dl>
          </div>

          <FieldGroup label="Plan">
            {crew.length === 0 ? (
              <p className={styles.empty}>Add your ships to see the jumps.</p>
            ) : plan.isError ? (
              <Callout
                tone="danger"
                title={plan.error instanceof ApiError ? plan.error.message : 'Network error'}
              />
            ) : !result ? (
              <Skeleton height={96} />
            ) : (
              <>
                <Callout
                  tone={result.result === 'ok' ? 'success' : result.result === 'risky' ? 'warning' : 'danger'}
                  title={HEADLINE[result.reason]}
                  role="status"
                />
                {result.steps.length > 0 && (
                  <ol className={styles.steps} aria-label="Jumps">
                    {result.steps.map((step, i) => {
                      const flag = stepFlag(step);
                      return (
                        <li
                          key={i}
                          className={styles.step}
                          data-direction={step.direction}
                          data-collapse={step.collapse}
                        >
                          <span className={styles.stepNo}>{i + 1}</span>
                          <span className={styles.stepWhat}>
                            <b>{pilotName(step)}</b> {step.massMode}{' '}
                            {step.direction === 'out' ? 'out' : 'home'}
                            {flag && (
                              <span className={styles.flag} data-tone={flag.tone}>
                                {flag.text}
                              </span>
                            )}
                            {step.polarized && <span className={styles.flag}>Wait 5 min</span>}
                          </span>
                          <span className={styles.stepLeft}>
                            {step.collapse === 'will'
                              ? 'Closed'
                              : `${formatRange(step.remainingAfter, formatTonnes)} left`}
                          </span>
                        </li>
                      );
                    })}
                    {result.result === 'ok' && <li className={styles.end}>Every ship ends home</li>}
                  </ol>
                )}
              </>
            )}
            {onRolling && (crew.length > 0 || rolling) && (
              <Button
                className={styles.mark}
                variant={rolling ? 'ghost' : 'secondary'}
                icon={<RefreshCw />}
                onClick={() => onRolling(!rolling)}
              >
                {rolling ? 'Clear rolling' : 'Mark as rolling'}
              </Button>
            )}
          </FieldGroup>
        </div>
      </DialogPanel>
    </Dialog>
  );
}

/** How many ships of one kind: minus, the number, plus. */
function Count({ value, name, onChange }: { value: number; name: string; onChange(value: number): void }) {
  return (
    <span className={styles.count} role="group" aria-label={`How many ${name}`}>
      <IconButton
        size="sm"
        label={`One less ${name}`}
        icon={<Minus />}
        tooltip={false}
        disabled={value <= 1}
        onClick={() => onChange(value - 1)}
      />
      <span className={styles.countValue} aria-live="polite">
        {value}
      </span>
      <IconButton
        size="sm"
        label={`One more ${name}`}
        icon={<Plus />}
        tooltip={false}
        disabled={value >= MAX_COUNT}
        onClick={() => onChange(value + 1)}
      />
    </span>
  );
}
