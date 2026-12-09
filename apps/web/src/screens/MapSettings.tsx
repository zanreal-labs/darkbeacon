'use client';

import {
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type ReactNode,
} from 'react';
import { useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowUp,
  Bell,
  Bookmark,
  Copy,
  Eye,
  Globe,
  History,
  Import,
  KeyRound,
  Network,
  Plus,
  Radar,
  Radio,
  Route,
  Search,
  Send,
  Settings2,
  ShieldCheck,
  Tags,
  Trash2,
  TriangleAlert,
  Type,
  Users,
  Waypoints,
  Webhook,
  X,
} from 'lucide-react';
import { DiscordNotifications } from './MapNotifications';
import { MapPublicLinkSettings } from './MapPublicLink';
import { MapSharing } from './MapSharing';
import { MapAccessSection } from './MapAccess';
import { MapCharactersSection, MapOpeningCard } from './MapCharacters';
import { MapTrackingSettings } from '../map/characters/MapTrackingSettings';
import { MapTransferSection } from './MapTransfer';
import { MapAutoMapSettings } from './MapAutoMapSettings';
import {
  buildPath,
  MAP_DESCRIPTION_MAX,
  type MapRole,
  routes,
  type CreatedWebhookDto,
  type LabelDto,
  type MapDto,
  type SystemLabelDto,
  type UpdateMapRequest,
  type WebhookDeliveryDto,
  type WebhookDto,
} from '@darkbeacon/shared';
import { api, ApiError } from '../lib/api';
import {
  isPersonalSection,
  mapSettingsHref,
  mapSettingsSections,
  type MapSettingsSection,
} from '../lib/map-settings';
import { mapPermissions, type MapPermissions } from '../lib/roles';
import { relativeTime } from '../lib/time';
import { track } from '../lib/telemetry';
import { useMapSettings } from '../lib/useMapSettings';
import { BookmarkLabelSettings } from '../map/BookmarkSettings';
import { CanvasSettings } from '../map/canvas/CanvasSettings';
import { MapHistory } from '../map/history/MapHistory';
import { BridgesSettings, RoutesSettings } from '../map/routes/RoutingSettings';
import { PluginSlot } from '../plugins/PluginSlot';
import {
  Badge,
  Button,
  Callout,
  Card,
  CardBody,
  CardHeader,
  Checkbox,
  ConfirmDialog,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogPanel,
  DialogSheet,
  DialogTitle,
  EmptyState,
  ErrorState,
  Field,
  IconButton,
  Input,
  SheetBody,
  SheetHeader,
  Skeleton,
  SkeletonRows,
  Stack,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  Tooltip,
  useToast,
} from '../ui';
import { SignatureRetention } from './SignatureRetention';
import { MapImportSettings } from './MapImportSettings';
import dialog from './MapSettings.module.css';
import styles from './settings.module.css';

const errorText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

interface Findable {
  title: string;
  /** The labels of its settings, which the search finds it by. */
  find: readonly string[];
}

interface Section extends Findable {
  id: MapSettingsSection;
  icon: ReactNode;
  render(map: MapDto, can: MapPermissions): ReactNode;
}

const SECTIONS: readonly Section[] = [
  {
    id: 'general',
    title: 'General',
    icon: <Settings2 />,
    find: ['Name', 'Address', 'Description'],
    render: (map) => <GeneralSettings map={map} />,
  },
  {
    id: 'automap',
    title: 'Auto-mapping',
    icon: <Radar />,
    find: [
      'Auto-mapping adds systems in',
      'Wormhole space',
      'High-sec',
      'Low-sec',
      'Null-sec',
      'Pochven',
      'Known-space jumps',
      'Systems never added',
    ],
    render: (map) => (
      <Pane>
        <MapAutoMapSettings key={map.id} map={map} />
      </Pane>
    ),
  },
  {
    id: 'access',
    title: 'Access',
    icon: <ShieldCheck />,
    find: [
      'Who can ping',
      'Who can send strategic pings',
      'FCs',
      'Who can copy systems',
      'Who can paste systems',
      'Access rules',
      'Copy rules from another map',
    ],
    render: (map, can) => (
      <Pane>
        <MapAccessSection key={map.id} map={map} can={can} />
      </Pane>
    ),
  },
  {
    id: 'characters',
    title: 'Characters',
    icon: <Users />,
    find: [
      'Who shows as on the map',
      'Characters on this map',
      'Only with every character tracked',
      'Offline characters',
      'Tracked characters',
    ],
    render: (map, can) => (
      <Pane>
        {can.admin && <MapOpeningCard map={map} />}
        <MapCharactersSection map={map} />
      </Pane>
    ),
  },
  {
    id: 'sharing',
    title: 'Sharing',
    icon: <Network />,
    find: ['Share this map', 'Shared with this map', 'This map shared with others'],
    render: (map) => (
      <Pane>
        <MapSharing map={map} />
      </Pane>
    ),
  },
  {
    id: 'public',
    title: 'Public link',
    icon: <Globe />,
    find: ['Public link', 'Readable link', 'AI agents', 'Ask search engines not to index it'],
    render: (map) => (
      <Pane>
        <MapPublicLinkSettings map={map} />
      </Pane>
    ),
  },
  {
    id: 'labels',
    title: 'Labels',
    icon: <Type />,
    find: ['Labels'],
    render: (map) => <SystemLabelSettings key={map.id} map={map} />,
  },
  {
    id: 'tags',
    title: 'Tags',
    icon: <Tags />,
    find: ['Tags'],
    render: (map) => <TagSettings key={map.id} map={map} />,
  },
  {
    id: 'bookmarks',
    title: 'Bookmark labels',
    icon: <Bookmark />,
    find: ['Map default template', 'Your template', 'Your numbering order', 'Your bookmark labels'],
    render: (map, can) => (
      <Pane>
        <BookmarkLabelSettings key={map.id} map={map} canManage={can.manage} canEdit={can.edit} />
      </Pane>
    ),
  },
  {
    id: 'signatures',
    title: 'Signatures',
    icon: <Radar />,
    find: ['Old signatures'],
    render: (map) => (
      <Pane>
        <SignatureRetention key={map.id} map={map} />
      </Pane>
    ),
  },
  {
    id: 'routes',
    title: 'Routes',
    icon: <Route />,
    find: ['Map hubs', 'Thera and Turnur'],
    render: (map, can) => (
      <Pane>
        <RoutesSettings map={map} can={can} />
      </Pane>
    ),
  },
  {
    id: 'bridges',
    title: 'Bridges',
    icon: <Waypoints />,
    find: ['Jump bridges', 'Import jump bridges'],
    render: (map) => (
      <Pane>
        <BridgesSettings key={map.id} map={map} />
      </Pane>
    ),
  },
  {
    id: 'discord',
    title: 'Discord',
    icon: <Bell />,
    find: ['Discord', 'Channel', 'Quiet hours'],
    render: (map) => (
      <Pane>
        <DiscordNotifications map={map} />
      </Pane>
    ),
  },
  {
    id: 'webhooks',
    title: 'Webhooks',
    icon: <Webhook />,
    find: ['Webhooks', 'Add webhook'],
    render: (map) => (
      <Pane>
        <Webhooks map={map} />
      </Pane>
    ),
  },
  {
    id: 'import',
    title: 'Import',
    icon: <Import />,
    find: ['Import from Wanderer', 'Sync from Wanderer'],
    render: (map) => (
      <Pane>
        <MapImportSettings map={map} />
      </Pane>
    ),
  },
  {
    id: 'transfer',
    title: 'Copy and hand over',
    icon: <Copy />,
    find: ['Duplicate', 'Map file', 'Settings file', 'New owner'],
    render: (map, can) => (
      <Pane>
        <MapTransferSection map={map} can={can} />
      </Pane>
    ),
  },
  {
    id: 'history',
    title: 'History',
    icon: <History />,
    find: ['History'],
    render: (map, can) => (
      <Pane>
        <MapHistory key={map.id} map={map} can={can} />
      </Pane>
    ),
  },
  {
    id: 'danger',
    title: 'Danger zone',
    icon: <TriangleAlert />,
    find: ['Delete this map'],
    render: (map) => (
      <Pane>
        <DeleteMap map={map} />
      </Pane>
    ),
  },
];

/**
 * A person's own settings, not the map's: each opens over the map on its own (Tracking from the
 * characters dialog, Map view from the layout menu). The settings search still finds them.
 */
const PERSONAL: readonly (Findable & { id: 'tracking' | 'view'; icon: ReactNode })[] = [
  { id: 'tracking', title: 'Tracking', icon: <Radio />, find: ['Tracking on this map'] },
  {
    id: 'view',
    title: 'Map view',
    icon: <Eye />,
    find: ['Canvas', 'Background', 'Minimap', 'Snap to grid', 'Drag to select', 'Dotlan opens'],
  },
];

/**
 * What `?settings=<section>` opens over the live map: the map's settings, or Tracking or Map view,
 * a person's own, on their own (old links to them land there too).
 */
export function MapSettingsDialog({ map, role }: { map: MapDto; role: MapRole | null | undefined }) {
  const { section } = useMapSettings();
  return isPersonalSection(section) ? (
    <PersonalSettingsDialog map={map} role={role} section={section} />
  ) : (
    <MapSettingsSheet map={map} role={role} />
  );
}

/** Tracking or Map view, over the map; on phones the bottom sheet. */
function PersonalSettingsDialog({
  map,
  role,
  section,
}: {
  map: MapDto;
  role: MapRole | null | undefined;
  section: 'tracking' | 'view';
}) {
  const can = mapPermissions(role);
  const { hide } = useMapSettings();
  useEffect(() => {
    track('page_viewed', { page: 'map_settings', section });
  }, [section]);
  const title = PERSONAL.find((p) => p.id === section)!.title;
  return (
    <DialogPanel
      open
      onOpenChange={(open) => !open && hide()}
      width={section === 'view' ? 560 : 520}
      aria-describedby={undefined}
      // The map's own keys stay with the map; the sheet itself takes the focus, no ring on the X.
      onKeyDown={(e) => e.stopPropagation()}
      onOpenAutoFocus={(e) => {
        e.preventDefault();
        (e.currentTarget as HTMLElement | null)?.focus();
      }}
    >
      <SheetHeader title={title} />
      <SheetBody>
        <div className={dialog.personal}>
          {section === 'tracking' ? (
            <MapTrackingSettings key={map.id} map={map} can={can} />
          ) : (
            <CanvasSettings />
          )}
        </div>
      </SheetBody>
    </DialogPanel>
  );
}

/**
 * Settings of a map, in a dialog over the live map (managers and up). It is open while the
 * address has `?settings=<section>`: the rail's settings button sets it, old links to
 * `/m/<slug>/settings` arrive with it, and closing the dialog drops it again. Nothing navigates,
 * so the map behind keeps its view, its selection and its live updates.
 */
function MapSettingsSheet({ map, role }: { map: MapDto; role: MapRole | null | undefined }) {
  const can = mapPermissions(role);
  const { section, show, hide } = useMapSettings();
  const body = useRef<HTMLDivElement>(null);
  const allowed = mapSettingsSections(can);
  const sections = SECTIONS.filter((s) => allowed.includes(s.id));
  const first = sections[0];
  // An unknown or forbidden section (an old link, a role that changed) opens the first one.
  const current = sections.find((s) => s.id === section) ?? first;
  const viewed = section !== null ? current?.id : undefined;
  useEffect(() => {
    if (viewed) track('page_viewed', { page: 'map_settings', section: viewed });
  }, [viewed]);
  const [query, setQuery] = useState('');
  const needle = query.trim().toLowerCase();
  const listed = needle ? sections.filter((s) => matches(s, needle)) : sections;
  // A person's own settings open on their own; the search still leads to them.
  const elsewhere = needle ? PERSONAL.filter((p) => matches(p, needle)) : [];
  // No section has it: the pane says so (and opens Tracking or Map view when they have it).
  const none = needle !== '' && listed.length === 0;
  // A search always opens its first matching section, never the one open before it.
  const search = (value: string) => {
    setQuery(value);
    const next = value.trim().toLowerCase();
    if (!next) return;
    const hit = sections.find((s) => matches(s, next));
    if (hit && hit.id !== current?.id) show(hit.id);
  };
  // Brings the first setting whose label matches into view in the open section.
  useEffect(() => {
    if (!needle) return;
    const frame = requestAnimationFrame(() => {
      const panel = body.current?.querySelector('[role="tabpanel"][data-state="active"]');
      const labels = panel?.querySelectorAll<HTMLElement>('[data-setting], h2, label, legend') ?? [];
      const hit = [...labels].find((el) =>
        (el.dataset.setting ?? el.textContent ?? '').toLowerCase().includes(needle),
      );
      hit?.scrollIntoView?.({ block: 'nearest' });
    });
    return () => cancelAnimationFrame(frame);
  }, [needle, current?.id]);
  if (!first || !current) return null;

  return (
    <Dialog open={section !== null} onOpenChange={(open) => !open && hide()}>
      <DialogSheet
        width={960}
        height={720}
        // The map's own keys (F, C, L, /, Escape for the legend) stay with the map.
        onKeyDown={(e) => e.stopPropagation()}
        onOpenAutoFocus={(e) => {
          // The open section, so the arrow keys move between sections at once. On touch screens
          // the sheet itself, so no focus ring greets a tap and no keyboard pops up.
          e.preventDefault();
          const touch = window.matchMedia?.('(pointer: coarse)').matches;
          const target = touch
            ? body.current?.closest<HTMLElement>('[role="dialog"]')
            : body.current?.querySelector<HTMLElement>('[role="tab"][data-state="active"]');
          target?.focus();
        }}
      >
        <Tabs
          ref={body}
          value={none ? '' : current.id}
          onValueChange={show}
          orientation="vertical"
          className={dialog.layout}
        >
          <header className={dialog.header}>
            <div className={dialog.heading}>
              <DialogTitle className={dialog.title}>Map settings</DialogTitle>
              <DialogDescription className={dialog.subtitle}>{map.name}</DialogDescription>
            </div>
            <DialogClose asChild>
              <IconButton label="Close" icon={<X />} size="sm" tooltip={false} />
            </DialogClose>
          </header>
          <div className={dialog.side} data-elsewhere={elsewhere.length > 0 || undefined}>
            <Input
              icon={<Search />}
              className={dialog.search}
              placeholder="Search settings"
              aria-label="Search settings"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            <TabsList className={dialog.nav} aria-label="Map settings sections">
              {listed.map((s) => (
                <TabsTrigger key={s.id} value={s.id} icon={s.icon} data-section={s.id}>
                  {s.title}
                </TabsTrigger>
              ))}
            </TabsList>
            {elsewhere.length > 0 && (
              <div className={dialog.elsewhere}>
                {elsewhere.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={dialog.elsewhereItem}
                    onClick={() => show(p.id)}
                  >
                    {p.icon}
                    {p.title}
                  </button>
                ))}
              </div>
            )}
          </div>
          {none && (
            <div className={`${dialog.panel} ${dialog.nothing}`}>
              <EmptyState
                compact
                title={
                  elsewhere.length === 0
                    ? 'No setting matches'
                    : elsewhere.length === 1
                      ? `${elsewhere[0]!.title} is your own setting, not the map's`
                      : `${elsewhere.map((p) => p.title).join(' and ')} are your own settings, not the map's`
                }
                actions={
                  elsewhere.length > 0 &&
                  elsewhere.map((p) => (
                    <Button key={p.id} icon={p.icon} onClick={() => show(p.id)}>
                      Open {p.title}
                    </Button>
                  ))
                }
              />
            </div>
          )}
          {sections.map((s) => (
            <TabsContent key={s.id} value={s.id} className={dialog.panel}>
              {s.render(map, can)}
            </TabsContent>
          ))}
        </Tabs>
      </DialogSheet>
    </Dialog>
  );
}

/** Whether a section's name or one of its settings' labels holds `needle` (lower case). */
function matches(section: Findable, needle: string): boolean {
  return [section.title, ...section.find].some((label) => label.toLowerCase().includes(needle));
}

/**
 * One section of the dialog: its cards scroll on their own; `footer` (the buttons of the
 * section's form) stays at the bottom, always in reach.
 */
function Pane({ children, footer }: { children: ReactNode; footer?: ReactNode }) {
  return (
    <div className={dialog.pane}>
      <div className={dialog.scroll}>{children}</div>
      {footer && <div className={dialog.footer}>{footer}</div>}
    </div>
  );
}

function useMapUpdated() {
  const queryClient = useQueryClient();
  return (map: MapDto) => {
    queryClient.setQueryData(['map', map.slug], map);
    void queryClient.invalidateQueries({ queryKey: ['maps'] });
  };
}

// ---- General ----------------------------------------------------------------------------------

function GeneralSettings({ map }: { map: MapDto }) {
  const router = useRouter();
  const formId = useId();
  const toast = useToast();
  const updated = useMapUpdated();
  const [name, setName] = useState(map.name);
  const [slug, setSlug] = useState(map.slug);
  const [description, setDescription] = useState(map.description ?? '');
  const dirty =
    name.trim() !== map.name || slug !== map.slug || description.trim() !== (map.description ?? '');
  const save = useMutation({
    mutationFn: (body: UpdateMapRequest) =>
      api<MapDto>(buildPath(routes.maps.update.path, { mapId: map.id }), { method: 'PATCH', json: body }),
    onSuccess: (next) => {
      updated(next);
      toast({ title: 'Map settings saved', tone: 'success' });
      if (next.slug !== map.slug) router.replace(mapSettingsHref(next.slug));
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate({ name: name.trim(), slug, description: description.trim() });
  };

  return (
    <Pane
      footer={
        <>
          {dirty && (
            <Button
              variant="ghost"
              onClick={() => {
                setName(map.name);
                setSlug(map.slug);
                setDescription(map.description ?? '');
              }}
            >
              Discard
            </Button>
          )}
          <Button type="submit" form={formId} variant="primary" loading={save.isPending} disabled={!dirty}>
            Save changes
          </Button>
        </>
      }
    >
      <Card>
        <form id={formId} onSubmit={submit} aria-label="General">
          <CardHeader title="General" description="The map's name, its address and what it is for." />
          <CardBody>
            <div className={styles.formStack}>
              <div className={styles.grid}>
                <Field label="Name">
                  <Input required maxLength={64} value={name} onChange={(e) => setName(e.target.value)} />
                </Field>
                <Field
                  label="Address"
                  hint="Changing it breaks old links."
                  error={save.error ? errorText(save.error, 'Could not save.') : undefined}
                >
                  <Input
                    mono
                    required
                    minLength={2}
                    maxLength={48}
                    pattern="[a-z0-9]+(-[a-z0-9]+)*"
                    icon={
                      <span className="mono subtle" style={{ paddingLeft: 4 }}>
                        /m/
                      </span>
                    }
                    value={slug}
                    onChange={(e) => setSlug(e.target.value)}
                  />
                </Field>
              </div>
              <Field label="Description" hint="What the map is for; shown in the list of maps.">
                <Textarea
                  rows={3}
                  maxLength={MAP_DESCRIPTION_MAX}
                  value={description}
                  placeholder="Our home chain: C5 with a C2 static, staging in Amarr"
                  onChange={(e) => setDescription(e.target.value)}
                />
              </Field>
            </div>
          </CardBody>
        </form>
      </Card>
      <PluginSlot slot="settingsPage" props={{ mapId: map.id }} />
    </Pane>
  );
}

function DeleteMap({ map }: { map: MapDto }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const remove = useMutation({
    mutationFn: () => api<void>(buildPath(routes.maps.remove.path, { mapId: map.id }), { method: 'DELETE' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['maps'] });
      router.replace('/');
    },
  });
  return (
    <Card className={styles.danger}>
      <CardHeader
        title="Delete this map"
        description="Closes the map for everyone at once. An instance admin can still bring it back, with everything on it, from Admin, Maps."
        actions={
          <Button variant="danger" icon={<Trash2 />} onClick={() => setOpen(true)}>
            Delete map
          </Button>
        }
      />
      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setTyped('');
        }}
      >
        <DialogContent
          title={`Delete ${map.name}?`}
          description="Everyone loses this map at once; an instance admin can restore it. Type its name to confirm."
          width={440}
          footer={
            <>
              <DialogClose asChild>
                <Button variant="ghost">Cancel</Button>
              </DialogClose>
              <Button
                variant="danger"
                loading={remove.isPending}
                disabled={typed !== map.name}
                onClick={() => remove.mutate()}
              >
                Delete map
              </Button>
            </>
          }
        >
          <Field
            label="Map name"
            error={remove.error ? errorText(remove.error, 'Could not delete the map.') : undefined}
          >
            <Input
              autoFocus
              placeholder={map.name}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
            />
          </Field>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

// ---- Labels -----------------------------------------------------------------------------------

/** `crypto.randomUUID` exists only on HTTPS and localhost; an instance on plain HTTP gets random hex. */
const randomId = () =>
  typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');

/** The next free "WH<n>" name: WH4 after WH1 to WH3. */
export function nextSystemLabelName(labels: readonly SystemLabelDto[]): string {
  const taken = new Set(labels.map((l) => l.name.trim().toLowerCase()));
  for (let n = labels.length + 1; ; n++) if (!taken.has(`wh${n}`)) return `WH${n}`;
}

/**
 * The map's Labels (WH1, WH2... as in Wanderer): short text markers anyone who edits the map turns
 * on for a system, plus a custom label of its own. Managers keep the list: names up to 8
 * characters, an optional description of what a name stands for, in the order systems show them.
 */
function SystemLabelSettings({ map }: { map: MapDto }) {
  const formId = useId();
  const queryClient = useQueryClient();
  const toast = useToast();
  const initial = map.systemLabels ?? [];
  const [labels, setLabels] = useState<SystemLabelDto[]>(initial);
  const [saved, setSaved] = useState<SystemLabelDto[]>(initial);
  const dirty = JSON.stringify(labels) !== JSON.stringify(saved);
  const save = useMutation({
    mutationFn: (list: SystemLabelDto[]) =>
      api<SystemLabelDto[]>(buildPath(routes.maps.setSystemLabels.path, { mapId: map.id }), {
        method: 'PUT',
        json: { systemLabels: list },
      }),
    onSuccess: (list) => {
      setLabels(list);
      setSaved(list);
      queryClient.setQueryData(['map', map.slug], { ...map, systemLabels: list });
      toast({ title: 'Labels saved', tone: 'success' });
    },
  });
  const change = (id: string, patch: Partial<SystemLabelDto>) =>
    setLabels((ls) => ls.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  const move = (index: number, by: -1 | 1) =>
    setLabels((ls) => {
      const next = [...ls];
      const [item] = next.splice(index, 1);
      next.splice(index + by, 0, item!);
      return next;
    });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate(
      labels
        .map((l) => ({ ...l, name: l.name.trim(), description: l.description.trim() }))
        .filter((l) => l.name),
    );
  };
  const named = labels.filter((l) => l.name.trim());

  return (
    <Pane
      footer={
        <>
          {named.length > 0 && (
            <span className={`${styles.footerNote} ${dialog.footerNote}`}>
              <span className={styles.preview}>
                {named.map((l) => (
                  <span key={l.id} className={styles.systemLabelPreview}>
                    {l.name}
                  </span>
                ))}
              </span>
            </span>
          )}
          {save.error && <span className="error">{errorText(save.error, 'Could not save the labels.')}</span>}
          {dirty && (
            <Button variant="ghost" onClick={() => setLabels(saved)}>
              Discard
            </Button>
          )}
          <Button type="submit" form={formId} variant="primary" loading={save.isPending} disabled={!dirty}>
            Save labels
          </Button>
        </>
      }
    >
      <Card>
        <form id={formId} onSubmit={submit} aria-label="Labels">
          <CardHeader
            title="Labels"
            description="Short markers like WH1 or A, shown first above a system. Anyone who edits the map turns them on from a system's menu or sidebar, and can give a system a custom label of its own."
            actions={
              <Button
                size="sm"
                icon={<Plus />}
                onClick={() =>
                  setLabels((ls) => [
                    ...ls,
                    { id: randomId(), name: nextSystemLabelName(ls), description: '' },
                  ])
                }
                disabled={labels.length >= 32}
              >
                Add label
              </Button>
            }
          />
          <CardBody flush>
            {labels.length === 0 ? (
              <EmptyState
                compact
                icon={<Type />}
                title="No labels"
                description="Add WH1, WH2 and so on to mark the holes out of a system, or letters for anything else."
              />
            ) : (
              <div>
                {labels.map((l, i) => (
                  <div key={l.id} className={styles.systemLabelRow}>
                    <Input
                      aria-label="Label name"
                      placeholder="Name"
                      maxLength={8}
                      value={l.name}
                      onChange={(e) => change(l.id, { name: e.target.value })}
                    />
                    <Input
                      aria-label={`Description of ${l.name || 'the new label'}`}
                      placeholder="What it stands for"
                      maxLength={120}
                      value={l.description}
                      onChange={(e) => change(l.id, { description: e.target.value })}
                    />
                    <span className={styles.rowButtons}>
                      <IconButton
                        size="sm"
                        label={`Move ${l.name || 'the new label'} up`}
                        icon={<ArrowUp />}
                        disabled={i === 0}
                        onClick={() => move(i, -1)}
                      />
                      <IconButton
                        size="sm"
                        label={`Move ${l.name || 'the new label'} down`}
                        icon={<ArrowDown />}
                        disabled={i === labels.length - 1}
                        onClick={() => move(i, 1)}
                      />
                      <IconButton
                        size="sm"
                        label={`Remove label ${l.name || 'new label'}`}
                        icon={<X />}
                        onClick={() => setLabels((ls) => ls.filter((x) => x.id !== l.id))}
                      />
                    </span>
                  </div>
                ))}
              </div>
            )}
          </CardBody>
        </form>
      </Card>
    </Pane>
  );
}

// ---- Tags -------------------------------------------------------------------------------------

const PALETTE = ['#38c6d6', '#3fbf7f', '#eba23b', '#f05252', '#7b93ff', '#b98cf5', '#f472b6', '#94a3b8'];
const newTag = (n: number): LabelDto => ({
  id: randomId(),
  name: '',
  color: PALETTE[n % PALETTE.length]!,
  description: '',
});

/** The map's Tags (`labels` in the data): coloured markers like Staging or Sites. */
function TagSettings({ map }: { map: MapDto }) {
  const formId = useId();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [labels, setLabels] = useState<LabelDto[]>(map.labels);
  const [saved, setSaved] = useState<LabelDto[]>(map.labels);
  const dirty = JSON.stringify(labels) !== JSON.stringify(saved);
  const save = useMutation({
    mutationFn: (list: LabelDto[]) =>
      api<LabelDto[]>(buildPath(routes.maps.setLabels.path, { mapId: map.id }), {
        method: 'PUT',
        json: { labels: list },
      }),
    onSuccess: (list) => {
      setLabels(list);
      setSaved(list);
      queryClient.setQueryData(['map', map.slug], { ...map, labels: list });
      toast({ title: 'Tags saved', tone: 'success' });
    },
  });
  const change = (id: string, patch: Partial<LabelDto>) =>
    setLabels((ls) => ls.map((l) => (l.id === id ? { ...l, ...patch } : l)));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate(labels.map((l) => ({ ...l, name: l.name.trim() })).filter((l) => l.name));
  };

  return (
    <Pane
      footer={
        <>
          {labels.some((l) => l.name.trim()) && (
            <span className={`${styles.footerNote} ${dialog.footerNote}`}>
              <span className={styles.preview}>
                {labels
                  .filter((l) => l.name.trim())
                  .map((l) => (
                    <span
                      key={l.id}
                      className={styles.labelPreview}
                      style={{ '--label-color': l.color } as CSSProperties}
                    >
                      {l.name}
                    </span>
                  ))}
              </span>
            </span>
          )}
          {save.error && <span className="error">{errorText(save.error, 'Could not save the tags.')}</span>}
          {dirty && (
            <Button variant="ghost" onClick={() => setLabels(saved)}>
              Discard
            </Button>
          )}
          <Button type="submit" form={formId} variant="primary" loading={save.isPending} disabled={!dirty}>
            Save tags
          </Button>
        </>
      }
    >
      <Card>
        <form id={formId} onSubmit={submit} aria-label="Tags">
          <CardHeader
            title="Tags"
            description="Coloured markers for systems, like Staging or Sites, shown last above a system. The description shows when someone hovers the tag."
            actions={
              <Button
                size="sm"
                icon={<Plus />}
                onClick={() => setLabels((ls) => [...ls, newTag(ls.length)])}
                disabled={labels.length >= 64}
              >
                Add tag
              </Button>
            }
          />
          <CardBody flush>
            {labels.length === 0 ? (
              <EmptyState
                compact
                icon={<Tags />}
                title="No tags yet"
                description="Add a few to mark staging systems, sites or exits on the map."
              />
            ) : (
              <div>
                {labels.map((l) => (
                  <div key={l.id} className={styles.labelRow}>
                    <Tooltip content="Colour">
                      <label className={styles.swatch} style={{ background: l.color }}>
                        <input
                          type="color"
                          aria-label={`Colour of ${l.name || 'new tag'}`}
                          value={l.color}
                          onChange={(e) => change(l.id, { color: e.target.value })}
                          style={{ opacity: 0 }}
                        />
                      </label>
                    </Tooltip>
                    <Input
                      aria-label="Tag name"
                      placeholder="Name"
                      maxLength={32}
                      value={l.name}
                      onChange={(e) => change(l.id, { name: e.target.value })}
                    />
                    <Input
                      aria-label="Description"
                      placeholder="Description"
                      maxLength={500}
                      value={l.description}
                      onChange={(e) => change(l.id, { description: e.target.value })}
                    />
                    <IconButton
                      size="sm"
                      label={`Remove tag ${l.name || 'new tag'}`}
                      icon={<X />}
                      onClick={() => setLabels((ls) => ls.filter((x) => x.id !== l.id))}
                    />
                  </div>
                ))}
              </div>
            )}
          </CardBody>
        </form>
      </Card>
    </Pane>
  );
}

// ---- Webhooks ---------------------------------------------------------------------------------

const EVENT_GROUPS = [
  { value: 'system.*', label: 'Systems', hint: 'Added, changed, removed' },
  { value: 'connection.*', label: 'Connections', hint: 'Added, changed, removed, passages' },
  { value: 'signature.*', label: 'Signatures', hint: 'Added, changed, removed' },
  { value: 'character.*', label: 'Characters', hint: 'Jumps, ships, online' },
  { value: 'system_labels.changed', label: 'Labels', hint: 'The list of labels changed' },
  { value: 'labels.changed', label: 'Tags', hint: 'The list of tags changed' },
  { value: 'map.*', label: 'Map', hint: 'Settings changed' },
  { value: 'access.*', label: 'Access', hint: 'Rules and roles' },
  { value: 'ping.*', label: 'Pings', hint: 'Created and removed' },
  { value: 'kill.*', label: 'Kills', hint: 'Ships and pods destroyed in the chain' },
] as const;

function eventsLabel(events: readonly string[]): string[] {
  if (events.includes('*')) return ['All events'];
  return events.map((e) => EVENT_GROUPS.find((g) => g.value === e)?.label ?? e);
}

function Webhooks({ map }: { map: MapDto }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const key = ['webhooks', map.id];
  const hooks = useQuery({
    queryKey: key,
    queryFn: () => api<WebhookDto[]>(buildPath(routes.webhooks.list.path, { mapId: map.id })),
  });
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<(CreatedWebhookDto & { rotated?: boolean }) | null>(null);
  const [removing, setRemoving] = useState<WebhookDto | null>(null);
  const failed = (title: string) => (error: unknown) =>
    toast({ title, description: errorText(error, 'Try again.'), tone: 'danger' });
  const toggle = useMutation({
    mutationFn: (w: WebhookDto) =>
      api<WebhookDto>(buildPath(routes.webhooks.update.path, { mapId: map.id, webhookId: w.id }), {
        method: 'PATCH',
        json: { enabled: !w.enabled },
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key }),
    onError: failed('Could not switch the webhook'),
  });
  const remove = useMutation({
    mutationFn: (w: WebhookDto) =>
      api<void>(buildPath(routes.webhooks.remove.path, { mapId: map.id, webhookId: w.id }), {
        method: 'DELETE',
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key }),
    onError: failed('Could not delete the webhook'),
  });
  const rotate = useMutation({
    mutationFn: (w: WebhookDto) =>
      api<CreatedWebhookDto>(
        buildPath(routes.webhooks.rotateSecret.path, { mapId: map.id, webhookId: w.id }),
        { method: 'POST' },
      ),
    onSuccess: (hook) => setCreated({ ...hook, rotated: true }),
    onError: failed('Could not make a new secret'),
  });

  return (
    <Stack>
      {created && (
        <Callout
          tone="success"
          title={
            created.rotated
              ? 'New signing secret. Copy it now'
              : 'Webhook created. Copy its signing secret now'
          }
        >
          <div style={{ display: 'grid', gap: 'var(--dbk-space-2)', marginTop: 'var(--dbk-space-1)' }}>
            It is shown only once. Use it to check the <code>x-darkbeacon-signature</code> header.
            <SecretValue value={created.secret} />
            <div>
              <Button size="sm" onClick={() => setCreated(null)}>
                I saved it
              </Button>
            </div>
          </div>
        </Callout>
      )}
      <Card>
        <CardHeader
          title="Webhooks"
          description="Send chosen map events to another service as signed JSON, with retries."
          actions={
            hooks.data &&
            hooks.data.length > 0 && (
              <Button size="sm" icon={<Plus />} onClick={() => setCreating(true)}>
                Add webhook
              </Button>
            )
          }
        />
        <CardBody flush>
          {hooks.isPending ? (
            <SkeletonRows count={2} avatar={false} />
          ) : hooks.isError ? (
            <ErrorState compact error={hooks.error} onRetry={() => void hooks.refetch()} />
          ) : hooks.data.length === 0 ? (
            <EmptyState
              compact
              icon={<Webhook />}
              title="No webhooks"
              description="Post map events to your own service: a bot, an alert pipeline, a spreadsheet."
              actions={
                <Button icon={<Plus />} onClick={() => setCreating(true)}>
                  Add webhook
                </Button>
              }
            />
          ) : (
            <ul className={styles.list}>
              {hooks.data.map((w) => (
                <WebhookRow
                  key={w.id}
                  map={map}
                  hook={w}
                  onToggle={() => toggle.mutate(w)}
                  onRotate={() => rotate.mutate(w)}
                  onRemove={() => setRemoving(w)}
                />
              ))}
            </ul>
          )}
        </CardBody>
      </Card>
      <CreateWebhookDialog
        map={map}
        open={creating}
        onOpenChange={setCreating}
        onCreated={(hook) => {
          setCreated(hook);
          void queryClient.invalidateQueries({ queryKey: key });
        }}
      />
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title="Delete this webhook?"
        description="Deliveries stop at once and its delivery log is removed."
        confirmLabel="Delete webhook"
        tone="danger"
        onConfirm={() => removing && remove.mutateAsync(removing)}
      />
    </Stack>
  );
}

function SecretValue({ value }: { value: string }) {
  const toast = useToast();
  return (
    <div className={styles.secret}>
      <code className="mono">{value}</code>
      <IconButton
        size="sm"
        label="Copy secret"
        icon={<Copy />}
        onClick={() =>
          void navigator.clipboard
            ?.writeText(value)
            .then(() => toast({ title: 'Secret copied', tone: 'success' }))
            .catch(() => {})
        }
      />
    </div>
  );
}

const DELIVERY_TONE = { delivered: 'success', failed: 'danger', pending: 'warning' } as const;

function WebhookRow({
  map,
  hook,
  onToggle,
  onRotate,
  onRemove,
}: {
  map: MapDto;
  hook: WebhookDto;
  onToggle(): void;
  onRotate(): void;
  onRemove(): void;
}) {
  const toast = useToast();
  const [showLog, setShowLog] = useState(false);
  const deliveries = useQuery({
    queryKey: ['webhook-deliveries', hook.id],
    queryFn: () =>
      api<WebhookDeliveryDto[]>(
        buildPath(routes.webhooks.deliveries.path, { mapId: map.id, webhookId: hook.id }),
      ),
    enabled: showLog,
  });
  const test = useMutation({
    mutationFn: () =>
      api<WebhookDeliveryDto>(buildPath(routes.webhooks.test.path, { mapId: map.id, webhookId: hook.id }), {
        method: 'POST',
      }),
    onSuccess: (d) => {
      toast(
        d.status === 'delivered'
          ? {
              title: 'Test delivered',
              description: `The endpoint answered ${d.responseCode}.`,
              tone: 'success',
            }
          : {
              title: 'Test failed',
              description: d.error ?? `The endpoint answered ${d.responseCode}.`,
              tone: 'danger',
            },
      );
      if (showLog) void deliveries.refetch();
    },
    onError: (error) =>
      toast({ title: 'Test failed', description: errorText(error, 'Try again.'), tone: 'danger' }),
  });
  return (
    <li className={styles.item}>
      <span className={styles.subjectIcon} aria-hidden>
        <Webhook />
      </span>
      <div className={styles.rowBody}>
        <div className={styles.url} title={hook.url}>
          {hook.url}
        </div>
        {hook.disabledReason && !hook.enabled && (
          <Callout tone="warning" title="Turned off by the server">
            {hook.disabledReason}. Check the endpoint, then switch it on again.
          </Callout>
        )}
        <div className={styles.chips}>
          {eventsLabel(hook.events).map((e) => (
            <Badge key={e} variant="outline">
              {e}
            </Badge>
          ))}
        </div>
        <div>
          <Button size="sm" onClick={() => setShowLog((s) => !s)}>
            {showLog ? 'Hide deliveries' : 'Recent deliveries'}
          </Button>
        </div>
        {showLog &&
          (deliveries.isPending ? (
            <Skeleton width="80%" height={12} />
          ) : deliveries.data && deliveries.data.length > 0 ? (
            <ul className={styles.deliveries}>
              {deliveries.data.slice(0, 10).map((d) => (
                <li key={d.id} className={styles.delivery}>
                  <Badge tone={DELIVERY_TONE[d.status]} dot>
                    {d.status}
                  </Badge>
                  <span className="mono" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {d.eventType}
                  </span>
                  <span className="mono muted">{d.responseCode ?? '—'}</span>
                  <span className="subtle">{relativeTime(d.createdAt)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted" style={{ fontSize: 'var(--dbk-font-size-small)' }}>
              Nothing sent yet.
            </p>
          ))}
      </div>
      <div className={styles.rowActions}>
        <Button size="sm" icon={<Send />} loading={test.isPending} onClick={() => test.mutate()}>
          Test
        </Button>
        <Switch
          checked={hook.enabled}
          onCheckedChange={onToggle}
          label={<span className="sr-only">Deliver to {hook.url}</span>}
        />
        <IconButton size="sm" label="New signing secret" icon={<KeyRound />} onClick={onRotate} />
        <IconButton size="sm" label="Delete webhook" icon={<Trash2 />} onClick={onRemove} />
      </div>
    </li>
  );
}

function CreateWebhookDialog({
  map,
  open,
  onOpenChange,
  onCreated,
}: {
  map: MapDto;
  open: boolean;
  onOpenChange(open: boolean): void;
  onCreated(hook: CreatedWebhookDto): void;
}) {
  const [url, setUrl] = useState('');
  const [events, setEvents] = useState<string[]>(['system.*', 'connection.*']);
  const create = useMutation({
    mutationFn: () =>
      api<CreatedWebhookDto>(buildPath(routes.webhooks.create.path, { mapId: map.id }), {
        method: 'POST',
        json: { url: url.trim(), events },
      }),
    onSuccess: (hook) => {
      onCreated(hook);
      change(false);
    },
  });
  const change = (next: boolean) => {
    if (!next) {
      setUrl('');
      setEvents(['system.*', 'connection.*']);
      create.reset();
    }
    onOpenChange(next);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate();
  };
  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent
        title="Add webhook"
        description="Events are posted as JSON and signed with a secret you get next."
        width={520}
      >
        <form id="new-webhook" onSubmit={submit} className={styles.formStack}>
          <Field
            label="Endpoint URL"
            error={create.error ? errorText(create.error, 'Could not add the webhook.') : undefined}
          >
            <Input
              mono
              required
              type="url"
              autoFocus
              placeholder="https://example.com/hooks/darkbeacon"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
          </Field>
          <fieldset style={{ border: 0, margin: 0, padding: 0 }}>
            <legend
              className="muted"
              style={{
                fontSize: 'var(--dbk-font-size-small)',
                fontWeight: 500,
                marginBottom: 'var(--dbk-space-2)',
              }}
            >
              Events
            </legend>
            <div className={styles.eventPicker}>
              {EVENT_GROUPS.map((g) => (
                <Checkbox
                  key={g.value}
                  checked={events.includes(g.value)}
                  onCheckedChange={(on) =>
                    setEvents((list) => (on ? [...list, g.value] : list.filter((x) => x !== g.value)))
                  }
                  label={g.label}
                  description={g.hint}
                />
              ))}
            </div>
          </fieldset>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 'var(--dbk-space-2)' }}>
            <DialogClose asChild>
              <Button variant="ghost">Cancel</Button>
            </DialogClose>
            <Button
              type="submit"
              variant="primary"
              loading={create.isPending}
              disabled={!url.trim() || events.length === 0}
            >
              Add webhook
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
