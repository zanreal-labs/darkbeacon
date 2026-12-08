'use client';

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import {
  ArrowLeft,
  Crosshair,
  MapPin,
  Megaphone,
  Pencil,
  PencilLine,
  Plus,
  Settings2,
  Trash2,
  X,
} from 'lucide-react';
import {
  ALERT_LEVEL_SEVERITY,
  ALERT_PRESET_SYSTEM,
  ALERT_PRESET_TITLE_MAX,
  DEFAULT_ALERT_PRESETS,
  hasPingFields,
  linksAreHttps,
  PING_COMMS_MAX,
  PING_DOCTRINE_MAX,
  PING_FC_MAX,
  renderAlertPreset,
  type AlertLevel,
  type AlertPresetDto,
  type MeDto,
  type PingFields,
  type SaveAlertPresetInput,
  type SendAlertRequest,
} from '@darkbeacon/shared';
import { ApiError } from '../../lib/api';
import { useCachedData } from '../../lib/maps';
import { meKey } from '../../lib/session-keys';
import { CopySystemName } from '../copy/CopySystemName';
import {
  Button,
  Checkbox,
  ConfirmDialog,
  Dialog,
  DialogClose,
  DialogPanel,
  DialogTitle,
  Field,
  IconButton,
  Input,
  Segmented,
  Select,
  SkeletonRows,
  Textarea,
  useToast,
} from '../../ui';
import {
  OPEN_ALERT_EVENT,
  useAlertPresetCommands,
  useAlertPresets,
  type AlertComposerRequest,
  type OpenAlertDetail,
} from './api';
import { usePingNow } from './usePingNow';
import styles from './alerts.module.css';

/** A system the sender may pick: its id, how the map names it, and its real EVE name. */
export interface AlertSystem {
  solarSystemId: number;
  label: string;
  name: string;
}

/** The two levels, peacetime first: the quiet one is the default. */
export const LEVEL_OPTIONS: Array<{ value: AlertLevel; label: string }> = [
  { value: 'peacetime', label: 'Peacetime' },
  { value: 'strategic', label: 'Strategic' },
];

/** What each level does, in one line under the choice. */
export const LEVEL_TEXT: Record<AlertLevel, string> = {
  peacetime: 'In the bell and as a push, like any notification.',
  strategic: "Opens on every viewer's map for 5 minutes and stays first in the bell.",
};

export type PresetShape = Pick<AlertPresetDto, 'title' | 'message' | 'level' | 'requiresSystem'> & {
  fields?: PingFields | undefined;
};

type Step =
  | { kind: 'pick' }
  | { kind: 'confirm'; preset: PresetShape }
  | { kind: 'custom' }
  | { kind: 'manage' }
  | { kind: 'edit'; preset?: AlertPresetDto; draft?: SaveAlertPresetInput };

interface Props {
  mapId: string;
  mapName: string;
  /** The map's systems, as the sender may pick them. */
  systems: readonly AlertSystem[];
  /** The map's selected system: a preset that needs a system starts with it. */
  selected: number | null;
  /** May send strategic pings (the map's admins may keep them for a higher role). */
  canStrategic?: boolean;
  /** An FC of the map: the pings they send are led by them unless they name another FC. */
  isFc?: boolean;
  /**
   * Lets the sender pick a system with a click on the map: the dialog steps aside while they do;
   * `onCancel` when they give up (Escape, Cancel).
   */
  pickSystem?(handlers: { onPick(system: AlertSystem): void; onCancel(): void }): void;
  className?: string;
}

/** How the player last acted: a press of a pointer or a key (where the focus goes after a send). */
let lastInput: 'pointer' | 'key' = 'key';
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', () => (lastInput = 'pointer'), true);
  window.addEventListener('keydown', () => (lastInput = 'key'), true);
}

/**
 * Ping the map: the top bar's megaphone (and A on the map). One tap opens the map's presets, a
 * second picks one, a third sends it from a short review with its details (FC, Formup, Comms,
 * Doctrine) and who it reaches at which level; a preset that needs a system starts with the
 * selected one (or the one whose menu asked) and puts its real name in. A custom message is the
 * list's last row, and the presets are kept from the same place. The bell's "Ping" and a system's
 * "Ping about this system" open it too: always the same modal, centred on wider screens and a
 * bottom sheet on phones, the focus inside it while it is open and back where it came from after.
 */
export function AlertButton({
  mapId,
  mapName,
  systems,
  selected,
  canStrategic = true,
  isFc = false,
  pickSystem,
  className,
}: Props) {
  const [open, setOpen] = useState(false);
  const [asked, setAsked] = useState<number | null>(null);
  // Back from picking a system for a preset's review: that review, with the system picked.
  const [resume, setResume] = useState<PresetShape | null>(null);
  // A message to start from (a signature's "Ping about this signature…"): Custom message, filled in.
  const [message, setMessage] = useState<AlertComposerRequest['message'] | null>(null);
  const toast = useToast();
  const pingNow = usePingNow(mapId);
  const pick = (request: PickRequest) => {
    if (!pickSystem) return;
    closing.current = 'pick';
    setOpen(false);
    pickSystem({
      onPick: (system) => {
        if (request.then === 'send') {
          pingNow.send(renderAlertPreset(request.preset, system, request.level), {
            onError: (error) =>
              toast({ title: 'Could not send the ping', description: error, tone: 'danger' }),
          });
          return;
        }
        setAsked(system.solarSystemId);
        setResume(request.preset);
        setOpen(true);
      },
      // Given up: back to the presets.
      onCancel: () => {
        setResume(null);
        setOpen(true);
      },
    });
  };
  const button = useRef<HTMLButtonElement>(null);
  // Why the dialog is closing, when it is not Escape, Close or a press outside.
  const closing = useRef<'sent' | 'pick' | null>(null);
  const isOpen = useRef(false);
  useEffect(() => {
    isOpen.current = open;
  }, [open]);
  // What opened it, to give the focus back to: the element itself if it is still there (the
  // megaphone), else the one the opener named (the bell's button), else the system asked about.
  const opener = useRef<{ from: Element | null; returnFocus: HTMLElement | null; system: number | null }>({
    from: null,
    returnFocus: null,
    system: null,
  });

  useEffect(() => {
    const onOpen = (e: Event) => {
      const detail = (e as CustomEvent<OpenAlertDetail>).detail ?? {};
      opener.current = {
        from: document.activeElement,
        returnFocus: detail.returnFocus ?? null,
        system: detail.solarSystemId ?? null,
      };
      setAsked(detail.solarSystemId ?? null);
      setMessage(detail.message ?? null);
      setResume(null);
      setOpen(true);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.key.toLowerCase() !== 'a') return;
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))) return;
      // Open, the dialog has the keys; A only opens it.
      if (isOpen.current) return;
      e.preventDefault();
      opener.current = { from: document.activeElement, returnFocus: null, system: null };
      setAsked(null);
      setMessage(null);
      setOpen(true);
    };
    window.addEventListener(OPEN_ALERT_EVENT, onOpen);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener(OPEN_ALERT_EVENT, onOpen);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  const giveFocusBack = (e: Event) => {
    e.preventDefault();
    // Sent, or stepped aside for a pick on the map, after a click or tap: the focus stays where the
    // pointer is (back on the megaphone it would only raise its tooltip over the map). From the
    // keyboard it goes back as it does after Escape.
    const quiet = closing.current !== null && lastInput === 'pointer';
    closing.current = null;
    if (quiet) return;
    const { from, returnFocus, system } = opener.current;
    const usable = (el: Element | null | undefined): el is HTMLElement =>
      el instanceof HTMLElement && el.isConnected && el !== document.body;
    const node = system === null ? null : document.querySelector(`.react-flow__node[data-id="${system}"]`);
    const target = [from, returnFocus, node, button.current].find(usable);
    target?.focus({ preventScroll: true });
  };

  return (
    <>
      <IconButton
        ref={button}
        variant="inverse"
        className={className}
        label="Alert the map (A)"
        tooltipSide="bottom"
        icon={<Megaphone />}
        aria-haspopup="dialog"
        onClick={() => {
          opener.current = { from: button.current, returnFocus: null, system: null };
          setAsked(null);
          setMessage(null);
          setOpen(true);
        }}
      />
      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) {
            setAsked(null);
            setResume(null);
            setMessage(null);
          }
        }}
      >
        <DialogPanel
          width={440}
          className={styles.panel}
          aria-describedby={undefined}
          // The map's own keys (F, C, L, /) stay with the map while the dialog has the focus.
          onKeyDown={(e) => e.stopPropagation()}
          onOpenAutoFocus={(e) => {
            // On touch screens the dialog itself: no focus ring greets a tap, no keyboard pops up.
            if (window.matchMedia?.('(pointer: coarse)').matches) {
              e.preventDefault();
              (e.currentTarget as HTMLElement | null)?.focus();
            }
          }}
          onCloseAutoFocus={giveFocusBack}
        >
          {open && (
            <AlertComposer
              mapId={mapId}
              mapName={mapName}
              systems={systems}
              initialSystem={asked ?? selected}
              canStrategic={canStrategic}
              isFc={isFc}
              resume={resume}
              {...(message ? { initialMessage: message } : {})}
              {...(pickSystem ? { onPick: pick } : {})}
              onDone={() => {
                closing.current = 'sent';
                setOpen(false);
                setResume(null);
              }}
            />
          )}
        </DialogPanel>
      </Dialog>
    </>
  );
}

/** A preset waiting for its system to be picked on the map: sent then, or back to its review. */
export interface PickRequest {
  preset: PresetShape;
  level: AlertLevel;
  /** `send`: sent at once on the click; `confirm`: back to the review with the system in it. */
  then: 'send' | 'confirm';
}

/** For whom an empty FC field is the sender: an FC of the map. */
const FcContext = createContext(false);

/**
 * The composer, with as few taps as can be: a preset goes out on its tap (the system selected on
 * the map, or the one whose menu asked, filled in; with none, the next tap on a system picks it),
 * with Undo in the toast that says it went. Its pencil reviews it first (details, level, system);
 * Custom message is a short form sent with Enter.
 */
export function AlertComposer(props: ComposerProps) {
  return (
    <FcContext.Provider value={props.isFc ?? false}>
      <ComposerSteps {...props} />
    </FcContext.Provider>
  );
}

type ComposerProps = {
  mapId: string;
  mapName: string;
  systems: readonly AlertSystem[];
  initialSystem: number | null;
  canStrategic?: boolean;
  /** An FC of the map: an empty FC field is them. */
  isFc?: boolean;
  /** Opens at a preset's review (back from picking its system on the map). */
  resume?: PresetShape | null | undefined;
  /** Opens on "Custom message" with this written (a signature's ping), about `initialSystem`. */
  initialMessage?: AlertComposerRequest['message'];
  /** Picks the system on the map: without it the review's list is the only way. */
  onPick?(request: PickRequest): void;
  onDone(): void;
};

function ComposerSteps({
  mapId,
  mapName,
  systems,
  initialSystem,
  canStrategic = true,
  resume,
  initialMessage,
  onPick,
  onDone,
}: ComposerProps) {
  const toast = useToast();
  const presets = useAlertPresets(mapId);
  const commands = useAlertPresetCommands(mapId);
  const send = usePingNow(mapId);
  const [step, setStep] = useState<Step>(
    resume ? { kind: 'confirm', preset: resume } : initialMessage ? { kind: 'custom' } : { kind: 'pick' },
  );
  const [error, setError] = useState<string | null>(null);
  const [system, setSystem] = useState<number | null>(
    initialSystem !== null && systems.some((s) => s.solarSystemId === initialSystem) ? initialSystem : null,
  );
  const chosen = systems.find((s) => s.solarSystemId === system) ?? null;
  const go = (next: Step) => {
    setError(null);
    setStep(next);
  };

  // Sent, the dialog closes and the toast offers Undo. A refusal (who may ping, too many at once)
  // is said in the dialog, above what was tapped.
  const deliver = (alert: SendAlertRequest) => {
    setError(null);
    send.send(alert, { onSent: onDone, onError: setError });
  };
  const levelOf = (preset: PresetShape): AlertLevel => (canStrategic ? preset.level : 'peacetime');
  /** A preset's tap: out at once when it has its system (or needs none), else pick it on the map. */
  const choose = (preset: PresetShape) => {
    if (send.pending) return;
    if (preset.requiresSystem && !chosen) {
      if (onPick) return onPick({ preset, level: levelOf(preset), then: 'send' });
      return go({ kind: 'confirm', preset });
    }
    deliver(renderAlertPreset(preset, preset.requiresSystem ? chosen : null, levelOf(preset)));
  };
  const review = (preset: PresetShape) => (
    <IconButton
      size="sm"
      label="Edit before sending"
      tooltipSide="left"
      icon={<Pencil />}
      onClick={() => go({ kind: 'confirm', preset })}
    />
  );
  const failed = (what: string) => (e: unknown) =>
    toast({
      title: what,
      description: e instanceof ApiError ? e.message : 'Network error',
      tone: 'danger',
    });

  switch (step.kind) {
    case 'confirm':
      return (
        <Confirm
          mapName={mapName}
          preset={step.preset}
          systems={systems}
          system={system}
          onSystem={setSystem}
          canStrategic={canStrategic}
          busy={send.pending}
          error={error}
          onBack={() => go({ kind: 'pick' })}
          onSend={(level, fields) => deliver(renderAlertPreset({ ...step.preset, fields }, chosen, level))}
          {...(onPick
            ? {
                onPickOnMap: (level: AlertLevel, fields: PingFields | undefined) =>
                  onPick({
                    preset: { ...step.preset, level, ...(fields ? { fields } : { fields: undefined }) },
                    level,
                    then: 'confirm',
                  }),
              }
            : {})}
        />
      );
    case 'custom':
      return (
        <CustomAlert
          mapName={mapName}
          systems={systems}
          initial={initialMessage}
          solarSystemId={initialMessage ? (chosen?.solarSystemId ?? null) : null}
          canStrategic={canStrategic}
          busy={send.pending}
          error={error}
          onBack={() => go({ kind: 'pick' })}
          onSend={deliver}
        />
      );
    case 'manage':
      return (
        <Panel title="Presets" onBack={() => go({ kind: 'pick' })}>
          <ul className={styles.rows} aria-label="Presets">
            {(presets.data ?? []).map((p) => (
              <Row key={p.id} level={p.level}>
                <span className={styles.rowMain} data-static>
                  <RowBody preset={p} system={null} />
                </span>
                <span className={styles.rowActions}>
                  <IconButton
                    size="sm"
                    label="Edit preset"
                    tooltipSide="left"
                    icon={<Pencil />}
                    onClick={() => go({ kind: 'edit', preset: p })}
                  />
                  <RemovePreset
                    preset={p}
                    onRemove={() => commands.remove(p.id).catch(failed('Could not remove the preset'))}
                  />
                </span>
              </Row>
            ))}
            <Row>
              <button type="button" className={styles.rowMain} onClick={() => go({ kind: 'edit' })}>
                <RowText icon={<Plus />} title="New preset" />
              </button>
            </Row>
          </ul>
        </Panel>
      );
    case 'edit':
      return (
        <PresetEditor
          preset={step.preset}
          draft={step.draft}
          systems={systems}
          onCancel={() => go(step.draft ? { kind: 'pick' } : { kind: 'manage' })}
          onSave={async (value) => {
            try {
              if (step.preset) await commands.update(step.preset.id, value);
              else await commands.create(value);
              go(step.draft ? { kind: 'pick' } : { kind: 'manage' });
            } catch (e) {
              failed('Could not save the preset')(e);
            }
          }}
        />
      );
    case 'pick': {
      const list = presets.data ?? [];
      // Every map starts with the defaults; once all are removed they come back as examples.
      const examples = presets.isSuccess && list.length === 0;
      return (
        <Panel title={`Ping ${mapName}`}>
          {presets.isPending ? (
            <SkeletonRows count={3} avatar={false} />
          ) : (
            <>
              {error && (
                <p className={styles.pickError} role="alert">
                  {error}
                </p>
              )}
              {presets.isError ? (
                <p className={styles.rowsLabel} role="alert">
                  The presets did not load
                </p>
              ) : (
                examples && <p className={styles.rowsLabel}>Examples</p>
              )}
              <ul className={styles.rows} aria-label={examples ? 'Examples' : 'Presets'}>
                {presets.isError
                  ? null
                  : examples
                    ? DEFAULT_ALERT_PRESETS.map((example) => (
                        <Row key={example.title} level={example.level}>
                          <button
                            type="button"
                            className={styles.rowMain}
                            disabled={send.pending}
                            onClick={() => choose(example)}
                          >
                            <RowBody preset={example} system={example.requiresSystem ? chosen : null} />
                          </button>
                          <span className={styles.rowActions}>
                            {review(example)}
                            <AddExample
                              onAdd={() =>
                                commands
                                  .create(example)
                                  .then(() => undefined, failed('Could not add the preset'))
                              }
                            />
                          </span>
                        </Row>
                      ))
                    : list.map((p) => (
                        <Row key={p.id} level={p.level}>
                          <button
                            type="button"
                            className={styles.rowMain}
                            disabled={send.pending}
                            onClick={() => choose(p)}
                          >
                            <RowBody preset={p} system={p.requiresSystem ? chosen : null} />
                          </button>
                          <span className={styles.rowActions}>{review(p)}</span>
                        </Row>
                      ))}
                <Row>
                  <button type="button" className={styles.rowMain} onClick={() => go({ kind: 'custom' })}>
                    <RowText icon={<PencilLine />} title="Custom message" body="Write your own" />
                  </button>
                </Row>
              </ul>
            </>
          )}
          <div className={styles.footerStart}>
            <Button
              size="sm"
              variant="ghost"
              icon={list.length > 0 ? <Settings2 /> : <Plus />}
              onClick={() => go(list.length > 0 ? { kind: 'manage' } : { kind: 'edit', draft: EMPTY })}
            >
              {list.length > 0 ? 'Edit presets' : 'New preset'}
            </Button>
          </div>
        </Panel>
      );
    }
  }
}

const EMPTY: SaveAlertPresetInput = { title: '', message: '', level: 'peacetime' };

/** A step of the composer: Back when there is a way back, its title, Close, and its content. */
function Panel({ title, onBack, children }: { title: string; onBack?(): void; children: ReactNode }) {
  return (
    <div className={styles.step}>
      <header className={styles.head}>
        {onBack && <IconButton size="sm" label="Back" icon={<ArrowLeft />} onClick={onBack} />}
        <DialogTitle className={styles.title}>{title}</DialogTitle>
        <DialogClose asChild>
          <IconButton size="sm" label="Close" icon={<X />} tooltip={false} className={styles.close} />
        </DialogClose>
      </header>
      {children}
    </div>
  );
}

/** One row of the composer's lists: a preset, an example, Custom message, New preset. */
function Row({ level, children }: { level?: AlertLevel | undefined; children: ReactNode }) {
  return (
    <li className={styles.row} data-level={level}>
      {children}
    </li>
  );
}

/** A row's content: its marker or icon, a title, a line under it, and what it is marked with. */
function RowText({
  icon,
  title,
  body,
  marks,
}: {
  icon: ReactNode;
  title: string;
  body?: string | undefined;
  marks?: ReactNode;
}) {
  return (
    <span className={styles.rowText}>
      <span className={styles.rowIcon} aria-hidden>
        {icon}
      </span>
      <span className={styles.presetMain}>
        <span className={styles.presetTitle}>{title}</span>
        {body && <span className={styles.presetBody}>{body}</span>}
      </span>
      {marks}
    </span>
  );
}

/** A preset as a row: its title (with the system filled in when there is one) and its message. */
function RowBody({ preset, system }: { preset: PresetShape; system: AlertSystem | null }) {
  const shown = system ? renderAlertPreset(preset, system) : { title: preset.title, body: preset.message };
  return (
    <RowText
      icon={<span className={styles.dot} data-level={preset.level} />}
      title={shown.title}
      body={shown.body}
      marks={
        <>
          {preset.level === 'strategic' && <span className={styles.strategicTag}>Strategic</span>}
          {preset.requiresSystem && <MapPin className={styles.pin} aria-label="Needs a system" />}
        </>
      }
    />
  );
}

function AddExample({ onAdd }: { onAdd(): Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return (
    <IconButton
      size="sm"
      label="Add to presets"
      tooltipSide="left"
      icon={<Plus />}
      loading={busy}
      onClick={() => {
        setBusy(true);
        void onAdd().finally(() => setBusy(false));
      }}
    />
  );
}

/** Peacetime or strategic, with what the chosen one does. */
function LevelChoice({ value, onChange }: { value: AlertLevel; onChange(level: AlertLevel): void }) {
  return (
    <div className={styles.level} data-level={value}>
      <Segmented
        aria-label="Level"
        value={value}
        onValueChange={(v) => onChange(v as AlertLevel)}
        options={LEVEL_OPTIONS}
      />
      <span className={styles.levelText}>{LEVEL_TEXT[value]}</span>
    </div>
  );
}

/** Who gets an alert, said where it is sent. */
function Reach({ mapName, level }: { mapName: string; level: AlertLevel }) {
  return (
    <p className={styles.reach}>
      <Megaphone aria-hidden />
      {level === 'strategic'
        ? `Everyone who can open ${mapName}: it appears on every viewer's map, and in the bell and on their devices.`
        : `Everyone who can open ${mapName} gets it in the bell, and as a push on devices with notifications on.`}
    </p>
  );
}

/** The details of a ping as they are typed: text, and the Formup system's id or none. */
interface Details {
  fc: string;
  formup: number | null;
  comms: string;
  doctrine: string;
}

const detailsOf = (fields: PingFields | undefined): Details => ({
  fc: fields?.fc ?? '',
  formup: fields?.formup ?? null,
  comms: fields?.comms ?? '',
  doctrine: fields?.doctrine ?? '',
});

/** What is set of the details, or undefined for none. */
function fieldsOf(d: Details): PingFields | undefined {
  const fields: PingFields = {};
  if (d.fc.trim()) fields.fc = d.fc.trim();
  if (d.formup !== null) fields.formup = d.formup;
  if (d.comms.trim()) fields.comms = d.comms.trim();
  if (d.doctrine.trim()) fields.doctrine = d.doctrine.trim();
  return hasPingFields(fields) ? fields : undefined;
}

const commsError = (d: Details) =>
  d.comms.trim() && !linksAreHttps(d.comms.trim()) ? 'Links must start with https://' : undefined;

const NO_FORMUP = 'none';

/**
 * FC, Formup, Comms and Doctrine in two columns: all optional, a preset's own filled in. FC left
 * empty is the sender's main character once anything else is set.
 */
function DetailsForm({
  value,
  onChange,
  systems,
}: {
  value: Details;
  onChange(next: Details): void;
  systems: readonly AlertSystem[];
}) {
  const me = useCachedData<MeDto | null>(meKey);
  // Left empty, an FC's ping is theirs; anyone else's has no FC.
  const fc = useContext(FcContext);
  const main = fc ? me?.characters.find((c) => c.id === me.account.mainCharacterId)?.name : undefined;
  const options = useMemo(
    () => [
      { value: NO_FORMUP, label: 'None' },
      ...systems.map((s) => ({
        value: String(s.solarSystemId),
        label: s.label === s.name ? s.name : `${s.label} (${s.name})`,
      })),
    ],
    [systems],
  );
  return (
    <div className={styles.details}>
      <Field label="FC">
        <Input
          size="sm"
          value={value.fc}
          maxLength={PING_FC_MAX}
          placeholder={main ?? ''}
          onChange={(e) => onChange({ ...value, fc: e.target.value })}
        />
      </Field>
      <Field label="Formup">
        <Select
          size="sm"
          value={value.formup === null ? NO_FORMUP : String(value.formup)}
          options={options}
          onValueChange={(v) => onChange({ ...value, formup: v === NO_FORMUP ? null : Number(v) })}
        />
      </Field>
      <Field label="Comms" error={commsError(value)}>
        <Input
          size="sm"
          value={value.comms}
          maxLength={PING_COMMS_MAX}
          placeholder="Op 1, https://…"
          onChange={(e) => onChange({ ...value, comms: e.target.value })}
        />
      </Field>
      <Field label="Doctrine">
        <Input
          size="sm"
          value={value.doctrine}
          maxLength={PING_DOCTRINE_MAX}
          onChange={(e) => onChange({ ...value, doctrine: e.target.value })}
        />
      </Field>
    </div>
  );
}

/** Why the last send failed (who may ping, too many at once), right above the Send button. */
function SendError({ error }: { error: string | null }) {
  return error ? (
    <p className={styles.sendError} role="alert">
      {error}
    </p>
  ) : null;
}

/**
 * The review before an alert goes: what it says, the system when it needs one, its details, the
 * level (the preset's own first), and who gets it.
 */
function Confirm({
  mapName,
  preset,
  systems,
  system,
  onSystem,
  canStrategic,
  busy,
  error,
  onBack,
  onSend,
  onPickOnMap,
}: {
  mapName: string;
  preset: PresetShape;
  systems: readonly AlertSystem[];
  system: number | null;
  onSystem(id: number): void;
  canStrategic: boolean;
  busy: boolean;
  error: string | null;
  onBack(): void;
  onSend(level: AlertLevel, fields: PingFields | undefined): void;
  /** Picks the system on the map, keeping what was set here. */
  onPickOnMap?(level: AlertLevel, fields: PingFields | undefined): void;
}) {
  const [level, setLevel] = useState<AlertLevel>(canStrategic ? preset.level : 'peacetime');
  const [details, setDetails] = useState(() => detailsOf(preset.fields));
  const chosen = systems.find((s) => s.solarSystemId === system) ?? null;
  const alert = renderAlertPreset(preset, preset.requiresSystem ? chosen : null, level);
  const missing = preset.requiresSystem && chosen === null;
  const options = useMemo(
    () =>
      systems.map((s) => ({
        value: String(s.solarSystemId),
        label: s.label === s.name ? s.name : `${s.label} (${s.name})`,
      })),
    [systems],
  );
  return (
    <Panel title="Send this alert?" onBack={onBack}>
      <div className={styles.body}>
        {preset.requiresSystem && (
          <div className={styles.systemField}>
            <div className={styles.systemChosen}>
              {chosen ? (
                <span className={styles.systemName}>
                  <MapPin aria-hidden />
                  <b>{chosen.label}</b>
                  {chosen.label !== chosen.name && <span>{chosen.name}</span>}
                  <CopySystemName name={chosen.name} tooltipSide="bottom" />
                </span>
              ) : (
                <span className={styles.systemNone}>No system yet</span>
              )}
              {onPickOnMap && (
                <Button size="sm" icon={<Crosshair />} onClick={() => onPickOnMap(level, fieldsOf(details))}>
                  Pick on map
                </Button>
              )}
            </div>
            <Field label="System" hideLabel>
              <Select
                size="sm"
                value={system === null ? undefined : String(system)}
                placeholder="or choose from list"
                options={options}
                onValueChange={(v) => onSystem(Number(v))}
              />
            </Field>
          </div>
        )}
        <div className={styles.preview} data-level={level}>
          <span className={styles.previewTitle}>{missing ? preset.title : alert.title}</span>
          {alert.body && <span className={styles.previewBody}>{alert.body}</span>}
        </div>
        <DetailsForm value={details} onChange={setDetails} systems={systems} />
        {canStrategic && <LevelChoice value={level} onChange={setLevel} />}
        <Reach mapName={mapName} level={level} />
        <SendError error={error} />
      </div>
      <div className={styles.footer}>
        <Button size="sm" variant="ghost" onClick={onBack}>
          Back
        </Button>
        <Button
          size="sm"
          variant={level === 'strategic' ? 'danger' : 'primary'}
          icon={<Megaphone />}
          disabled={missing || !!commsError(details)}
          loading={busy}
          onClick={() => onSend(level, fieldsOf(details))}
        >
          {level === 'strategic' ? 'Send strategic ping' : 'Send alert'}
        </Button>
      </div>
    </Panel>
  );
}

/** A message of one's own, at either level, with the same details as a preset. */
function CustomAlert({
  mapName,
  systems,
  initial,
  solarSystemId = null,
  canStrategic,
  busy,
  error,
  onBack,
  onSend,
}: {
  mapName: string;
  systems: readonly AlertSystem[];
  /** Written already (a signature's ping); still the pilot's to change. */
  initial?: AlertComposerRequest['message'] | undefined;
  /** The system the message is about (sent with it, so it opens there). */
  solarSystemId?: number | null;
  canStrategic: boolean;
  busy: boolean;
  error: string | null;
  onBack(): void;
  onSend(alert: SendAlertRequest): void;
}) {
  const [title, setTitle] = useState(initial?.title ?? '');
  const [body, setBody] = useState(initial?.body ?? '');
  const [level, setLevel] = useState<AlertLevel>('peacetime');
  const [details, setDetails] = useState(() => detailsOf(undefined));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim() || commsError(details)) return;
    const fields = fieldsOf(details);
    onSend({
      title: title.trim(),
      body: body.trim(),
      level,
      severity: ALERT_LEVEL_SEVERITY[level],
      ...(solarSystemId ? { solarSystemId } : {}),
      ...(fields ? { fields } : {}),
    });
  };
  return (
    <Panel title="Custom message" onBack={onBack}>
      <form className={styles.body} onSubmit={submit}>
        <Field label="What">
          <Input
            value={title}
            maxLength={80}
            placeholder="Hostiles in home, Loki fleet"
            autoFocus
            onChange={(e) => setTitle(e.target.value)}
          />
        </Field>
        <Field label="Details" optional>
          <Textarea value={body} maxLength={500} rows={3} onChange={(e) => setBody(e.target.value)} />
        </Field>
        <DetailsForm value={details} onChange={setDetails} systems={systems} />
        {canStrategic && <LevelChoice value={level} onChange={setLevel} />}
        <Reach mapName={mapName} level={level} />
        <SendError error={error} />
        <div className={styles.footer}>
          <Button type="button" size="sm" variant="ghost" onClick={onBack}>
            Back
          </Button>
          <Button
            type="submit"
            size="sm"
            variant={level === 'strategic' ? 'danger' : 'primary'}
            icon={<Megaphone />}
            disabled={!title.trim() || !!commsError(details)}
            loading={busy}
          >
            {level === 'strategic' ? 'Send strategic ping' : 'Send alert'}
          </Button>
        </div>
      </form>
    </Panel>
  );
}

function PresetEditor({
  preset,
  draft,
  systems,
  onCancel,
  onSave,
}: {
  preset?: AlertPresetDto | undefined;
  draft?: SaveAlertPresetInput | undefined;
  systems: readonly AlertSystem[];
  onCancel(): void;
  onSave(value: SaveAlertPresetInput): Promise<void>;
}) {
  const start = preset ?? draft;
  const [title, setTitle] = useState(start?.title ?? '');
  const [message, setMessage] = useState(start?.message ?? '');
  const [level, setLevel] = useState<AlertLevel>(start?.level ?? 'peacetime');
  const [requiresSystem, setRequiresSystem] = useState(start?.requiresSystem ?? false);
  const [details, setDetails] = useState(() => detailsOf(preset?.fields));
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim() || busy || commsError(details)) return;
    setBusy(true);
    const fields = fieldsOf(details);
    await onSave({
      title: title.trim(),
      message: message.trim(),
      level,
      requiresSystem,
      ...(fields ? { fields } : {}),
    });
    setBusy(false);
  };
  return (
    <Panel title={preset ? 'Edit preset' : 'New preset'} onBack={onCancel}>
      <form className={styles.body} onSubmit={(e) => void submit(e)}>
        <Field label="Title" hint={`${ALERT_PRESET_SYSTEM} puts in the system's name`}>
          <Input
            value={title}
            maxLength={ALERT_PRESET_TITLE_MAX}
            placeholder={`Hostiles in ${ALERT_PRESET_SYSTEM}`}
            autoFocus
            onChange={(e) => setTitle(e.target.value)}
          />
        </Field>
        <Field label="Message" optional>
          <Textarea value={message} maxLength={400} rows={3} onChange={(e) => setMessage(e.target.value)} />
        </Field>
        <DetailsForm value={details} onChange={setDetails} systems={systems} />
        <LevelChoice value={level} onChange={setLevel} />
        <Checkbox
          checked={requiresSystem}
          onCheckedChange={(on) => setRequiresSystem(on === true)}
          label="Needs a system"
        />
        <div className={styles.footer}>
          <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            type="submit"
            size="sm"
            variant="primary"
            disabled={!title.trim() || !!commsError(details)}
            loading={busy}
          >
            Save preset
          </Button>
        </div>
      </form>
    </Panel>
  );
}

function RemovePreset({ preset, onRemove }: { preset: AlertPresetDto; onRemove(): Promise<unknown> }) {
  const [confirming, setConfirming] = useState(false);
  return (
    <>
      <IconButton
        size="sm"
        label="Remove preset…"
        tooltipSide="left"
        icon={<Trash2 />}
        onClick={() => setConfirming(true)}
      />
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Remove this preset?"
        description={`"${preset.title}" goes for everyone on the map.`}
        confirmLabel="Remove preset"
        tone="danger"
        onConfirm={async () => {
          await onRemove();
        }}
      />
    </>
  );
}
