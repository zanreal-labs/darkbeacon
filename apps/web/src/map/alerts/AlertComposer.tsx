'use client';

import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowLeft, MapPin, Megaphone, Pencil, PencilLine, Plus, Settings2, Trash2 } from 'lucide-react';
import {
  ALERT_LEVEL_SEVERITY,
  ALERT_PRESET_SYSTEM,
  ALERT_PRESET_TITLE_MAX,
  renderAlertPreset,
  type AlertLevel,
  type AlertPresetDto,
  type SaveAlertPresetInput,
  type SendAlertRequest,
} from '@darkbeacon/shared';
import { ApiError } from '../../lib/api';
import {
  Button,
  Checkbox,
  ConfirmDialog,
  Field,
  IconButton,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Segmented,
  Select,
  SkeletonRows,
  Textarea,
  useToast,
} from '../../ui';
import { OPEN_ALERT_EVENT, useAlertPresetCommands, useAlertPresets, useSendAlert } from './api';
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

/** Shown while a map has no presets, as a start: nothing is saved until someone adds one. */
export const EXAMPLE_PRESETS: readonly SaveAlertPresetInput[] = [
  {
    title: `Hostiles in ${ALERT_PRESET_SYSTEM}`,
    message: 'Dock up or stay aligned until the all clear.',
    level: 'strategic',
    requiresSystem: true,
  },
  {
    title: `Form up in ${ALERT_PRESET_SYSTEM}`,
    message: 'Fleet is forming, x up in fleet chat.',
    level: 'peacetime',
    requiresSystem: true,
  },
  {
    title: 'Rolling the static',
    message: 'Stay out of the hole until it is gone.',
    level: 'peacetime',
    requiresSystem: false,
  },
];

type PresetShape = Pick<AlertPresetDto, 'title' | 'message' | 'level' | 'requiresSystem'>;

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
  className?: string;
}

/**
 * Alert the map: the top bar's megaphone (and A on the map). One tap opens the map's presets, a
 * second picks one, a third sends it from a short review that says who it reaches and at which
 * level; a preset that needs a system starts with the selected one (or the one whose menu asked)
 * and puts its real name in. A custom message is always there, and members keep the presets from
 * the same place. The bell's "Alert everyone" and a system's "Ping about this system" open it too.
 */
export function AlertButton({ mapId, mapName, systems, selected, className }: Props) {
  const [open, setOpen] = useState(false);
  const [asked, setAsked] = useState<number | null>(null);

  useEffect(() => {
    const onOpen = (e: Event) => {
      setAsked((e as CustomEvent<{ solarSystemId?: number }>).detail?.solarSystemId ?? null);
      setOpen(true);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.key.toLowerCase() !== 'a') return;
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))) return;
      e.preventDefault();
      setAsked(null);
      setOpen((o) => !o);
    };
    window.addEventListener(OPEN_ALERT_EVENT, onOpen);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener(OPEN_ALERT_EVENT, onOpen);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setAsked(null);
      }}
    >
      <PopoverTrigger asChild>
        <IconButton
          variant="secondary"
          className={className}
          label="Alert the map (A)"
          tooltipSide="bottom"
          icon={<Megaphone />}
          data-open={open || undefined}
        />
      </PopoverTrigger>
      <PopoverContent
        width={360}
        side="bottom"
        align="end"
        className={styles.panel}
        aria-label="Alert the map"
      >
        {open && (
          <AlertComposer
            mapId={mapId}
            mapName={mapName}
            systems={systems}
            initialSystem={asked ?? selected}
            onDone={() => setOpen(false)}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}

export function AlertComposer({
  mapId,
  mapName,
  systems,
  initialSystem,
  onDone,
}: {
  mapId: string;
  mapName: string;
  systems: readonly AlertSystem[];
  initialSystem: number | null;
  onDone(): void;
}) {
  const toast = useToast();
  const presets = useAlertPresets(mapId);
  const commands = useAlertPresetCommands(mapId);
  const send = useSendAlert(mapId);
  const [step, setStep] = useState<Step>({ kind: 'pick' });
  const [system, setSystem] = useState<number | null>(
    initialSystem !== null && systems.some((s) => s.solarSystemId === initialSystem) ? initialSystem : null,
  );
  const chosen = systems.find((s) => s.solarSystemId === system) ?? null;

  const deliver = (alert: SendAlertRequest) =>
    send.mutate(alert, {
      onSuccess: () => {
        toast({ title: 'Alert sent', description: `Everyone on ${mapName} gets it.`, tone: 'success' });
        onDone();
      },
      onError: (error) =>
        toast({
          title: 'Could not send the alert',
          description: error instanceof ApiError ? error.message : 'Network error',
          tone: 'danger',
        }),
    });
  const failed = (what: string) => (error: unknown) =>
    toast({
      title: what,
      description: error instanceof ApiError ? error.message : 'Network error',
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
          busy={send.isPending}
          onBack={() => setStep({ kind: 'pick' })}
          onSend={(level) => deliver(renderAlertPreset(step.preset, chosen, level))}
        />
      );
    case 'custom':
      return (
        <CustomAlert
          mapName={mapName}
          busy={send.isPending}
          onBack={() => setStep({ kind: 'pick' })}
          onSend={deliver}
        />
      );
    case 'manage':
      return (
        <Panel title="Presets" onBack={() => setStep({ kind: 'pick' })}>
          <ul className={styles.list}>
            {(presets.data ?? []).map((p) => (
              <li key={p.id} className={styles.manageRow}>
                <PresetText preset={p} system={null} />
                <IconButton
                  size="sm"
                  label="Edit preset"
                  tooltipSide="left"
                  icon={<Pencil />}
                  onClick={() => setStep({ kind: 'edit', preset: p })}
                />
                <RemovePreset
                  preset={p}
                  onRemove={() => commands.remove(p.id).catch(failed('Could not remove the preset'))}
                />
              </li>
            ))}
          </ul>
          <div className={styles.footer}>
            <Button size="sm" icon={<Plus />} onClick={() => setStep({ kind: 'edit' })}>
              New preset
            </Button>
          </div>
        </Panel>
      );
    case 'edit':
      return (
        <PresetEditor
          preset={step.preset}
          draft={step.draft}
          onCancel={() => setStep(step.draft ? { kind: 'pick' } : { kind: 'manage' })}
          onSave={async (value) => {
            try {
              if (step.preset) await commands.update(step.preset.id, value);
              else await commands.create(value);
              setStep(step.draft ? { kind: 'pick' } : { kind: 'manage' });
            } catch (error) {
              failed('Could not save the preset')(error);
            }
          }}
        />
      );
    case 'pick':
      return (
        <Panel title={`Alert everyone on ${mapName}`}>
          {presets.isPending ? (
            <SkeletonRows count={3} avatar={false} />
          ) : (presets.data ?? []).length === 0 ? (
            <Examples
              onAdd={(example) =>
                commands.create(example).then(() => undefined, failed('Could not add the preset'))
              }
              onEdit={(example) => setStep({ kind: 'edit', draft: example })}
            />
          ) : (
            <ul className={styles.list} aria-label="Presets">
              {presets.data!.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    className={styles.preset}
                    data-level={p.level}
                    onClick={() => setStep({ kind: 'confirm', preset: p })}
                  >
                    <PresetText preset={p} system={p.requiresSystem ? chosen : null} />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className={styles.footer}>
            <Button
              size="sm"
              variant="ghost"
              icon={<PencilLine />}
              onClick={() => setStep({ kind: 'custom' })}
            >
              Custom message
            </Button>
            {(presets.data ?? []).length > 0 && (
              <Button
                size="sm"
                variant="ghost"
                icon={<Settings2 />}
                onClick={() => setStep({ kind: 'manage' })}
              >
                Edit presets
              </Button>
            )}
          </div>
        </Panel>
      );
  }
}

/** A step of the composer: a title (with Back when there is a way back) and its content. */
function Panel({ title, onBack, children }: { title: string; onBack?(): void; children: ReactNode }) {
  return (
    <div className={styles.step}>
      <header className={styles.head}>
        {onBack && <IconButton size="sm" label="Back" icon={<ArrowLeft />} onClick={onBack} />}
        <h2>{title}</h2>
      </header>
      {children}
    </div>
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

/** A preset as a row: its title (with the system filled in when there is one) and its message. */
function PresetText({ preset, system }: { preset: PresetShape; system: AlertSystem | null }) {
  const shown = system ? renderAlertPreset(preset, system) : { title: preset.title, body: preset.message };
  return (
    <span className={styles.presetText}>
      <span className={styles.dot} data-level={preset.level} aria-hidden />
      <span className={styles.presetMain}>
        <span className={styles.presetTitle}>{shown.title}</span>
        {shown.body && <span className={styles.presetBody}>{shown.body}</span>}
      </span>
      {preset.level === 'strategic' && <span className={styles.strategicTag}>Strategic</span>}
      {preset.requiresSystem && <MapPin className={styles.pin} aria-label="Needs a system" />}
    </span>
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

/**
 * The review before an alert goes: what it says, the system when it needs one, the level (the
 * preset's own first), and who gets it.
 */
function Confirm({
  mapName,
  preset,
  systems,
  system,
  onSystem,
  busy,
  onBack,
  onSend,
}: {
  mapName: string;
  preset: PresetShape;
  systems: readonly AlertSystem[];
  system: number | null;
  onSystem(id: number): void;
  busy: boolean;
  onBack(): void;
  onSend(level: AlertLevel): void;
}) {
  const [level, setLevel] = useState<AlertLevel>(preset.level);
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
          <Field label="System">
            <Select
              size="sm"
              value={system === null ? undefined : String(system)}
              placeholder="Pick a system"
              options={options}
              onValueChange={(v) => onSystem(Number(v))}
            />
          </Field>
        )}
        <div className={styles.preview} data-level={level}>
          <span className={styles.previewTitle}>{missing ? preset.title : alert.title}</span>
          {alert.body && <span className={styles.previewBody}>{alert.body}</span>}
        </div>
        <LevelChoice value={level} onChange={setLevel} />
        <Reach mapName={mapName} level={level} />
      </div>
      <div className={styles.footer}>
        <Button size="sm" variant="ghost" onClick={onBack}>
          Back
        </Button>
        <Button
          size="sm"
          variant={level === 'strategic' ? 'danger' : 'primary'}
          icon={<Megaphone />}
          disabled={missing}
          loading={busy}
          onClick={() => onSend(level)}
        >
          {level === 'strategic' ? 'Send strategic ping' : 'Send alert'}
        </Button>
      </div>
    </Panel>
  );
}

/** A message of one's own, as the bell always offered it, at either level. */
function CustomAlert({
  mapName,
  busy,
  onBack,
  onSend,
}: {
  mapName: string;
  busy: boolean;
  onBack(): void;
  onSend(alert: SendAlertRequest): void;
}) {
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [level, setLevel] = useState<AlertLevel>('peacetime');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (title.trim())
      onSend({ title: title.trim(), body: body.trim(), level, severity: ALERT_LEVEL_SEVERITY[level] });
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
        <LevelChoice value={level} onChange={setLevel} />
        <Reach mapName={mapName} level={level} />
        <div className={styles.footer}>
          <Button type="button" size="sm" variant="ghost" onClick={onBack}>
            Back
          </Button>
          <Button
            type="submit"
            size="sm"
            variant={level === 'strategic' ? 'danger' : 'primary'}
            icon={<Megaphone />}
            disabled={!title.trim()}
            loading={busy}
          >
            {level === 'strategic' ? 'Send strategic ping' : 'Send alert'}
          </Button>
        </div>
      </form>
    </Panel>
  );
}

/** While a map has no presets: three to start from, saved only when someone adds one. */
function Examples({
  onAdd,
  onEdit,
}: {
  onAdd(example: SaveAlertPresetInput): Promise<void>;
  onEdit(example: SaveAlertPresetInput): void;
}) {
  const [adding, setAdding] = useState<string | null>(null);
  return (
    <div className={styles.body}>
      <p className={styles.lead}>No presets on this map yet. Add one of these, or write your own.</p>
      <ul className={styles.list} aria-label="Examples">
        {EXAMPLE_PRESETS.map((example) => (
          <li key={example.title} className={styles.example}>
            <PresetText
              preset={{
                title: example.title,
                message: example.message ?? '',
                level: example.level ?? 'peacetime',
                requiresSystem: !!example.requiresSystem,
              }}
              system={null}
            />
            <Button
              size="sm"
              loading={adding === example.title}
              onClick={() => {
                setAdding(example.title);
                void onAdd(example).finally(() => setAdding(null));
              }}
            >
              Add
            </Button>
          </li>
        ))}
      </ul>
      <div className={styles.footerStart}>
        <Button
          size="sm"
          icon={<Plus />}
          onClick={() => onEdit({ title: '', message: '', level: 'peacetime' })}
        >
          New preset
        </Button>
      </div>
    </div>
  );
}

function PresetEditor({
  preset,
  draft,
  onCancel,
  onSave,
}: {
  preset?: AlertPresetDto;
  draft?: SaveAlertPresetInput;
  onCancel(): void;
  onSave(value: SaveAlertPresetInput): Promise<void>;
}) {
  const start = preset ?? draft;
  const [title, setTitle] = useState(start?.title ?? '');
  const [message, setMessage] = useState(start?.message ?? '');
  const [level, setLevel] = useState<AlertLevel>(start?.level ?? 'peacetime');
  const [requiresSystem, setRequiresSystem] = useState(start?.requiresSystem ?? false);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim() || busy) return;
    setBusy(true);
    await onSave({ title: title.trim(), message: message.trim(), level, requiresSystem });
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
          <Button type="submit" size="sm" variant="primary" disabled={!title.trim()} loading={busy}>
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
