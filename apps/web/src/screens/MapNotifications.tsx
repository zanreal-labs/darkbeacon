'use client';

import { useState, type FormEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BellOff, Bot, Hash, Link2, ListPlus, Megaphone, Plus, Route, Send } from 'lucide-react';
import {
  buildPath,
  DISCORD_PING_KINDS,
  DiscordNotifyKind,
  routes,
  type DiscordChannelDto,
  type DiscordMentionSet,
  type DiscordNotifyGuildsDto,
  type DiscordNotifyRolesDto,
  type DiscordNotifySettings,
  type DiscordNotifyStateDto,
  type DiscordNotifyTestDto,
  type DiscordPingKind,
  type MapDto,
  type UpdateDiscordNotifyRequest,
} from '@darkbeacon/shared';
import { api, ApiError } from '../lib/api';
import { isInstanceAdmin, useMe, useProviders } from '../lib/session';
import { relativeTime } from '../lib/time';
import {
  Badge,
  Button,
  Callout,
  Card,
  CardBody,
  CardFooter,
  CardHeader,
  Checkbox,
  ChoiceGroup,
  ConfirmDialog,
  Disclosure,
  EmptyState,
  ErrorState,
  Field,
  Input,
  MultiCombobox,
  Select,
  Skeleton,
  Switch,
  useToast,
  type ComboOption,
} from '../ui';
import styles from './settings.module.css';

const errorText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

/** The kinds in the words the settings use. */
const KINDS: Record<DiscordNotifyKind, { label: string; hint: string }> = {
  strategic: {
    label: 'Strategic pings',
    hint: 'The urgent ones. Posted in quiet hours too, without mentions.',
  },
  peacetime: { label: 'Peacetime pings', hint: 'Everything else sent from the map. Waits out quiet hours.' },
  connections: {
    label: 'New connections',
    hint: 'A hole added to the chain. A new exit posts the way home through it.',
  },
  eol: { label: 'End of life or critical', hint: 'A connection marked EOL or at critical mass.' },
  danger: { label: 'Danger', hint: 'A connection marked dangerous or bubbled, a system marked hostile.' },
  structures: { label: 'Structures', hint: 'Your structures here: low fuel, reinforced, unanchoring.' },
  kills: { label: 'Kills in the chain', hint: 'Every kill zKillboard reports in a system on the map.' },
  routes: {
    label: 'Route alerts',
    hint: 'A route a member asked about opened. Only that member is mentioned.',
  },
  wayHome: {
    label: 'Way home from the hubs',
    hint: 'Jumps from home to each hub and the exit to take, once the chain is quiet for 10 minutes.',
  },
  arrivals: { label: 'Pilots entering the chain', hint: 'Tracked pilots jumping in from outside.' },
  // Settings from before pings had levels and route alerts came through the bell; not shown.
  pings: { label: 'Rally pings', hint: '' },
  alerts: { label: 'Alerts', hint: '' },
  routeWatches: { label: 'Way-home watches', hint: '' },
};

/** Everything that is not a ping, folded away under "More events". */
const EVENT_GROUPS: ReadonlyArray<{ title: string; kinds: readonly DiscordNotifyKind[] }> = [
  { title: 'Chain', kinds: ['connections', 'eol', 'danger', 'structures'] },
  { title: 'Kills', kinds: ['kills'] },
  { title: 'Routes', kinds: ['routes', 'wayHome'] },
  { title: 'Pilots', kinds: ['arrivals'] },
];

/** The kinds the settings show, pings first. */
const SHOWN_KINDS: readonly DiscordNotifyKind[] = [
  ...DISCORD_PING_KINDS,
  ...EVENT_GROUPS.flatMap((g) => g.kinds),
];

/** A kind without a channel of its own posts to the connected one. */
const DEFAULT_CHANNEL = 'default';

const HERE = 'here';
const EVERYONE = 'everyone';
const role = (id: string) => `role:${id}`;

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
const rolesKey = (mapId: string, guildId: string) => ['discord-notify-roles', mapId, guildId] as const;

/**
 * Servers the signed-in person's own Discord user may connect this map to (the bot is public:
 * it is on servers of people who have nothing to do with this map).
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

/**
 * The connected server's roles pings may mention. The server lists them only to someone whose
 * own Discord user may configure the connected channel.
 */
function useMentionRoles(mapId: string, guildId: string | null) {
  return useQuery({
    queryKey: rolesKey(mapId, guildId ?? ''),
    queryFn: () => api<DiscordNotifyRolesDto>(buildPath(routes.discordNotify.roles.path, { mapId })),
    enabled: guildId !== null,
    staleTime: 30_000,
    retry: false,
  });
}

const channelOption = (c: DiscordChannelDto) => ({
  value: c.id,
  label: c.category ? `${c.name} · ${c.category}` : c.name,
  icon: c.kind === 'announcement' ? <Megaphone /> : <Hash />,
});

/** Discord's page that adds the bot to a server; it comes back here with the server picked. */
function InstallLink({ url, children }: { url: string; children: ReactNode }) {
  return (
    <Button asChild icon={<Plus />}>
      <a href={url}>{children}</a>
    </Button>
  );
}

/** The Discord part of a map's Notifications tab (the bundled discord-notify plugin). */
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
        <CardHeader title="Discord" description="Posts what matters on this map to a Discord channel." />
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
        <CardHeader title="Discord" description="Posts what matters on this map to a Discord channel." />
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
  return <DiscordSettings key={JSON.stringify(state.data.target)} map={map} state={state.data} />;
}

function DiscordSettings({ map, state }: { map: MapDto; state: DiscordNotifyStateDto }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [draft, setDraft] = useState<DiscordNotifySettings | null>(null);
  const [disconnecting, setDisconnecting] = useState(false);
  const settings: DiscordNotifySettings = draft ?? state;
  const change = (patch: Partial<DiscordNotifySettings>) => setDraft({ ...settings, ...patch });
  const path = buildPath(routes.discordNotify.update.path, { mapId: map.id });

  const save = useMutation({
    mutationFn: (body: UpdateDiscordNotifyRequest) =>
      api<DiscordNotifyStateDto>(path, { method: 'PUT', json: body }),
    onSuccess: (data) => {
      queryClient.setQueryData(notifyKey(map.id), data);
      setDraft(null);
    },
  });
  const test = useMutation({
    mutationFn: () =>
      api<DiscordNotifyTestDto>(buildPath(routes.discordNotify.test.path, { mapId: map.id }), {
        method: 'POST',
      }),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: notifyKey(map.id) });
      toast(
        result.ok
          ? { title: 'Test posted', description: 'Check the channel.', tone: 'success' }
          : { title: 'Test failed', description: result.error ?? 'Discord did not take it.', tone: 'danger' },
      );
    },
    onError: (error) =>
      toast({ title: 'Test failed', description: errorText(error, 'Try again.'), tone: 'danger' }),
  });

  const wayHomeTest = useMutation({
    mutationFn: () =>
      api<DiscordNotifyTestDto>(buildPath(routes.discordNotify.testWayHome.path, { mapId: map.id }), {
        method: 'POST',
      }),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: notifyKey(map.id) });
      toast(
        result.ok
          ? { title: 'Way home posted', description: 'Check the channel.', tone: 'success' }
          : { title: 'Not posted', description: result.error ?? 'Discord did not take it.', tone: 'danger' },
      );
    },
    onError: (error) =>
      toast({ title: 'Not posted', description: errorText(error, 'Try again.'), tone: 'danger' }),
  });

  const status = state.status;
  const failing =
    status.lastErrorAt !== null && (status.lastSentAt === null || status.lastErrorAt > status.lastSentAt);
  const badge = !state.target ? (
    <Badge>Not connected</Badge>
  ) : !settings.enabled ? (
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

  if (!state.target) return <ConnectTarget map={map} state={state} badge={badge} />;

  return (
    <Card>
      <CardHeader
        title={<span className={styles.rowTitle}>Discord {badge}</span>}
        description="Posts what matters on this map to a Discord channel, a few seconds after it happens."
        actions={
          state.target && (
            <Switch
              checked={settings.enabled}
              disabled={save.isPending}
              onCheckedChange={(enabled) =>
                save.mutate(
                  { enabled },
                  {
                    onError: (e) =>
                      toast({
                        title: 'Could not save',
                        description: errorText(e, 'Try again.'),
                        tone: 'danger',
                      }),
                  },
                )
              }
              label={<span className="sr-only">Post to Discord</span>}
            />
          )
        }
      />
      <CardBody>
        <div className={styles.formStack}>
          <div className={styles.target}>
            <span className={styles.subjectIcon} aria-hidden>
              {state.target.kind === 'channel' ? <Bot /> : <Link2 />}
            </span>
            <div className={styles.rowBody}>
              <div className={styles.rowTitle}>{state.target.label}</div>
              <div className={styles.rowMeta}>
                {status.lastSentAt ? `Last posted ${relativeTime(status.lastSentAt)}` : 'Nothing posted yet'}
                {status.pending > 0 && ` · ${status.pending} waiting`}
              </div>
            </div>
            <Button size="sm" onClick={() => setDisconnecting(true)}>
              Disconnect
            </Button>
          </div>
          {status.blocked ? (
            <Callout tone="danger" title="Nothing is posted for now">
              {status.blocked}
            </Callout>
          ) : (
            failing &&
            status.lastError && (
              <Callout tone="danger" title={`Posting failed ${relativeTime(status.lastErrorAt!)}`}>
                {status.lastError}
              </Callout>
            )
          )}
          {state.guild && !state.guild.present && state.installUrl && (
            <div className={styles.actionsRow}>
              <InstallLink url={state.installUrl}>Add Darkbeacon to {state.guild.name}</InstallLink>
            </div>
          )}

          {state.target && (
            <>
              <fieldset className={styles.fieldset}>
                <legend className={styles.legend}>Pings</legend>
                <p className={styles.legendHint}>
                  What members send from the map. Each level has its own mentions.
                </p>
                {DISCORD_PING_KINDS.map((level) => (
                  <PingLevel
                    key={level}
                    map={map}
                    level={level}
                    state={state}
                    settings={settings}
                    onChange={change}
                  />
                ))}
              </fieldset>

              <Disclosure icon={<ListPlus aria-hidden />} title="More events" summary={moreSummary(settings)}>
                <div className={styles.formStack}>
                  {EVENT_GROUPS.map((group) => (
                    <fieldset key={group.title} className={styles.fieldset}>
                      <legend className={styles.legend}>{group.title}</legend>
                      <div className={styles.eventPicker}>
                        {group.kinds.map((kind) => (
                          <Checkbox
                            key={kind}
                            checked={settings.kinds[kind] ?? false}
                            onCheckedChange={(on) => change({ kinds: { ...settings.kinds, [kind]: on } })}
                            label={KINDS[kind].label}
                            description={KINDS[kind].hint}
                          />
                        ))}
                      </div>
                    </fieldset>
                  ))}
                </div>
              </Disclosure>

              {state.target.kind === 'channel' && state.target.guildId && (
                <KindChannels
                  map={map}
                  guildId={state.target.guildId}
                  connected={state.target.label}
                  settings={settings}
                  labels={state.channelLabels ?? {}}
                  onChange={(channels) => change({ channels })}
                />
              )}

              <fieldset className={styles.fieldset}>
                <legend className={styles.legend}>Quiet hours</legend>
                <Switch
                  checked={settings.quietHours.enabled}
                  onCheckedChange={(enabled) => change({ quietHours: { ...settings.quietHours, enabled } })}
                  label="Keep quiet at night"
                  description="Only strategic pings, urgent events and route alerts are posted then, without mentions."
                />
                {settings.quietHours.enabled && (
                  <div className={styles.grid}>
                    <Field label="From">
                      <Input
                        type="time"
                        value={settings.quietHours.start}
                        onChange={(e) =>
                          change({ quietHours: { ...settings.quietHours, start: e.target.value } })
                        }
                      />
                    </Field>
                    <Field label="Until">
                      <Input
                        type="time"
                        value={settings.quietHours.end}
                        onChange={(e) =>
                          change({ quietHours: { ...settings.quietHours, end: e.target.value } })
                        }
                      />
                    </Field>
                    <Field label="Time zone">
                      <Select
                        value={settings.quietHours.timeZone}
                        options={timeZones(settings.quietHours.timeZone).map((z) => ({
                          value: z,
                          label: z === 'UTC' ? 'UTC (EVE time)' : z.replace(/_/g, ' '),
                        }))}
                        onValueChange={(timeZone) =>
                          change({ quietHours: { ...settings.quietHours, timeZone } })
                        }
                      />
                    </Field>
                  </div>
                )}
              </fieldset>
              {save.error && <span className="error">{errorText(save.error, 'Could not save.')}</span>}
            </>
          )}
        </div>
      </CardBody>
      {state.target && (
        <CardFooter>
          <Button icon={<Send />} loading={test.isPending} onClick={() => test.mutate()}>
            Send test
          </Button>
          {settings.kinds.wayHome && (
            <Button icon={<Route />} loading={wayHomeTest.isPending} onClick={() => wayHomeTest.mutate()}>
              Send the way home
            </Button>
          )}
          {draft && (
            <Button variant="ghost" onClick={() => setDraft(null)}>
              Discard
            </Button>
          )}
          <Button
            variant="primary"
            loading={save.isPending}
            disabled={!draft}
            onClick={() => {
              const { kinds, mentions, quietHours } = settings;
              const channels =
                state.target?.kind === 'channel'
                  ? Object.fromEntries(
                      DiscordNotifyKind.options.map((k) => [k, settings.channels?.[k] ?? null] as const),
                    )
                  : undefined;
              save.mutate(
                { kinds, mentions, quietHours, ...(channels ? { channels } : {}) },
                { onSuccess: () => toast({ title: 'Discord notifications saved', tone: 'success' }) },
              );
            }}
          >
            Save
          </Button>
        </CardFooter>
      )}
      <ConfirmDialog
        open={disconnecting}
        onOpenChange={setDisconnecting}
        title="Disconnect Discord?"
        description="Nothing more is posted, and messages waiting to go out are dropped. Your choices are kept."
        confirmLabel="Disconnect"
        tone="danger"
        onConfirm={() => save.mutateAsync({ target: null })}
      />
    </Card>
  );
}

/** "3 on" when some of the folded events are on, "All off" otherwise. */
function moreSummary(settings: DiscordNotifySettings): string {
  const on = EVENT_GROUPS.flatMap((g) => g.kinds).filter((k) => settings.kinds[k]).length;
  return on === 0 ? 'All off' : `${on} on`;
}

/**
 * One ping level: its switch, and who it mentions (@here, @everyone, roles of the connected
 * server, any mix). @here and @everyone need the bot's Mention Everyone permission where the
 * pings go, and so do roles nobody may mention; the settings say when it is missing.
 */
function PingLevel({
  map,
  level,
  state,
  settings,
  onChange,
}: {
  map: MapDto;
  level: DiscordPingKind;
  state: DiscordNotifyStateDto;
  settings: DiscordNotifySettings;
  onChange(patch: Partial<DiscordNotifySettings>): void;
}) {
  const bot = state.target?.kind === 'channel' ? state.target.guildId : null;
  const roles = useMentionRoles(map.id, bot);
  const on = settings.kinds[level] ?? false;
  const set = settings.mentions[level];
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
      .map((id) => ({ key: role(id), label: roles.isPending ? 'Role…' : 'A removed role' })),
  ];
  const everyone = set.here || set.everyone;
  const unmentionable = known.filter((r) => set.roles.includes(r.id) && !r.mentionable);
  const lacking = state.mentionEveryone?.[level] === false && (everyone || unmentionable.length > 0);
  return (
    <div className={styles.pingLevel}>
      <Switch
        checked={on}
        onCheckedChange={(next) => onChange({ kinds: { ...settings.kinds, [level]: next } })}
        label={KINDS[level].label}
        description={KINDS[level].hint}
      />
      <Field
        label="Mention"
        hint={
          !bot
            ? 'Roles need a channel connected through the Darkbeacon bot.'
            : roles.data && !roles.data.linked
              ? 'Connect your Discord account to pick roles.'
              : roles.isError
                ? errorText(roles.error, 'Roles could not be read.')
                : level === 'peacetime' && !everyone && set.roles.length === 0
                  ? 'Nobody unless you pick someone.'
                  : undefined
        }
      >
        <MultiCombobox
          aria-label={`Who ${KINDS[level].label.toLowerCase()} mention`}
          options={options}
          value={mentionKeys(set)}
          disabled={!on}
          placeholder={set.here || set.everyone || set.roles.length ? 'Add…' : 'Nobody'}
          empty="No role by that name"
          onChange={(keys) => onChange({ mentions: { ...settings.mentions, [level]: mentionSet(keys) } })}
        />
      </Field>
      {on && lacking && (
        <Callout tone="warning" title="The bot cannot mention everyone there">
          {everyone
            ? 'Without the Mention Everyone permission in that channel, @here and @everyone show as plain text'
            : `Without the Mention Everyone permission in that channel, ${unmentionable
                .map((r) => `@${r.name}`)
                .join(', ')} cannot be pinged`}
          . Give Darkbeacon&apos;s role Mention Everyone in the channel settings.
        </Callout>
      )}
    </div>
  );
}

/**
 * Each kind posts to the connected channel unless it has its own, on the same server. Only
 * channels the person's own Discord user may configure are offered.
 */
function KindChannels({
  map,
  guildId,
  connected,
  settings,
  labels,
  onChange,
}: {
  map: MapDto;
  guildId: string;
  connected: string;
  settings: DiscordNotifySettings;
  labels: Partial<Record<DiscordNotifyKind, string>>;
  onChange(channels: NonNullable<DiscordNotifySettings['channels']>): void;
}) {
  const channels = useBindableChannels(map.id, guildId);
  const kinds = SHOWN_KINDS.filter((kind) => settings.kinds[kind]);
  const current = settings.channels ?? {};
  return (
    <fieldset className={styles.fieldset}>
      <legend className={styles.legend}>Channels</legend>
      <p className={styles.legendHint}>
        Everything goes to {connected} unless a kind has its own channel on the same server.
      </p>
      <div className={styles.kindChannels}>
        {kinds.map((kind) => {
          const value = current[kind] ?? DEFAULT_CHANNEL;
          const known = (channels.data ?? []).some((c) => c.id === value);
          return (
            <div key={kind} className={styles.kindChannel}>
              <span className={styles.kindChannelLabel}>{KINDS[kind].label}</span>
              {channels.isPending ? (
                <Skeleton height={32} radius={6} />
              ) : (
                <Select
                  aria-label={`Channel for ${KINDS[kind].label.toLowerCase()}`}
                  value={value}
                  onValueChange={(channelId) => {
                    const next = { ...current };
                    if (channelId === DEFAULT_CHANNEL) delete next[kind];
                    else next[kind] = channelId;
                    onChange(next);
                  }}
                  options={[
                    { value: DEFAULT_CHANNEL, label: 'The connected channel' },
                    ...(value !== DEFAULT_CHANNEL && !known
                      ? [{ value, label: labels[kind] ?? 'A channel', icon: <Hash /> }]
                      : []),
                    ...(channels.data ?? []).map(channelOption),
                  ]}
                />
              )}
            </div>
          );
        })}
      </div>
    </fieldset>
  );
}

/** Where the posts go: a channel the bot may post to on a server the person manages, or a webhook. */
function ConnectTarget({
  map,
  state,
  badge,
}: {
  map: MapDto;
  state: DiscordNotifyStateDto;
  badge: ReactNode;
}) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const { bot } = state;
  const [kind, setKind] = useState<'webhook' | 'channel'>(bot ? 'channel' : 'webhook');
  const [url, setUrl] = useState('');
  const [picked, setPicked] = useState<{ guildId: string | null; channelId: string | null } | null>(null);
  // Back from adding the bot to a server, that server comes picked.
  const hint = useSearchParams().get('guild');
  const guilds = useBindableGuilds(map.id, hint, bot && kind === 'channel');
  const hinted = guilds.data?.guilds.some((g) => g.id === hint) ? hint : null;
  const guildId = picked ? picked.guildId : hinted;
  const channelId = picked?.channelId ?? null;
  const connect = useMutation({
    mutationFn: (body: UpdateDiscordNotifyRequest) =>
      api<DiscordNotifyStateDto>(buildPath(routes.discordNotify.update.path, { mapId: map.id }), {
        method: 'PUT',
        json: body,
      }),
    onSuccess: (data) => {
      queryClient.setQueryData(notifyKey(map.id), data);
      toast({
        title: `Connected to ${data.target?.label ?? 'Discord'}`,
        description: 'Send a test to check it.',
        tone: 'success',
      });
    },
  });
  const ready = kind === 'webhook' ? url.trim().length > 0 : guildId !== null && channelId !== null;
  const error = connect.error ? errorText(connect.error, 'Could not connect.') : undefined;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    connect.mutate({
      target:
        kind === 'webhook'
          ? { kind: 'webhook', url: url.trim() }
          : { kind: 'channel', guildId: guildId!, channelId: channelId! },
      enabled: true,
    });
  };
  return (
    <Card>
      <form onSubmit={submit} aria-label="Connect Discord">
        <CardHeader
          title={<span className={styles.rowTitle}>Discord {badge}</span>}
          description="Posts what matters on this map to a Discord channel, a few seconds after it happens."
        />
        <CardBody>
          <div className={styles.formStack}>
            <ChoiceGroup
              aria-label="Where to post"
              value={kind}
              onValueChange={(k) => setKind(k as 'webhook' | 'channel')}
              options={[
                {
                  value: 'channel',
                  label: 'A channel, through the Darkbeacon bot',
                  icon: <Bot />,
                  disabled: !bot,
                  description: bot
                    ? 'On a server where you may manage the channel. The bot can also mention a role.'
                    : 'Needs the instance bot (Admin, Instance, Discord bot).',
                },
                {
                  value: 'webhook',
                  label: 'A channel webhook',
                  icon: <Link2 />,
                  description:
                    'In Discord: channel settings, Integrations, Webhooks, New webhook, Copy webhook URL.',
                },
              ]}
            />
            {kind === 'webhook' ? (
              <Field label="Webhook URL" error={error}>
                <Input
                  type="url"
                  autoComplete="off"
                  placeholder="https://discord.com/api/webhooks/…"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                />
              </Field>
            ) : (
              <BotTarget
                map={map}
                state={state}
                guilds={guilds}
                guildId={guildId}
                channelId={channelId}
                error={error}
                onGuild={(id) => setPicked({ guildId: id, channelId: null })}
                onChannel={(id) => setPicked({ guildId, channelId: id })}
              />
            )}
          </div>
        </CardBody>
        <CardFooter>
          <Button type="submit" variant="primary" loading={connect.isPending} disabled={!ready}>
            Connect
          </Button>
        </CardFooter>
      </form>
    </Card>
  );
}

/**
 * The bot's server and channel. The bot is public, so only servers where the person's own
 * Discord account may manage channels are offered, and the server checks it again on Connect.
 */
function BotTarget({
  map,
  state,
  guilds,
  guildId,
  channelId,
  error,
  onGuild,
  onChannel,
}: {
  map: MapDto;
  state: DiscordNotifyStateDto;
  guilds: ReturnType<typeof useBindableGuilds>;
  guildId: string | null;
  channelId: string | null;
  error: string | undefined;
  onGuild(guildId: string): void;
  onChannel(channelId: string): void;
}) {
  const providers = useProviders();
  const channels = useBindableChannels(map.id, guildId);
  if (guilds.isPending) return <Skeleton height={64} radius={8} />;
  if (guilds.isError)
    return <ErrorState compact error={guilds.error} onRetry={() => void guilds.refetch()} />;
  const install = state.installUrl && (
    <InstallLink url={state.installUrl}>Add Darkbeacon to your server</InstallLink>
  );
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
  const list = guilds.data.guilds;
  return (
    <>
      <div className={styles.grid}>
        <Field label="Server">
          <Select
            value={guildId ?? undefined}
            onValueChange={onGuild}
            disabled={list.length === 0}
            placeholder={list.length ? 'Pick a server' : 'None of your servers has Darkbeacon yet'}
            options={list.map((g) => ({
              value: g.id,
              label: g.name,
              icon: g.iconUrl ? <img src={g.iconUrl} alt="" className={styles.guildIcon} /> : undefined,
            }))}
          />
        </Field>
        <Field label="Channel" error={error}>
          {guildId && channels.isPending ? (
            <Skeleton height={32} radius={6} />
          ) : (
            <Select
              value={channelId ?? undefined}
              onValueChange={onChannel}
              disabled={!guildId || !channels.data?.length}
              placeholder={
                guildId
                  ? channels.data?.length
                    ? 'Pick a channel'
                    : 'No channel you may manage there'
                  : 'Pick a server first'
              }
              options={(channels.data ?? []).map(channelOption)}
            />
          )}
        </Field>
      </div>
      {install && (
        <div className={styles.installRow}>
          {install}
          <span className={styles.rowMeta}>
            Needs Manage Server there. You come back here with the server picked.
          </span>
        </div>
      )}
    </>
  );
}
