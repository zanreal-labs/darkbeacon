'use client';

import { useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, BellOff, Check, Hash, Megaphone, Plus, Server } from 'lucide-react';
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
  Button,
  Callout,
  Card,
  CardBody,
  CardFooter,
  CardHeader,
  EmptyState,
  ErrorState,
  Field,
  IconButton,
  Input,
  MultiCombobox,
  Rows,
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
  danger: { label: 'Danger', hint: 'A connection marked dangerous or bubbled, a system marked hostile.' },
  arrivals: { label: 'Pilots entering the chain', hint: 'Tracked pilots jumping in from outside.' },
  structures: { label: 'Structures', hint: 'Your structures here: low fuel, reinforced, unanchoring.' },
  sites: { label: 'Site alerts', hint: 'A site the map watches for, scanned in the chain.' },
  connections: {
    label: 'New connections',
    hint: 'A hole added to the chain. A new exit posts the way home through it.',
  },
};

/** The few words a notification's row and its "More" choices use. */
const SHORT: Record<DiscordDestinationKind, string> = {
  strategic: 'Strategic pings',
  peacetime: 'Peacetime pings',
  kills: 'Kills',
  wayHome: 'Way home',
  danger: 'Danger',
  arrivals: 'Arrivals',
  structures: 'Structures',
  sites: 'Site alerts',
  connections: 'New connections',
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
        <CardHeader title="Discord" />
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
        <CardHeader title="Discord" />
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

/** What goes to a notification in a few words: "Pings", "Pings, kills". */
function kindsSummary(kinds: readonly string[]): string {
  const words = [
    ...(kinds.some(isPing) ? ['Pings'] : []),
    ...DISCORD_DESTINATION_KINDS.filter((k) => !isPing(k) && kinds.includes(k)).map((k) => SHORT[k]),
  ];
  if (words.length === 0) return 'Nothing yet';
  return words.map((w, i) => (i === 0 ? w : w.charAt(0).toLowerCase() + w.slice(1))).join(', ');
}

/** "#kills" for "#kills on Hard Knocks": the channel, the server said once in the flow. */
const channelName = (label: string) => label.replace(/ on .+$/, '');

/**
 * The map's Discord settings, least first: "Discord" and its switch, a row per notification
 * (its channel, what goes there; a click edits it), "Add notification", and quiet hours as one
 * row. With nothing yet, the first step of adding one, right here.
 */
function DiscordSettings({ map, state }: { map: MapDto; state: DiscordNotifyStateDto }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [editing, setEditing] = useState<Editing>(null);
  const [quietOpen, setQuietOpen] = useState(false);
  // Back from adding the bot to a server: carry on adding the notification, that server picked.
  const hint = useSearchParams().get('guild');
  const [resumed, setResumed] = useState(false);
  if (hint && !resumed && state.bot && state.destinations.length > 0) {
    setResumed(true);
    setEditing({ kind: 'new' });
  }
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

  const remove = (d: DiscordDestinationDto) => {
    setEditing(null);
    setRemoving((ids) => [...ids, d.id]);
    const timer = setTimeout(() => {
      timers.current.delete(d.id);
      const latest = queryClient.getQueryData<DiscordNotifyStateDto>(notifyKey(map.id)) ?? state;
      void save
        .mutateAsync({ destinations: latest.destinations.filter((x) => x.id !== d.id).map(inputOf) })
        .catch(failed)
        .finally(() => setRemoving((ids) => ids.filter((id) => id !== d.id)));
    }, UNDO_MS);
    timers.current.set(d.id, timer);
    toast({
      title: `${channelName(d.label)} removed`,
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

  // Nothing yet: the first step of adding one, right here.
  if (shown.length === 0)
    return state.bot ? (
      <NotificationSteps
        map={map}
        state={state}
        editing={{ kind: 'new' }}
        hint={hint}
        onSave={(input) => saveOne({ kind: 'new' }, input)}
      />
    ) : (
      <p className={styles.rowMeta}>Discord needs the instance bot (Admin, Instance, Discord bot).</p>
    );
  // Adding or editing one: the same steps, in place of the list, Cancel back to it.
  if (editing)
    return (
      <NotificationSteps
        key={editing.kind === 'edit' ? editing.destination.id : 'new'}
        map={map}
        state={state}
        editing={editing}
        hint={hint}
        onSave={(input) => saveOne(editing, input)}
        onCancel={() => setEditing(null)}
        onRemove={editing.kind === 'edit' ? () => remove(editing.destination) : undefined}
      />
    );
  if (quietOpen)
    return (
      <QuietHoursEditor
        value={state.quietHours}
        onCancel={() => setQuietOpen(false)}
        onSave={async (quietHours) => {
          await save.mutateAsync({ quietHours });
          setQuietOpen(false);
        }}
      />
    );

  const status = state.status;
  const failing =
    status.lastErrorAt !== null && (status.lastSentAt === null || status.lastErrorAt > status.lastSentAt);
  const quiet = state.quietHours;
  return (
    <Card>
      <CardHeader
        title="Discord"
        actions={
          <Switch
            checked={state.enabled}
            disabled={save.isPending}
            onCheckedChange={(enabled) => save.mutate({ enabled }, { onError: failed })}
            label={<span className="sr-only">Post to Discord</span>}
          />
        }
      />
      {failing && status.lastError && (
        <CardBody>
          <Callout tone="danger" title="Posting failed">
            {status.lastError}
          </Callout>
        </CardBody>
      )}
      <CardBody flush>
        <Rows>
          {shown.map((d) => (
            <li key={d.id} className={styles.destItem}>
              <button
                type="button"
                className={styles.destRow}
                onClick={() => setEditing({ kind: 'edit', destination: d })}
              >
                <span className={styles.destName}>{channelName(d.label)}</span>
                {d.blocked ? (
                  <span className={styles.destHeld} title={d.blocked}>
                    Held up
                  </span>
                ) : (
                  <span className={styles.destKinds}>{kindsSummary(d.kinds)}</span>
                )}
              </button>
            </li>
          ))}
          <li className={styles.destItem}>
            <div className={styles.destAdd}>
              <Button size="sm" icon={<Plus />} onClick={() => setEditing({ kind: 'new' })}>
                Add notification
              </Button>
            </div>
          </li>
          <li className={styles.destItem}>
            <button type="button" className={styles.destRow} onClick={() => setQuietOpen(true)}>
              <span className={styles.destName}>Quiet hours</span>
              <span className={styles.destKinds}>
                {quiet.enabled ? `${quiet.start} to ${quiet.end}` : 'Off'}
              </span>
            </button>
          </li>
        </Rows>
      </CardBody>
    </Card>
  );
}

type Step = 'server' | 'channel' | 'kinds' | 'mentions';

/** Each step is one question. */
const QUESTION: Record<Step, string> = {
  server: 'Which server?',
  channel: 'Which channel?',
  kinds: 'What should go there?',
  mentions: 'Who gets mentioned?',
};

/** Who pings mention when nothing was chosen yet: strategic @everyone, peacetime @here. */
const SUGGESTED: DiscordPingMentions = {
  strategic: { here: false, everyone: true, roles: [] },
  peacetime: { here: true, everyone: false, roles: [] },
};

const mentionsAnyone = (m: DiscordPingMentions) =>
  [m.strategic, m.peacetime].some((s) => s.here || s.everyone || s.roles.length > 0);

/**
 * Adding or editing a notification, one question a step, always the same way in the tab itself:
 * the server (the only one picked and its step skipped), the channel, what goes there, and who
 * pings mention when pings go there. Cancel goes back to the list when there is one; editing,
 * Remove takes it away (with Undo). Only servers and channels the person's own Discord user may
 * configure are offered, and the server checks it again on Save.
 */
function NotificationSteps({
  map,
  state,
  editing,
  hint,
  onSave,
  onCancel,
  onRemove,
}: {
  map: MapDto;
  state: DiscordNotifyStateDto;
  editing: NonNullable<Editing>;
  hint: string | null;
  onSave(input: DiscordDestinationInput): Promise<void>;
  onCancel?(): void;
  onRemove?(): void;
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
  // Who pings mention: as saved, else as the map chose before, else everyone and here.
  const [mentions, setMentions] = useState<DiscordPingMentions>(
    before && before.kinds.some(isPing) && mentionsAnyone(before.mentions)
      ? before.mentions
      : mentionsAnyone(state.defaultMentions)
        ? state.defaultMentions
        : SUGGESTED,
  );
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
  // Whether the server step was shown: the channel step goes back to it only then.
  const [sawServer, setSawServer] = useState(false);
  if (step === 'server' && guilds.data && !sawServer && !(only && !skipped && !hint)) setSawServer(true);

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

  const pings = kinds.some(isPing);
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

  const back: Step | null =
    step === 'mentions'
      ? 'kinds'
      : step === 'kinds' && !webhook
        ? 'channel'
        : step === 'channel' && sawServer
          ? 'server'
          : null;
  const save = (
    <Button variant="primary" loading={saving} onClick={() => void submit()}>
      Save
    </Button>
  );
  const footer = (
    <>
      {onRemove && (
        <Button variant="danger-ghost" className={styles.footerStart} onClick={onRemove}>
          Remove
        </Button>
      )}
      {onCancel && (
        <Button variant="ghost" onClick={onCancel}>
          Cancel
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
      {step === 'kinds' &&
        (pings ? (
          <Button variant="primary" onClick={() => setStep('mentions')}>
            Next
          </Button>
        ) : (
          save
        ))}
      {step === 'mentions' && save}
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
          onAnotherServer={sawServer ? undefined : () => setStep('server')}
        />
      )}
      {step === 'kinds' && <KindsStep kinds={kinds} onKinds={setKinds} />}
      {step === 'mentions' && (
        <MentionsStep
          map={map}
          guildId={guildId}
          channelId={channelId}
          mentions={mentions}
          lacking={before?.mentionEveryone ?? null}
          onMentions={setMentions}
        />
      )}
      {error && <span className="error">{error}</span>}
    </div>
  );
  return (
    <StepCard title={QUESTION[step]} footer={footer} onBack={back ? () => setStep(back) : undefined}>
      {content}
    </StepCard>
  );
}

/** One step in the tab: its question, what answers it, and its buttons. */
function StepCard({
  title,
  footer,
  onBack,
  children,
}: {
  title: string;
  footer: ReactNode;
  onBack?: (() => void) | undefined;
  children: ReactNode;
}) {
  return (
    <Card>
      <CardHeader
        title={title}
        icon={onBack && <IconButton label="Back" icon={<ArrowLeft />} size="sm" onClick={onBack} />}
      />
      <CardBody>{children}</CardBody>
      <CardFooter>{footer}</CardFooter>
    </Card>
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
      openOnFocus={false}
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
  /** Null: the last option, another server. */
  channelId: string | null;
}

/**
 * Step two: the channel, among those the person may configure on that server and no other
 * notification has (one channel, one notification). When the server step was skipped (one
 * server), the last option goes to it: "Another server".
 */
function ChannelStep({
  map,
  guildId,
  value,
  taken,
  onPick,
  onAnotherServer,
}: {
  map: MapDto;
  guildId: string;
  value: string | null;
  taken: readonly string[];
  onPick(channelId: string | null): void;
  onAnotherServer?(): void;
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
  const another: ChannelOption | null = onAnotherServer
    ? {
        key: 'another-server',
        label: 'Another server',
        leading: <Server aria-hidden className={styles.mutedIcon} />,
        channelId: null,
      }
    : null;
  return (
    <SearchPicker<ChannelOption>
      aria-label="Channel"
      openOnFocus={false}
      value={options.find((o) => o.channelId === value) ?? null}
      onChange={(option) => {
        if (option && option.channelId === null) onAnotherServer?.();
        else onPick(option?.channelId ?? null);
      }}
      cacheKey={['discord-channels', map.id, guildId, options.map((o) => o.key).join(','), Boolean(another)]}
      minLength={0}
      debounce={0}
      disabled={options.length === 0 && !another}
      placeholder={options.length ? 'Pick a channel' : 'No channel you may manage there'}
      empty="No channel by that name"
      search={async (text) => {
        const q = text.toLowerCase().replace(/^#/, '');
        return {
          options: [
            ...options.filter((o) => o.label.toLowerCase().includes(q)),
            ...(another ? [another] : []),
          ],
        };
      }}
    />
  );
}

/** The choices most notifications are made of; the rest are behind "More". */
const COMMON: ReadonlyArray<{ label: string; kinds: readonly DiscordDestinationKind[] }> = [
  { label: 'Pings', kinds: ['strategic', 'peacetime'] },
  { label: 'Kills', kinds: ['kills'] },
  { label: 'Way home', kinds: ['wayHome'] },
];
// End of life is not here: it is set per connection, from the connection's menu (Notify when EOL).
const MORE: readonly DiscordDestinationKind[] = ['danger', 'arrivals', 'structures', 'sites', 'connections'];

/** Step three: what goes there, the common choices large, the rest behind "More". */
function KindsStep({
  kinds,
  onKinds,
}: {
  kinds: readonly DiscordDestinationKind[];
  onKinds(kinds: DiscordDestinationKind[]): void;
}) {
  const [more, setMore] = useState(() => MORE.some((k) => kinds.includes(k)));
  const toggle = (group: readonly DiscordDestinationKind[], on: boolean) =>
    onKinds(DISCORD_DESTINATION_KINDS.filter((k) => (group.includes(k) ? on : kinds.includes(k))));
  const tile = (label: string, group: readonly DiscordDestinationKind[]) => {
    const on = group.some((k) => kinds.includes(k));
    return (
      <button
        key={label}
        type="button"
        className={styles.kindTile}
        aria-pressed={on}
        onClick={() => toggle(group, !on)}
      >
        <span className={styles.kindTick} aria-hidden>
          {on && <Check />}
        </span>
        {label}
      </button>
    );
  };
  return (
    <div className={styles.kindTiles}>
      {COMMON.map((c) => tile(c.label, c.kinds))}
      {more ? (
        MORE.map((k) => tile(SHORT[k], [k]))
      ) : (
        <Button size="sm" className={styles.moreLink} onClick={() => setMore(true)}>
          More
        </Button>
      )}
    </div>
  );
}

/** Step four, with pings: who each level mentions, one line each. */
function MentionsStep({
  map,
  guildId,
  channelId,
  mentions,
  lacking,
  onMentions,
}: {
  map: MapDto;
  guildId: string | null;
  channelId: string | null;
  mentions: DiscordPingMentions;
  lacking: DiscordDestinationDto['mentionEveryone'];
  onMentions(mentions: DiscordPingMentions): void;
}) {
  const roles = useMentionRoles(map.id, guildId, channelId);
  return (
    <>
      {DISCORD_PING_KINDS.map((level) => (
        <MentionPicker
          key={level}
          level={level}
          roles={roles}
          bot={guildId !== null && channelId !== null}
          lacking={lacking?.[level] === false}
          set={mentions[level]}
          onChange={(set) => onMentions({ ...mentions, [level]: set })}
        />
      ))}
    </>
  );
}

/**
 * Who a ping level mentions in this channel: @here, @everyone, roles of the server, any mix.
 * @here and @everyone need the bot's Mention Everyone permission there.
 */
function MentionPicker({
  level,
  roles,
  bot,
  lacking,
  set,
  onChange,
}: {
  level: DiscordPingKind;
  roles: ReturnType<typeof useMentionRoles>;
  bot: boolean;
  lacking: boolean;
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
      label={KINDS[level].label}
      hint={
        lacking && everyone
          ? 'The bot may not mention everyone in this channel: give it Mention Everyone there.'
          : !bot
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

/** Quiet hours, in the tab like the steps: on or off, from when until when, in which time zone. */
function QuietHoursEditor({
  value,
  onSave,
  onCancel,
}: {
  value: QuietHours;
  onSave(quiet: QuietHours): Promise<void>;
  onCancel(): void;
}) {
  const [quiet, setQuiet] = useState(value);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const footer = (
    <>
      <Button variant="ghost" onClick={onCancel}>
        Cancel
      </Button>
      <Button
        variant="primary"
        loading={saving}
        onClick={() => {
          setSaving(true);
          setError(null);
          onSave(quiet)
            .catch((e: unknown) => setError(errorText(e, 'Could not save.')))
            .finally(() => setSaving(false));
        }}
      >
        Save
      </Button>
    </>
  );
  return (
    <StepCard title="Quiet hours" footer={footer}>
      <div className={styles.formStack}>
        <Switch
          checked={quiet.enabled}
          onCheckedChange={(enabled) => setQuiet({ ...quiet, enabled })}
          label="Keep quiet at night"
        />
        {quiet.enabled && (
          <div className={styles.grid}>
            <Field label="From">
              <Input
                type="time"
                value={quiet.start}
                onChange={(e) => setQuiet({ ...quiet, start: e.target.value })}
              />
            </Field>
            <Field label="Until">
              <Input
                type="time"
                value={quiet.end}
                onChange={(e) => setQuiet({ ...quiet, end: e.target.value })}
              />
            </Field>
            <Field label="Time zone">
              <Select
                value={quiet.timeZone}
                options={timeZones(quiet.timeZone).map((z) => ({
                  value: z,
                  label: z === 'UTC' ? 'UTC, EVE time' : z.replace(/_/g, ' '),
                }))}
                onValueChange={(timeZone) => setQuiet({ ...quiet, timeZone })}
              />
            </Field>
          </div>
        )}
        {error && <span className="error">{error}</span>}
      </div>
    </StepCard>
  );
}
