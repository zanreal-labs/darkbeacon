'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BellOff, Hash, Link2, Megaphone, Pencil, Plus, Trash2 } from 'lucide-react';
import {
  buildPath,
  DISCORD_DESTINATION_KINDS,
  DISCORD_PING_KINDS,
  routes,
  type DiscordChannelDto,
  type DiscordDestinationDto,
  type DiscordDestinationInput,
  type DiscordDestinationKind,
  type DiscordMentionSet,
  type DiscordNotifyGuildsDto,
  type DiscordNotifyRolesDto,
  type DiscordNotifyStateDto,
  type DiscordPingKind,
  type DiscordPingMentions,
  type MapDto,
  type QuietHours,
  type UpdateDiscordNotifyRequest,
} from '@darkbeacon/shared';
import { api, ApiError } from '../lib/api';
import { isInstanceAdmin, useMe, useProviders } from '../lib/session';
import {
  Badge,
  Button,
  Callout,
  Card,
  CardBody,
  CardFooter,
  CardHeader,
  Checkbox,
  Dialog,
  DialogContent,
  EmptyState,
  ErrorState,
  Field,
  IconButton,
  Input,
  MultiCombobox,
  SearchPicker,
  Select,
  Skeleton,
  Switch,
  useToast,
  type ComboOption,
  type PickerOption,
} from '../ui';
import styles from './settings.module.css';

const errorText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

/** The kinds in the words the settings use, in the order a notification offers them. */
const KINDS: Record<DiscordDestinationKind, { label: string; hint: string }> = {
  strategic: {
    label: 'Strategic pings',
    hint: 'The urgent ones. Posted in quiet hours too, without mentions.',
  },
  peacetime: { label: 'Peacetime pings', hint: 'Everything else sent from the map. Waits out quiet hours.' },
  kills: { label: 'Kills in the chain', hint: 'Every kill zKillboard reports in a system on the map.' },
  wayHome: {
    label: 'Way home from the hubs',
    hint: 'Jumps from home to each hub and the exit to take, once the chain is quiet for 10 minutes.',
  },
  eol: { label: 'End of life or critical', hint: 'A connection marked EOL or at critical mass.' },
  danger: { label: 'Danger', hint: 'A connection marked dangerous or bubbled, a system marked hostile.' },
  arrivals: { label: 'Pilots entering the chain', hint: 'Tracked pilots jumping in from outside.' },
  structures: { label: 'Structures', hint: 'Your structures here: low fuel, reinforced, unanchoring.' },
  routes: {
    label: 'Route alerts',
    hint: 'A route a member asked about opened. Only that member is mentioned.',
  },
  connections: {
    label: 'New connections',
    hint: 'A hole added to the chain. A new exit posts the way home through it.',
  },
};

const isPing = (kind: string): kind is DiscordPingKind =>
  (DISCORD_PING_KINDS as readonly string[]).includes(kind);

const HERE = 'here';
const EVERYONE = 'everyone';
const role = (id: string) => `role:${id}`;
const NOBODY: DiscordMentionSet = { here: false, everyone: false, roles: [] };

/** A mention set as the picker's keys, and back. */
const mentionKeys = (set: DiscordMentionSet): string[] => [
  ...(set.here ? [HERE] : []),
  ...(set.everyone ? [EVERYONE] : []),
  ...set.roles.map(role),
];
const mentionSet = (keys: readonly string[]): DiscordMentionSet => ({
  here: keys.includes(HERE),
  everyone: keys.includes(EVERYONE),
  roles: keys.filter((k) => k.startsWith('role:')).map((k) => k.slice(5)),
});

/** EVE runs on UTC; a few common zones, plus the browser's own. */
function timeZones(current: string): string[] {
  const own = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return [
    ...new Set([
      'UTC',
      own,
      'Europe/London',
      'Europe/Berlin',
      'Europe/Warsaw',
      'America/New_York',
      'America/Chicago',
      'America/Los_Angeles',
      'Australia/Sydney',
      current,
    ]),
  ];
}

const notifyKey = (mapId: string) => ['discord-notify', mapId] as const;
const guildsKey = (mapId: string, hint: string | null) =>
  ['discord-notify-guilds', mapId, hint ?? ''] as const;
const channelsKey = (mapId: string, guildId: string) => ['discord-notify-channels', mapId, guildId] as const;
const rolesKey = (mapId: string, guildId: string, channelId: string) =>
  ['discord-notify-roles', mapId, guildId, channelId] as const;

/**
 * Servers the signed-in person's own Discord user may post this map to (the bot is public: it is
 * on servers of people who have nothing to do with this map).
 */
function useBindableGuilds(mapId: string, hint: string | null, enabled = true) {
  return useQuery({
    queryKey: guildsKey(mapId, hint),
    queryFn: () =>
      api<DiscordNotifyGuildsDto>(
        `${buildPath(routes.discordNotify.guilds.path, { mapId })}${hint ? `?${new URLSearchParams({ guild: hint })}` : ''}`,
      ),
    enabled,
    staleTime: 30_000,
  });
}

function useBindableChannels(mapId: string, guildId: string | null) {
  return useQuery({
    queryKey: channelsKey(mapId, guildId ?? ''),
    queryFn: () =>
      api<DiscordChannelDto[]>(buildPath(routes.discordNotify.channels.path, { mapId, guildId: guildId! })),
    enabled: guildId !== null,
    staleTime: 30_000,
  });
}

/** A channel's server roles pings may mention; listed only to someone who may configure it. */
function useMentionRoles(mapId: string, guildId: string | null, channelId: string | null) {
  return useQuery({
    queryKey: rolesKey(mapId, guildId ?? '', channelId ?? ''),
    queryFn: () =>
      api<DiscordNotifyRolesDto>(
        `${buildPath(routes.discordNotify.roles.path, { mapId })}?${new URLSearchParams({
          guild: guildId!,
          channel: channelId!,
        })}`,
      ),
    enabled: guildId !== null && channelId !== null,
    staleTime: 30_000,
    retry: false,
  });
}

/** A notification as the PUT takes it back: its id, its channel, what goes there, its mentions. */
const inputOf = (d: DiscordDestinationDto): DiscordDestinationInput => ({
  id: d.id,
  ...(d.guildId && d.channelId ? { guildId: d.guildId, channelId: d.channelId } : {}),
  kinds: d.kinds.filter((k): k is DiscordDestinationKind =>
    (DISCORD_DESTINATION_KINDS as readonly string[]).includes(k),
  ),
  mentions: d.mentions,
});

const DESCRIPTION = 'Posts what matters on this map to Discord channels, a few seconds after it happens.';

/** The Discord part of a map's settings (the bundled discord-notify plugin). */
export function DiscordNotifications({ map }: { map: MapDto }) {
  const me = useMe();
  const state = useQuery({
    queryKey: notifyKey(map.id),
    queryFn: () => api<DiscordNotifyStateDto>(buildPath(routes.discordNotify.get.path, { mapId: map.id })),
    retry: false,
  });

  if (state.isPending) {
    return (
      <Card>
        <CardHeader title="Discord" description={DESCRIPTION} />
        <CardBody>
          <Skeleton height={120} radius={8} />
        </CardBody>
      </Card>
    );
  }
  if (state.isError) {
    const off = state.error instanceof ApiError && state.error.status === 404;
    return (
      <Card>
        <CardHeader title="Discord" description={DESCRIPTION} />
        <CardBody>
          {off ? (
            <EmptyState
              compact
              icon={<BellOff />}
              title="Discord notifications are switched off"
              description={
                isInstanceAdmin(me.data)
                  ? 'Switch the Discord notifications plugin on in Admin, Plugins (on this map too).'
                  : 'An instance admin can switch the Discord notifications plugin on.'
              }
              actions={
                isInstanceAdmin(me.data) && (
                  <Button asChild>
                    <Link href="/admin?tab=plugins">Open plugins</Link>
                  </Button>
                )
              }
            />
          ) : (
            <ErrorState compact error={state.error} onRetry={() => void state.refetch()} />
          )}
        </CardBody>
      </Card>
    );
  }
  return <DiscordSettings map={map} state={state.data} />;
}

/** Which notification the step flow edits: a new one, or one of the map's. */
type Editing = { kind: 'new' } | { kind: 'edit'; destination: DiscordDestinationDto } | null;

/** How long a removed notification can still be taken back. */
const UNDO_MS = 6_000;

/**
 * The switch for all of the map's notifications, a card per notification (its channel and what
 * goes there, to edit or remove), "Add notification", and quiet hours.
 */
function DiscordSettings({ map, state }: { map: MapDto; state: DiscordNotifyStateDto }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [editing, setEditing] = useState<Editing>(null);
  // Back from adding the bot to a server: carry on adding the notification, that server picked.
  const hint = useSearchParams().get('guild');
  const [resumed, setResumed] = useState(false);
  if (hint && !resumed && state.bot && state.destinations.length > 0) {
    setResumed(true);
    setEditing({ kind: 'new' });
  }
  const [quietDraft, setQuietDraft] = useState<QuietHours | null>(null);
  const quiet = quietDraft ?? state.quietHours;
  // Removed, waiting out their Undo: hidden now, saved once the Undo is over.
  const [removing, setRemoving] = useState<readonly string[]>([]);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const path = buildPath(routes.discordNotify.update.path, { mapId: map.id });

  const save = useMutation({
    mutationFn: (body: UpdateDiscordNotifyRequest) =>
      api<DiscordNotifyStateDto>(path, { method: 'PUT', json: body }),
    onSuccess: (data) => queryClient.setQueryData(notifyKey(map.id), data),
  });
  const failed = (e: unknown) =>
    toast({ title: 'Could not save', description: errorText(e, 'Try again.'), tone: 'danger' });

  const shown = state.destinations.filter((d) => !removing.includes(d.id));
  /** Saves the notifications: these, without the ones being removed. */
  const saveList = (list: readonly DiscordDestinationDto[], extra?: DiscordDestinationInput) =>
    save.mutateAsync({
      destinations: [...list.map(inputOf), ...(extra ? [extra] : [])],
    });

  const remove = (d: DiscordDestinationDto) => {
    setRemoving((ids) => [...ids, d.id]);
    const timer = setTimeout(() => {
      timers.current.delete(d.id);
      const latest = queryClient.getQueryData<DiscordNotifyStateDto>(notifyKey(map.id)) ?? state;
      void saveList(latest.destinations.filter((x) => x.id !== d.id))
        .catch(failed)
        .finally(() => setRemoving((ids) => ids.filter((id) => id !== d.id)));
    }, UNDO_MS);
    timers.current.set(d.id, timer);
    toast({
      title: `${d.label} removed`,
      duration: UNDO_MS,
      action: {
        label: 'Undo',
        onClick: () => {
          clearTimeout(timers.current.get(d.id));
          timers.current.delete(d.id);
          setRemoving((ids) => ids.filter((id) => id !== d.id));
        },
      },
    });
  };

  const status = state.status;
  const failing =
    status.lastErrorAt !== null && (status.lastSentAt === null || status.lastErrorAt > status.lastSentAt);
  const badge = !state.enabled ? (
    <Badge>Paused</Badge>
  ) : failing ? (
    <Badge tone="danger" dot>
      Failing
    </Badge>
  ) : (
    <Badge tone="success" dot>
      Posting
    </Badge>
  );

  const add = (
    <div className={styles.actionsRow}>
      <Button
        icon={<Plus />}
        variant="primary"
        disabled={!state.bot}
        onClick={() => setEditing({ kind: 'new' })}
      >
        Add notification
      </Button>
      {!state.bot && (
        <span className={styles.rowMeta}>Needs the instance bot (Admin, Instance, Discord bot).</span>
      )}
    </div>
  );
  /** Saves a notification the steps made: in its place when edited, last when new. */
  const saveOne = async (target: NonNullable<Editing>, input: DiscordDestinationInput) => {
    const others = shown.filter((d) => target.kind === 'new' || d.id !== target.destination.id);
    const index = target.kind === 'edit' ? shown.findIndex((d) => d.id === target.destination.id) : -1;
    const list = others.map(inputOf);
    if (index >= 0) list.splice(index, 0, input);
    else list.push(input);
    await save.mutateAsync({ destinations: list });
    setEditing(null);
    toast({ title: target.kind === 'new' ? 'Notification added' : 'Notification saved', tone: 'success' });
  };
  const flow = (
    <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
      {editing && (
        <NotificationSteps
          map={map}
          state={state}
          editing={editing}
          hint={hint}
          onSave={(input) => saveOne(editing, input)}
        />
      )}
    </Dialog>
  );

  // Nothing yet: the first step of adding one, right here.
  if (shown.length === 0)
    return state.bot ? (
      <NotificationSteps
        inline
        map={map}
        state={state}
        editing={{ kind: 'new' }}
        hint={hint}
        onSave={(input) => saveOne({ kind: 'new' }, input)}
      />
    ) : (
      <p className={styles.rowMeta}>Discord needs the instance bot (Admin, Instance, Discord bot).</p>
    );

  return (
    <div className={styles.formStack}>
      <Card>
        <CardHeader
          title={<span className={styles.rowTitle}>Discord {badge}</span>}
          description={DESCRIPTION}
          actions={
            <Switch
              checked={state.enabled}
              disabled={save.isPending}
              onCheckedChange={(enabled) => save.mutate({ enabled }, { onError: failed })}
              label={<span className="sr-only">Post to Discord</span>}
            />
          }
        />
        <CardBody>
          <div className={styles.formStack}>
            {failing && status.lastError && (
              <Callout tone="danger" title="Posting failed">
                {status.lastError}
              </Callout>
            )}
            <fieldset className={styles.fieldset}>
              <legend className={styles.legend}>Quiet hours</legend>
              <Switch
                checked={quiet.enabled}
                onCheckedChange={(enabled) => setQuietDraft({ ...quiet, enabled })}
                label="Keep quiet at night"
                description="Only strategic pings, urgent events and route alerts are posted then, without mentions."
              />
              {quiet.enabled && (
                <div className={styles.grid}>
                  <Field label="From">
                    <Input
                      type="time"
                      value={quiet.start}
                      onChange={(e) => setQuietDraft({ ...quiet, start: e.target.value })}
                    />
                  </Field>
                  <Field label="Until">
                    <Input
                      type="time"
                      value={quiet.end}
                      onChange={(e) => setQuietDraft({ ...quiet, end: e.target.value })}
                    />
                  </Field>
                  <Field label="Time zone">
                    <Select
                      value={quiet.timeZone}
                      options={timeZones(quiet.timeZone).map((z) => ({
                        value: z,
                        label: z === 'UTC' ? 'UTC (EVE time)' : z.replace(/_/g, ' '),
                      }))}
                      onValueChange={(timeZone) => setQuietDraft({ ...quiet, timeZone })}
                    />
                  </Field>
                </div>
              )}
            </fieldset>
          </div>
        </CardBody>
        {quietDraft && (
          <CardFooter>
            <Button variant="ghost" onClick={() => setQuietDraft(null)}>
              Discard
            </Button>
            <Button
              variant="primary"
              loading={save.isPending}
              onClick={() =>
                save.mutate(
                  { quietHours: quietDraft },
                  {
                    onSuccess: () => {
                      setQuietDraft(null);
                      toast({ title: 'Quiet hours saved', tone: 'success' });
                    },
                    onError: failed,
                  },
                )
              }
            >
              Save
            </Button>
          </CardFooter>
        )}
      </Card>

      {shown.map((d) => (
        <NotificationCard
          key={d.id}
          destination={d}
          onEdit={() => setEditing({ kind: 'edit', destination: d })}
          onRemove={() => remove(d)}
        />
      ))}

      {add}
      {flow}
    </div>
  );
}

/** One notification: its channel, what goes there and who pings mention, to edit or remove. */
function NotificationCard({
  destination: d,
  onEdit,
  onRemove,
}: {
  destination: DiscordDestinationDto;
  onEdit(): void;
  onRemove(): void;
}) {
  const kinds = DISCORD_DESTINATION_KINDS.filter((k) => d.kinds.includes(k));
  const levels = DISCORD_PING_KINDS.filter((k) => d.kinds.includes(k));
  const lacking = levels.filter((level) => {
    const set = d.mentions[level];
    return d.mentionEveryone?.[level] === false && (set.here || set.everyone);
  });
  return (
    <Card>
      <CardHeader
        icon={
          <span className={styles.subjectIcon} aria-hidden>
            {d.kind === 'channel' ? <Hash /> : <Link2 />}
          </span>
        }
        title={d.label}
        actions={
          <>
            <IconButton size="sm" label="Edit" icon={<Pencil />} onClick={onEdit} />
            <IconButton size="sm" label="Remove" icon={<Trash2 />} onClick={onRemove} />
          </>
        }
      />
      <CardBody>
        <div className={styles.formStack}>
          {d.blocked && (
            <Callout tone="danger" title="Nothing goes here for now">
              {d.blocked}
            </Callout>
          )}
          {kinds.length === 0 ? (
            <p className={styles.rowMeta}>Nothing goes here yet. Edit it to tick what should.</p>
          ) : (
            <ul className={styles.kindBadges} aria-label="What goes here">
              {kinds.map((k) => (
                <li key={k}>
                  <Badge>{KINDS[k].label}</Badge>
                </li>
              ))}
            </ul>
          )}
          {levels.map((level) => {
            const set = d.mentions[level];
            const who = [
              ...(set.here ? ['@here'] : []),
              ...(set.everyone ? ['@everyone'] : []),
              ...(set.roles.length > 0
                ? [`${set.roles.length} ${set.roles.length === 1 ? 'role' : 'roles'}`]
                : []),
            ];
            if (who.length === 0) return null;
            return (
              <p key={level} className={styles.rowMeta}>
                {KINDS[level].label} mention {who.join(', ')}
              </p>
            );
          })}
          {lacking.length > 0 && (
            <Callout tone="warning" title="The bot cannot mention everyone there">
              Without the Mention Everyone permission in this channel, @here and @everyone show as plain text.
              Give Darkbeacon&apos;s role Mention Everyone in the channel settings.
            </Callout>
          )}
        </div>
      </CardBody>
    </Card>
  );
}

type Step = 'server' | 'channel' | 'kinds';

/** Each step is one question. */
const QUESTION: Record<Step, string> = {
  server: 'Which server?',
  channel: 'Which channel?',
  kinds: 'What should go there?',
};

/**
 * Adding or editing a notification, one question a step: the server (the only one picked and
 * its step skipped), the channel, then what goes there (a ping level ticked shows who it
 * mentions), and Save. In a dialog, or `inline` as the empty Discord settings. Only servers and
 * channels the person's own Discord user may configure are offered, and the server checks it
 * again on Save.
 */
function NotificationSteps({
  map,
  state,
  editing,
  hint,
  inline,
  onSave,
}: {
  map: MapDto;
  state: DiscordNotifyStateDto;
  editing: NonNullable<Editing>;
  hint: string | null;
  inline?: boolean;
  onSave(input: DiscordDestinationInput): Promise<void>;
}) {
  const before = editing.kind === 'edit' ? editing.destination : null;
  // A webhook kept from before has no server or channel to pick: only what goes there.
  const webhook = before?.kind === 'webhook';
  const [step, setStep] = useState<Step>(webhook ? 'kinds' : 'server');
  const [guildId, setGuildId] = useState<string | null>(before?.guildId ?? null);
  const [channelId, setChannelId] = useState<string | null>(before?.channelId ?? null);
  // The map's first notification starts with the pings.
  const [kinds, setKinds] = useState<DiscordDestinationKind[]>(
    before ? inputOf(before).kinds : state.destinations.length === 0 ? ['strategic', 'peacetime'] : [],
  );
  // A new one starts with who the map's pings mentioned before.
  const [mentions, setMentions] = useState<DiscordPingMentions>(before?.mentions ?? state.defaultMentions);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const guilds = useBindableGuilds(map.id, hint, !webhook);
  const list = guilds.data?.guilds ?? [];
  // One server only: its step is skipped on the way in (Back still reaches it, to add another).
  const only = list.length === 1 ? list[0]!.id : null;
  const [skipped, setSkipped] = useState(false);
  if (step === 'server' && only && !skipped && !hint) {
    setSkipped(true);
    if (guildId !== only) {
      setGuildId(only);
      if (before?.guildId !== only) setChannelId(null);
    }
    setStep('channel');
  }
  if (step === 'server' && guildId === null && hint && list.some((g) => g.id === hint)) setGuildId(hint);

  const pickGuild = (id: string | null) => {
    if (id !== guildId) {
      setChannelId(null);
      // Another server's roles mean nothing there.
      setMentions((m) => ({
        strategic: { ...m.strategic, roles: [] },
        peacetime: { ...m.peacetime, roles: [] },
      }));
    }
    setGuildId(id);
  };

  const submit = async () => {
    setError(null);
    setSaving(true);
    try {
      await onSave({
        ...(before ? { id: before.id } : {}),
        ...(guildId && channelId ? { guildId, channelId } : {}),
        kinds,
        mentions: {
          strategic: kinds.includes('strategic') ? mentions.strategic : NOBODY,
          peacetime: kinds.includes('peacetime') ? mentions.peacetime : NOBODY,
        },
      });
    } catch (e) {
      setError(errorText(e, 'Could not save.'));
    } finally {
      setSaving(false);
    }
  };

  const back = step === 'kinds' && !webhook ? 'channel' : step === 'channel' ? 'server' : null;
  const footer = (
    <>
      {back && (
        <Button variant="ghost" onClick={() => setStep(back)}>
          Back
        </Button>
      )}
      {step === 'server' && (
        <Button variant="primary" disabled={!guildId} onClick={() => setStep('channel')}>
          Next
        </Button>
      )}
      {step === 'channel' && (
        <Button variant="primary" disabled={!channelId} onClick={() => setStep('kinds')}>
          Next
        </Button>
      )}
      {step === 'kinds' && (
        <Button variant="primary" loading={saving} onClick={() => void submit()}>
          Save
        </Button>
      )}
    </>
  );
  const content = (
    <div className={styles.formStack}>
      {step === 'server' && (
        <ServerStep map={map} state={state} guilds={guilds} value={guildId} onPick={pickGuild} />
      )}
      {step === 'channel' && guildId && (
        <ChannelStep
          map={map}
          guildId={guildId}
          value={channelId}
          taken={state.destinations.filter((d) => d.id !== before?.id).flatMap((d) => d.channelId ?? [])}
          onPick={setChannelId}
        />
      )}
      {step === 'kinds' && (
        <KindsStep
          map={map}
          guildId={guildId}
          channelId={channelId}
          kinds={kinds}
          mentions={mentions}
          onKinds={setKinds}
          onMentions={setMentions}
        />
      )}
      {error && <span className="error">{error}</span>}
    </div>
  );
  if (inline)
    return (
      <Card>
        <CardHeader title={QUESTION[step]} />
        <CardBody>{content}</CardBody>
        <CardFooter>{footer}</CardFooter>
      </Card>
    );
  return (
    <DialogContent title={QUESTION[step]} footer={footer} width={520} sheetOnPhone>
      {content}
    </DialogContent>
  );
}

/** The option at the end of the server list: adding Darkbeacon to another server. */
const ADD_SERVER = 'add-server';

interface ServerOption extends PickerOption {
  guildId: string | null;
}

/**
 * Step one: the server, among those the person's own Discord user may configure, and last "Add
 * to another server" (Discord's page that adds the bot, coming back here with it picked). With
 * no server yet, that is the only option.
 */
function ServerStep({
  map,
  state,
  guilds,
  value,
  onPick,
}: {
  map: MapDto;
  state: DiscordNotifyStateDto;
  guilds: ReturnType<typeof useBindableGuilds>;
  value: string | null;
  onPick(guildId: string | null): void;
}) {
  const providers = useProviders();
  if (guilds.isPending) return <Skeleton height={36} radius={6} />;
  if (guilds.isError)
    return <ErrorState compact error={guilds.error} onRetry={() => void guilds.refetch()} />;
  if (!guilds.data.linked) {
    const returnTo = `/m/${map.slug}?settings=discord`;
    return (
      <Callout tone="accent" title="Connect your Discord account first">
        <p className={styles.calloutText}>
          Darkbeacon posts only to servers where your own Discord account may manage the channel.
        </p>
        {providers.data?.discord ? (
          <Button asChild variant="primary">
            <a href={`${routes.auth.discordConnect.path}?${new URLSearchParams({ returnTo })}`}>
              Connect Discord
            </a>
          </Button>
        ) : (
          <p className={styles.calloutText}>Discord sign-in is not set up on this server yet.</p>
        )}
      </Callout>
    );
  }
  const servers: ServerOption[] = guilds.data.guilds.map((g) => ({
    key: g.id,
    label: g.name,
    imageUrl: g.iconUrl,
    shape: 'rounded',
    guildId: g.id,
  }));
  const options: ServerOption[] = [
    ...servers,
    ...(state.installUrl
      ? [{ key: ADD_SERVER, label: 'Add to another server', leading: <Plus aria-hidden />, guildId: null }]
      : []),
  ];
  return (
    <SearchPicker<ServerOption>
      aria-label="Server"
      value={servers.find((o) => o.guildId === value) ?? null}
      onChange={(option) => {
        if (!option || option.guildId) onPick(option?.guildId ?? null);
        else if (state.installUrl) window.location.assign(state.installUrl);
      }}
      cacheKey={['discord-servers', map.id, options.map((o) => o.key).join(',')]}
      minLength={0}
      debounce={0}
      placeholder="Pick a server"
      empty="No server by that name"
      search={async (text) => {
        const q = text.toLowerCase();
        return {
          options: options.filter((o) => o.guildId === null || o.label.toLowerCase().includes(q)),
        };
      }}
    />
  );
}

interface ChannelOption extends PickerOption {
  channelId: string;
}

/**
 * Step two: the channel, among those the person may configure on that server and no other
 * notification has (one channel, one notification).
 */
function ChannelStep({
  map,
  guildId,
  value,
  taken,
  onPick,
}: {
  map: MapDto;
  guildId: string;
  value: string | null;
  taken: readonly string[];
  onPick(channelId: string | null): void;
}) {
  const channels = useBindableChannels(map.id, guildId);
  if (channels.isPending) return <Skeleton height={36} radius={6} />;
  if (channels.isError)
    return <ErrorState compact error={channels.error} onRetry={() => void channels.refetch()} />;
  const options: ChannelOption[] = channels.data
    .filter((c) => !taken.includes(c.id))
    .map((c) => ({
      key: c.id,
      label: `#${c.name}`,
      detail: c.category,
      leading: c.kind === 'announcement' ? <Megaphone aria-hidden /> : <Hash aria-hidden />,
      channelId: c.id,
    }));
  return (
    <SearchPicker<ChannelOption>
      aria-label="Channel"
      value={options.find((o) => o.channelId === value) ?? null}
      onChange={(option) => onPick(option?.channelId ?? null)}
      cacheKey={['discord-channels', map.id, guildId, options.map((o) => o.key).join(',')]}
      minLength={0}
      debounce={0}
      disabled={options.length === 0}
      placeholder={options.length ? 'Pick a channel' : 'No channel you may manage there'}
      empty="No channel by that name"
      search={async (text) => {
        const q = text.toLowerCase().replace(/^#/, '');
        return { options: options.filter((o) => o.label.toLowerCase().includes(q)) };
      }}
    />
  );
}

/** Step three: what goes there; a ping level ticked shows who it mentions. */
function KindsStep({
  map,
  guildId,
  channelId,
  kinds,
  mentions,
  onKinds,
  onMentions,
}: {
  map: MapDto;
  guildId: string | null;
  channelId: string | null;
  kinds: readonly DiscordDestinationKind[];
  mentions: DiscordPingMentions;
  onKinds(kinds: DiscordDestinationKind[]): void;
  onMentions(mentions: DiscordPingMentions): void;
}) {
  const roles = useMentionRoles(map.id, guildId, channelId);
  const toggle = (kind: DiscordDestinationKind, on: boolean) =>
    onKinds(DISCORD_DESTINATION_KINDS.filter((k) => (k === kind ? on : kinds.includes(k))));
  return (
    <div className={styles.formStack}>
      {DISCORD_DESTINATION_KINDS.map((kind) => (
        <div key={kind} className={styles.pingLevel}>
          <Checkbox
            checked={kinds.includes(kind)}
            onCheckedChange={(on) => toggle(kind, on)}
            label={KINDS[kind].label}
          />
          {isPing(kind) && kinds.includes(kind) && (
            <MentionPicker
              level={kind}
              roles={roles}
              bot={guildId !== null && channelId !== null}
              set={mentions[kind]}
              onChange={(set) => onMentions({ ...mentions, [kind]: set })}
            />
          )}
        </div>
      ))}
    </div>
  );
}

/**
 * Who a ping level mentions in this channel: @here, @everyone, roles of the server, any mix.
 * @here and @everyone need the bot's Mention Everyone permission there; the card says when it is
 * missing.
 */
function MentionPicker({
  level,
  roles,
  bot,
  set,
  onChange,
}: {
  level: DiscordPingKind;
  roles: ReturnType<typeof useMentionRoles>;
  bot: boolean;
  set: DiscordMentionSet;
  onChange(set: DiscordMentionSet): void;
}) {
  const known = roles.data?.roles ?? [];
  const options: ComboOption[] = [
    { key: HERE, label: '@here', description: 'Everyone online who can see the channel' },
    { key: EVERYONE, label: '@everyone', description: 'Everyone who can see the channel' },
    ...known.map((r) => ({
      key: role(r.id),
      label: `@${r.name}`,
      leading: (
        <span
          aria-hidden
          className={styles.roleDot}
          style={{ background: r.color ?? 'var(--dbk-color-text-muted)' }}
        />
      ),
    })),
    // Chosen roles the list does not have (not loaded, or gone from the server) stay visible.
    ...set.roles
      .filter((id) => !known.some((r) => r.id === id))
      .map((id) => ({ key: role(id), label: roles.isPending ? 'Loading role' : 'A removed role' })),
  ];
  const everyone = set.here || set.everyone;
  return (
    <Field
      label="Mention"
      hint={
        !bot
          ? 'Roles need a channel through the Darkbeacon bot.'
          : roles.data && !roles.data.linked
            ? 'Connect your Discord account to pick roles.'
            : roles.isError
              ? errorText(roles.error, 'Roles could not be read.')
              : undefined
      }
    >
      <MultiCombobox
        aria-label={`Who ${KINDS[level].label.toLowerCase()} mention`}
        options={options}
        value={mentionKeys(set)}
        placeholder={everyone || set.roles.length ? 'Add' : 'Nobody'}
        empty="No role by that name"
        onChange={(keys) => onChange(mentionSet(keys))}
      />
    </Field>
  );
}
