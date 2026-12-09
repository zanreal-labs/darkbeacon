'use client';

import {
  createContext,
  Fragment,
  useContext,
  useEffect,
  useEffectEvent,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import {
  ArrowLeft,
  Check,
  Crosshair,
  MapPin,
  Megaphone,
  Pencil,
  Plus,
  Settings2,
  Trash2,
  X,
} from 'lucide-react';
import {
  ALERT_LEVEL_SEVERITY,
  buildPath,
  routes,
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
  type CharacterPresenceDto,
  type MeDto,
  type PingFields,
  type SaveAlertPresetInput,
  type SendAlertRequest,
} from '@darkbeacon/shared';
import { useQuery } from '@tanstack/react-query';
import { DiscordPrompt } from '../../components/DiscordPrompt';
import { api, ApiError } from '../../lib/api';
import { hereForReturn } from '../../lib/scope-health';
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
  characterPortraitUrl,
  Kbd,
  SearchPicker,
  Select,
  SkeletonRows,
  Textarea,
  useToast,
  type PickerOption,
} from '../../ui';
import {
  OPEN_ALERT_EVENT,
  useAlertPresetCommands,
  useAlertPresets,
  useMapFcs,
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

/** The two levels, peacetime first (the quiet one is the default), and what each does. */
const LEVELS: Array<{ value: AlertLevel; label: string; line: string }> = [
  { value: 'peacetime', label: 'Peacetime', line: 'In the bell and as a push' },
  { value: 'strategic', label: 'Strategic', line: "On everyone's map for 5 minutes" },
];

export type PresetShape = Pick<AlertPresetDto, 'title' | 'message' | 'level' | 'requiresSystem'> & {
  fields?: PingFields | undefined;
  /** The map's preset it is (absent for an example): "Save preset" writes over it. */
  id?: string;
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
 * or a signature's "Ping" open it too: always the same modal, centred on wider screens and a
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
  // A message to start from (a signature's "Ping"): Custom message, filled in.
  const [message, setMessage] = useState<AlertComposerRequest['message'] | null>(null);
  // A system picked through the pick bar's search that is not on the map: offered with the others.
  const [offMap, setOffMap] = useState<AlertSystem | null>(null);
  const choices = useMemo(
    () =>
      offMap && !systems.some((s) => s.solarSystemId === offMap.solarSystemId)
        ? [offMap, ...systems]
        : systems,
    [offMap, systems],
  );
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
        setOffMap(system);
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
      setOffMap(null);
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
        label="Ping"
        shortcut="A"
        tooltipSide="bottom"
        icon={<Megaphone />}
        aria-haspopup="dialog"
        onClick={() => {
          opener.current = { from: button.current, returnFocus: null, system: null };
          setAsked(null);
          setMessage(null);
          setOffMap(null);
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
              systems={choices}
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

/** The map the composer pings, and whether the sender is one of its FCs (an empty FC is them). */
const ComposerContext = createContext<{ mapId: string; isFc: boolean }>({ mapId: '', isFc: false });

/**
 * The composer, with as few taps as can be: a preset goes out on its tap (the system selected on
 * the map, or the one whose menu asked, filled in; with none, the next tap on a system picks it),
 * with Undo in the toast that says it went. Its pencil reviews it first (details, level, system);
 * Custom message is a short form sent with Enter.
 */
export function AlertComposer(props: ComposerProps) {
  return (
    <ComposerContext.Provider value={{ mapId: props.mapId, isFc: props.isFc ?? false }}>
      <ComposerSteps {...props} />
    </ComposerContext.Provider>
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
  // "Customize": the review, its text ready to change for this ping (and to keep, if wanted).
  const customize = (preset: PresetShape) => (
    <Button size="sm" variant="secondary" onClick={() => go({ kind: 'confirm', preset })}>
      Customize
    </Button>
  );
  // Keys 1 to 9 pick the rows in their order (Custom message after the presets), as a tap would;
  // never while typing.
  const numbered: Array<() => void> =
    step.kind === 'pick' && !presets.isPending && !presets.isError
      ? [
          ...(presets.isSuccess && (presets.data ?? []).length === 0
            ? DEFAULT_ALERT_PRESETS
            : (presets.data ?? [])
          ).map((p) => () => choose(p)),
          () => go({ kind: 'custom' }),
        ].slice(0, 9)
      : [];
  const onNumber = useEffectEvent((e: KeyboardEvent) => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || !/^[1-9]$/.test(e.key)) return;
    const el = e.target as HTMLElement | null;
    if (el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))) return;
    const run = numbered[Number(e.key) - 1];
    if (!run) return;
    e.preventDefault();
    run();
  });
  // Captured: the dialog keeps its keys from the map below it.
  useEffect(() => {
    window.addEventListener('keydown', onNumber, true);
    return () => window.removeEventListener('keydown', onNumber, true);
  }, []);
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
          preset={step.preset}
          systems={systems}
          system={system}
          onSystem={setSystem}
          canStrategic={canStrategic}
          busy={send.pending}
          error={error}
          onBack={() => go({ kind: 'pick' })}
          onSave={async (value, asNew) => {
            try {
              const id = step.preset.id;
              if (asNew || !id) await commands.create(value);
              else await commands.update(id, value);
              toast({ title: asNew || !id ? 'Saved as a new preset' : 'Preset saved', tone: 'success' });
              return true;
            } catch (e) {
              failed('Could not save the preset')(e);
              return false;
            }
          }}
          onSend={(level, fields, text) =>
            deliver({
              ...renderAlertPreset({ ...step.preset, fields }, chosen, level),
              // Changed in the review: this ping only, the preset stays as it is.
              ...(text ? { title: text.title.trim(), body: text.body.trim() } : {}),
            })
          }
          {...(onPick
            ? {
                onPickOnMap: (level: AlertLevel, fields: PingFields | undefined, text: PingText | null) =>
                  onPick({
                    preset: {
                      ...step.preset,
                      ...(text ? { title: text.title, message: text.body } : {}),
                      level,
                      ...(fields ? { fields } : { fields: undefined }),
                    },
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
        <Panel title="Ping">
          {presets.isPending ? (
            <SkeletonRows count={3} avatar={false} />
          ) : (
            <>
              <DiscordPrompt mapId={mapId} returnTo={hereForReturn()} className={styles.discordPrompt} />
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
                    ? DEFAULT_ALERT_PRESETS.map((example, i) => (
                        <Row key={example.title} level={example.level}>
                          <button
                            type="button"
                            className={styles.rowMain}
                            disabled={send.pending}
                            onClick={() => choose(example)}
                          >
                            <RowBody
                              preset={example}
                              system={example.requiresSystem ? chosen : null}
                              number={i + 1}
                            />
                          </button>
                          <div className={styles.rowFoot}>
                            {customize(example)}
                            <AddExample
                              onAdd={() =>
                                commands
                                  .create(example)
                                  .then(() => undefined, failed('Could not add the preset'))
                              }
                            />
                          </div>
                        </Row>
                      ))
                    : list.map((p, i) => (
                        <Row key={p.id} level={p.level}>
                          <button
                            type="button"
                            className={styles.rowMain}
                            disabled={send.pending}
                            onClick={() => choose(p)}
                          >
                            <RowBody preset={p} system={p.requiresSystem ? chosen : null} number={i + 1} />
                          </button>
                          <div className={styles.rowFoot}>{customize(p)}</div>
                        </Row>
                      ))}
                <Row>
                  <button type="button" className={styles.rowMain} onClick={() => go({ kind: 'custom' })}>
                    <RowText
                      icon={
                        <RowNumber number={(examples ? DEFAULT_ALERT_PRESETS.length : list.length) + 1} />
                      }
                      title="Custom message"
                      body="Write your own"
                    />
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
  title: ReactNode;
  body?: ReactNode;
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

/** A row's key (1 to 9) as a chip, in the level's colour; past 9 a dot of that colour. */
function RowNumber({ number, level }: { number: number | undefined; level?: AlertLevel }) {
  return number !== undefined && number <= 9 ? (
    <Kbd>{number}</Kbd>
  ) : (
    <span className={styles.dot} data-level={level} />
  );
}

/** A title with "{system}" still in it: the place shown as a muted "system", never the braces. */
function WithPlace({ title }: { title: string }) {
  const parts = title.split(ALERT_PRESET_SYSTEM);
  return parts.map((part, i) => (
    <Fragment key={i}>
      {i > 0 && <span className={styles.placeholder}>system</span>}
      {part}
    </Fragment>
  ));
}

/** A ping's title and message as changed in the review (this ping only). */
interface PingText {
  title: string;
  body: string;
}

/** Fields changed in the review; null where they still follow the preset (and its system). */
interface TextEdit {
  title: string | null;
  body: string | null;
}

/** True when the preset's text says where its system goes ("{system}"). */
const namesItsPlace = (preset: PresetShape) =>
  `${preset.title}\n${preset.message}`.includes(ALERT_PRESET_SYSTEM);

/**
 * A preset's text before its system is picked: a muted "pick a system" where the name will go
 * (after the title when it does not say where).
 */
function MissingPlace({ template, append = false }: { template: string; append?: boolean }) {
  const pick = <span className={styles.pickPlace}>pick a system</span>;
  if (append)
    return (
      <>
        {template}: {pick}
      </>
    );
  return template.split(ALERT_PRESET_SYSTEM).map((part, i) => (
    <Fragment key={i}>
      {i > 0 && pick}
      {part}
    </Fragment>
  ));
}

/**
 * A preset as a row: its number (the key that picks it), its title (with the system filled in when
 * there is one) and its message.
 */
function RowBody({
  preset,
  system,
  number,
}: {
  preset: PresetShape;
  system: AlertSystem | null;
  number?: number;
}) {
  const shown = system ? renderAlertPreset(preset, system) : { title: preset.title, body: preset.message };
  return (
    <RowText
      icon={<RowNumber number={number} level={preset.level} />}
      title={<WithPlace title={shown.title} />}
      body={shown.body ? <WithPlace title={shown.body} /> : undefined}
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

/** Peacetime or strategic: two cards, the chosen one filled (red for strategic) with a check. */
function LevelChoice({ value, onChange }: { value: AlertLevel; onChange(level: AlertLevel): void }) {
  const id = useId();
  return (
    <div className={styles.levels} role="radiogroup" aria-label="Level">
      {LEVELS.map((l) => (
        <button
          key={l.value}
          type="button"
          role="radio"
          aria-checked={value === l.value}
          aria-label={l.label}
          aria-describedby={`${id}-${l.value}`}
          className={styles.levelCard}
          data-level={l.value}
          onClick={() => onChange(l.value)}
        >
          <span className={styles.levelName}>
            {l.label}
            {value === l.value && <Check aria-hidden />}
          </span>
          <span id={`${id}-${l.value}`} className={styles.levelLine}>
            {l.line}
          </span>
        </button>
      ))}
    </div>
  );
}

/** The sender's main character: a ping's FC unless they name another. */
function useMain(): { id: number; name: string } | null {
  const me = useCachedData<MeDto | null>(meKey);
  return me?.characters.find((c) => c.id === me.account.mainCharacterId) ?? null;
}

const useMainName = () => useMain()?.name ?? null;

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
        <FcPicker value={value.fc} onChange={(fc) => onChange({ ...value, fc })} />
      </Field>
      <Field label="Formup">
        <Select
          value={value.formup === null ? NO_FORMUP : String(value.formup)}
          options={options}
          onValueChange={(v) => onChange({ ...value, formup: v === NO_FORMUP ? null : Number(v) })}
        />
      </Field>
      <Field label="Comms" error={commsError(value)}>
        <Input
          value={value.comms}
          maxLength={PING_COMMS_MAX}
          placeholder="Op 1 or a link"
          onChange={(e) => onChange({ ...value, comms: e.target.value })}
        />
      </Field>
      <Field label="Doctrine">
        <Input
          value={value.doctrine}
          maxLength={PING_DOCTRINE_MAX}
          onChange={(e) => onChange({ ...value, doctrine: e.target.value })}
        />
      </Field>
    </div>
  );
}

/** A name the FC picker offers; `typed` is free text as written ("Use ..."). */
type FcOption = PickerOption & { typed?: string };

/**
 * The FC as a list of names with their portraits while typing: my main first, then the map's FCs,
 * then its characters, and whatever was typed for anyone else. Arrows move, Enter picks.
 */
function FcPicker({ value, onChange }: { value: string; onChange(fc: string): void }) {
  const { mapId } = useContext(ComposerContext);
  const main = useMain();
  const fcs = useMapFcs(mapId || null);
  const people = useQuery({
    queryKey: ['presence', mapId],
    queryFn: () => api<CharacterPresenceDto[]>(buildPath(routes.tracking.characters.path, { mapId })),
    enabled: !!mapId,
    staleTime: 30_000,
    retry: false,
  });
  // My main first, then the map's FCs, then everyone else on it; with their portraits (CCP's image
  // server) where a character is known (an FC named as a person has none).
  const known = useMemo(() => {
    const list = new Map<string, number | null>();
    const add = (name: string, id: number | null) => {
      if (!list.has(name) || (list.get(name) === null && id !== null)) list.set(name, id);
    };
    if (main) add(main.name, main.id);
    for (const f of fcs.data ?? []) add(f.name, f.subjectKind === 'character' ? Number(f.subjectId) : null);
    for (const c of people.data ?? []) add(c.name, c.characterId);
    return list;
  }, [main, fcs.data, people.data]);
  const names = useMemo(() => [...known.keys()], [known]);
  const option = (name: string): FcOption => {
    const id = known.get(name);
    return { key: name, label: name, imageUrl: id ? characterPortraitUrl(id, 64) : null };
  };
  const search = async (text: string) => {
    const typed = text.trim().slice(0, PING_FC_MAX);
    const q = typed.toLowerCase();
    const options: FcOption[] = names
      .filter((n) => n.toLowerCase().includes(q))
      .slice(0, 8)
      .map(option);
    if (typed && !names.some((n) => n.toLowerCase() === q))
      options.push({ key: `typed:${typed}`, label: `Use "${typed}"`, typed });
    return { options };
  };
  return (
    <SearchPicker<FcOption>
      value={value ? (known.has(value) ? option(value) : { key: value, label: value }) : null}
      onChange={(o) => onChange(o ? (o.typed ?? o.label) : '')}
      search={search}
      cacheKey={['ping-fc', mapId, names]}
      minLength={0}
      debounce={0}
      clearLabel="Another FC"
      avatarSize={20}
      empty="No one by that name"
      aria-label="FC"
    />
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
  preset,
  systems,
  system,
  onSystem,
  canStrategic,
  busy,
  error,
  onBack,
  onSave,
  onSend,
  onPickOnMap,
}: {
  preset: PresetShape;
  systems: readonly AlertSystem[];
  system: number | null;
  onSystem(id: number): void;
  canStrategic: boolean;
  busy: boolean;
  error: string | null;
  onBack(): void;
  /** Keeps what was changed as the preset (or `asNew`, as another); true once saved. */
  onSave?(value: SaveAlertPresetInput, asNew: boolean): Promise<boolean>;
  onSend(level: AlertLevel, fields: PingFields | undefined, text: PingText | null): void;
  /** Picks the system on the map, keeping what was set here. */
  onPickOnMap?(level: AlertLevel, fields: PingFields | undefined, text: PingText | null): void;
}) {
  const [level, setLevel] = useState<AlertLevel>(canStrategic ? preset.level : 'peacetime');
  const main = useMainName();
  // The FC is the sender's main unless the preset names one; Formup follows the picked system
  // until it is chosen here (the same system is never picked twice).
  const [start] = useState(() => ({ ...detailsOf(preset.fields), fc: preset.fields?.fc ?? main ?? '' }));
  const [details, setDetails] = useState(start);
  const [formupSet, setFormupSet] = useState(preset.fields?.formup != null);
  // The title and message as changed for this ping; a field left as it was (null) still follows the
  // preset, so picking the system later still fills it in.
  const [edit, setEdit] = useState<TextEdit>({ title: null, body: null });
  const changed = edit.title !== null || edit.body !== null;
  // What the preset is as last kept: Save shows only while something differs from it.
  const [kept, setKept] = useState(() => ({
    edit: { title: null, body: null } as TextEdit,
    level: canStrategic ? preset.level : 'peacetime',
    details: JSON.stringify(start),
  }));
  // What the preset would keep: Formup only when chosen here.
  const keep = { ...details, formup: formupSet ? details.formup : (preset.fields?.formup ?? null) };
  const differs =
    edit.title !== kept.edit.title ||
    edit.body !== kept.edit.body ||
    level !== kept.level ||
    JSON.stringify(keep) !== kept.details;
  const [saving, setSaving] = useState<'save' | 'new' | null>(null);
  const chosen = systems.find((s) => s.solarSystemId === system) ?? null;
  const shown =
    formupSet || !preset.requiresSystem ? details : { ...details, formup: chosen?.solarSystemId ?? null };
  const alert = renderAlertPreset(preset, preset.requiresSystem ? chosen : null, level);
  const missing = preset.requiresSystem && chosen === null;
  // What goes out: the changed fields, the rest as the preset writes them.
  const text: PingText | null = changed
    ? { title: edit.title ?? alert.title, body: edit.body ?? alert.body ?? '' }
    : null;
  const options = useMemo(
    () =>
      systems.map((s) => ({
        value: String(s.solarSystemId),
        label: s.label === s.name ? s.name : `${s.label} (${s.name})`,
      })),
    [systems],
  );
  // A changed text kept as a preset: the system's name goes back to "{system}".
  const template = (value: string | null, fallback: string) =>
    value === null
      ? fallback
      : preset.requiresSystem && chosen
        ? value.split(chosen.name).join(ALERT_PRESET_SYSTEM)
        : value;
  const save = async (asNew: boolean) => {
    if (!onSave) return;
    const fields = fieldsOf(keep);
    setSaving(asNew ? 'new' : 'save');
    const ok = await onSave(
      {
        title: template(edit.title, preset.title).trim().slice(0, ALERT_PRESET_TITLE_MAX),
        message: template(edit.body, preset.message).trim().slice(0, 400),
        level,
        requiresSystem: preset.requiresSystem,
        ...(fields ? { fields } : {}),
      },
      asNew,
    );
    setSaving(null);
    if (ok) setKept({ edit, level, details: JSON.stringify(keep) });
  };
  return (
    <Panel title="Ping" onBack={onBack}>
      <div className={styles.body}>
        {canStrategic && <LevelChoice value={level} onChange={setLevel} />}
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
                <Button
                  size="sm"
                  icon={<Crosshair />}
                  onClick={() =>
                    onPickOnMap(
                      level,
                      fieldsOf(shown),
                      changed
                        ? { title: edit.title ?? preset.title, body: edit.body ?? preset.message }
                        : null,
                    )
                  }
                >
                  Pick on map
                </Button>
              )}
            </div>
            <Field label="System" hideLabel>
              <Select
                value={system === null ? undefined : String(system)}
                placeholder="or choose from list"
                options={options}
                onValueChange={(v) => onSystem(Number(v))}
              />
            </Field>
          </div>
        )}
        <div className={styles.preview}>
          <span className={styles.previewTitle}>
            <span className={styles.dot} data-level={level} aria-hidden />
            <span>
              {edit.title ??
                (missing ? (
                  <MissingPlace template={preset.title} append={!namesItsPlace(preset)} />
                ) : (
                  alert.title
                ))}
            </span>
          </span>
          {(edit.body ?? preset.message) && (
            <span className={styles.previewBody}>
              {edit.body ?? (missing ? <MissingPlace template={preset.message} /> : alert.body)}
            </span>
          )}
        </div>
        <Field label="What">
          <Input
            value={edit.title ?? alert.title}
            maxLength={80}
            onChange={(e) => setEdit({ ...edit, title: e.target.value })}
          />
        </Field>
        <Field label="Message" optional>
          <Textarea
            value={edit.body ?? alert.body ?? ''}
            maxLength={500}
            rows={3}
            onChange={(e) => setEdit({ ...edit, body: e.target.value })}
          />
        </Field>
        <DetailsForm
          value={shown}
          onChange={(next) => {
            if (next.formup !== shown.formup) setFormupSet(true);
            setDetails(next);
          }}
          systems={systems}
        />
        <SendError error={error} />
      </div>
      <div className={styles.footer}>
        {onSave && differs && (
          <>
            {preset.id && (
              <Button
                size="sm"
                variant="secondary"
                loading={saving === 'save'}
                disabled={saving !== null || !!commsError(details)}
                onClick={() => void save(false)}
              >
                Save preset
              </Button>
            )}
            <Button
              size="sm"
              variant="secondary"
              loading={saving === 'new'}
              disabled={saving !== null || !!commsError(details)}
              onClick={() => void save(true)}
            >
              Save as new preset
            </Button>
          </>
        )}
        <Button
          size="sm"
          variant="primary"
          icon={<Megaphone />}
          disabled={missing || !!commsError(details) || (text !== null && !text.title.trim())}
          loading={busy}
          onClick={() => onSend(level, fieldsOf(shown), text)}
        >
          Ping
        </Button>
      </div>
    </Panel>
  );
}

/** A message of one's own, at either level, with the same details as a preset. */
function CustomAlert({
  systems,
  initial,
  solarSystemId = null,
  canStrategic,
  busy,
  error,
  onBack,
  onSend,
}: {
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
  const main = useMainName();
  // The FC is the sender's main; Formup is the system the message is about, both editable.
  const [details, setDetails] = useState(() => ({
    ...detailsOf(undefined),
    fc: main ?? '',
    formup: solarSystemId ?? null,
  }));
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
        {canStrategic && <LevelChoice value={level} onChange={setLevel} />}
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
        <SendError error={error} />
        <div className={styles.footer}>
          <Button
            type="submit"
            size="sm"
            variant="primary"
            icon={<Megaphone />}
            disabled={!title.trim() || !!commsError(details)}
            loading={busy}
          >
            Ping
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
        <LevelChoice value={level} onChange={setLevel} />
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
        label="Remove preset"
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
