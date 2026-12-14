'use client';

import {
  Bubbled,
  ConnectionType,
  CUSTOM_LABEL_MAX,
  GAME_LIFETIME_LABEL,
  GAME_LIFETIME_SHORT,
  GAME_MASS_LABEL,
  GAME_MASS_SHORT,
  GameLifetime,
  gameLifetime,
  gameLifetimePatch,
  MassStatus,
  type ShipSize,
  SystemStatus,
  type CharacterDto,
  type ConnectionDto,
  type LabelDto,
  type MapSystemDto,
  type LinkedMapDto,
  type SystemLabelDto,
  type UniverseSystemDto,
} from '@darkbeacon/shared';
import { cssVar } from '@darkbeacon/theme-sdk';
import {
  Bell,
  CircleDashed,
  CircleDot,
  ClipboardPaste,
  Copy,
  EyeOff,
  Hourglass,
  LayoutGrid,
  LocateFixed,
  Lock,
  LockOpen,
  Maximize,
  Pencil,
  PencilLine,
  PiggyBank,
  Plus,
  Puzzle,
  RefreshCw,
  Route,
  ScanSearch,
  Ship,
  Sparkles,
  Tags,
  Trash2,
  TriangleAlert,
  Type,
  Undo2,
  Weight,
} from 'lucide-react';
import type { MenuItem } from '../components/ContextMenu';
import { copyText } from '../lib/clipboard';
import { atLeast, type MapPermissions } from '../lib/roles';
import { lockView, mapNames } from './sharing/chain';
import { SlotItem } from '../plugins/PluginSlot';
import type { SlotEntry } from '../plugins/registry';
import type { ToastInput } from '../ui';
import { SHIP_SIZE_LABEL } from './ConnectionEdge';
import { hubMenu, waypointMenu, type HubMenuContext } from './menus/routes';
import { passageMenuItems } from './menus/passages';
import { STATUS_LABEL } from './nodeFacts';
import type { MapStore } from './useMapStore';
import { lowerFirst } from './undo/undoStack';
import { connectionSignatureItems, paneSignatureItems } from './menus/signatures';
import { signaturePrefs } from './signatures/prefs';
import { holderStandingMenu, type HolderStanding } from './menus/intel';
import { linksMenu } from './menus/links';
import { linkedMapItems } from './menus/linked';
import { pingMenuItems, type PingMenuContext } from './menus/pings';
import type { DotlanTarget } from './canvas/prefs';
import { isWormholeSpace } from './widgets/SystemDetails';

/*
 * The map's context menus. Short top levels with the details in submenus; only what the user
 * may do is shown (the server checks again). Notes, signatures and intel live in the dock, not
 * here. Plugin items go into one "More" submenu at the bottom.
 */

export const statusOptions = SystemStatus.options.map((s) => ({
  value: s,
  label: STATUS_LABEL[s],
  color: s === 'unknown' ? undefined : cssVar(`status-${s}`),
}));

type Commands = Pick<MapStore, 'updateSystem' | 'removeSystem' | 'updateConnection' | 'removeConnection'>;
type Notify = (toast: ToastInput) => void;

const sep: MenuItem = { kind: 'separator' };

/** Joins groups of items with separators, leaving out the empty ones. */
export function groups(...parts: MenuItem[][]): MenuItem[] {
  return parts.filter((p) => p.length > 0).flatMap((p, i) => (i === 0 ? p : [sep, ...p]));
}

export function radios<T extends string>(
  values: readonly T[],
  current: T,
  row: (v: T) => Omit<Extract<MenuItem, { kind: 'radio' }>, 'kind' | 'checked' | 'onSelect'>,
  onSelect: (v: T) => void,
): MenuItem[] {
  return values.map((v) => ({
    kind: 'radio',
    checked: v === current,
    onSelect: () => onSelect(v),
    ...row(v),
  }));
}

export interface SystemMenuContext {
  mapId: string;
  system: MapSystemDto;
  name: string;
  /** The map's Tags (`labels` in the data). */
  labels: LabelDto[];
  /** The map's Labels (WH1...); none means the map has no list, a custom label still works. */
  systemLabels?: readonly SystemLabelDto[];
  can: MapPermissions;
  store: Commands;
  plugins: readonly SlotEntry<'systemContextMenu'>[];
  /** The user's own characters; those whose EVE grant allows it can set the in-game route. */
  characters?: readonly CharacterDto[];
  /** Which of them are in game now; route items offer only those (all while unknown). */
  onlineCharacterIds?: ReadonlySet<number>;
  notify?: Notify;
  /** Opens the map's Labels settings (managers). */
  onManageLabels?(): void;
  /** The map's and the viewer's hubs, for the hub toggles. */
  routes?: HubMenuContext;
  /** Opens the map's Tags settings (managers). */
  onManageTags?(): void;
  /** The alliance holding the system and the viewer's standing towards it (system intel). */
  holder?: HolderStanding;
  /** The system in the universe data: links, and whether EVE can route there. */
  info?: UniverseSystemDto;
  /** Where the Dotlan link goes (the viewer's setting). */
  dotlan?: DotlanTarget;
  /** Opens Edit system: everything about the system set by hand, in one dialog. */
  onEdit?(): void;
  /** Pinging about the system (and cancelling a rally kept on it from before). */
  ping?: Omit<PingMenuContext, 'solarSystemId' | 'canEdit' | 'canPing'> & {
    /** False when the map's admins keep pings for a higher role than the viewer's. */
    canPing?: boolean;
  };
  /** Other maps the system is on, each opened read only. */
  linked?: { maps: readonly LinkedMapDto[] | undefined; open(map: LinkedMapDto): void };
  /** On a merged map: whether the viewer manages the map behind a source (lifts its locks). */
  managesSource?(sourceId: string): boolean;
}

/**
 * Lock and Unlock of a system or connection: this map's lock for its managers; a lock a merged
 * map holds is lifted there by its managers, and otherwise shown, not offered.
 */
export function lockItems(
  object: Parameters<typeof lockView>[0],
  can: MapPermissions,
  managesSource: ((sourceId: string) => boolean) | undefined,
  setLocked: (locked: boolean) => void,
  what: 'system' | 'connection',
): MenuItem[] {
  const lock = lockView(object, can.manage, managesSource);
  if (!lock.locked || lock.here)
    return can.manage
      ? [
          {
            kind: 'action',
            label: lock.locked ? 'Unlock' : 'Lock',
            icon: lock.locked ? <LockOpen /> : <Lock />,
            onSelect: () => setLocked(!lock.locked),
          },
        ]
      : [];
  if (!atLeast(can.role, 'member')) return [];
  const names = mapNames(lock.on);
  return [
    lock.canUnlock
      ? {
          kind: 'action',
          label: 'Unlock',
          icon: <LockOpen />,
          hint: names,
          title: `Unlocks the ${what} on ${names}`,
          onSelect: () => setLocked(false),
        }
      : {
          kind: 'action',
          label: `Locked on ${names}`,
          icon: <Lock />,
          disabled: true,
          title: `Only a manager of ${names} can unlock it`,
          onSelect: () => {},
        },
  ];
}

/** "WH1" or "WH1 — Static to high-sec": the name alone is often a letter or two. */
export function systemLabelText(label: Pick<SystemLabelDto, 'name' | 'description'>): string {
  return label.description ? `${label.name} — ${label.description}` : label.name;
}

/**
 * Labels ▸: the custom label, then the map's Labels to toggle, Clear and (managers) Manage. The
 * hint names what is on: "WH1 bait".
 */
function labelsMenu(
  ctx: SystemMenuContext,
  update: (patch: Parameters<Commands['updateSystem']>[1]) => void,
) {
  const { system, can } = ctx;
  const list = ctx.systemLabels ?? [];
  const onIds = system.systemLabelIds.filter((id) => list.some((l) => l.id === id));
  const shown = [
    ...list.filter((l) => onIds.includes(l.id)).map((l) => l.name),
    ...(system.customLabel ? [system.customLabel] : []),
  ];
  const manage = can.manage && ctx.onManageLabels;
  const item: MenuItem = {
    kind: 'submenu',
    label: 'Labels',
    icon: <Type />,
    hint: shown.length > 0 ? shown.join(' ') : undefined,
    items: groups(
      [
        {
          kind: 'input',
          label: 'Custom label',
          value: system.customLabel ?? '',
          hint: system.customLabel ?? undefined,
          placeholder: 'e.g. bait',
          maxLength: CUSTOM_LABEL_MAX,
          onSubmit: (customLabel) => update({ customLabel: customLabel || null }),
        },
        ...(system.customLabel
          ? [
              {
                kind: 'action',
                label: 'Remove custom label',
                onSelect: () => update({ customLabel: null }),
              } satisfies MenuItem,
            ]
          : []),
      ],
      list.map((l) => ({
        kind: 'check',
        label: systemLabelText(l),
        checked: onIds.includes(l.id),
        onSelect: () =>
          update({
            systemLabelIds: onIds.includes(l.id) ? onIds.filter((x) => x !== l.id) : [...onIds, l.id],
          }),
      })),
      [
        ...(onIds.length > 0
          ? [
              {
                kind: 'action',
                label: 'Clear',
                onSelect: () => update({ systemLabelIds: [] }),
              } satisfies MenuItem,
            ]
          : []),
        ...(manage
          ? [{ kind: 'action', label: 'Manage labels', onSelect: ctx.onManageLabels! } satisfies MenuItem]
          : []),
      ],
    ),
  };
  return item;
}

export function systemMenu(ctx: SystemMenuContext): MenuItem[] {
  const { system, can, store } = ctx;
  const id = system.solarSystemId;
  const update = (patch: Parameters<Commands['updateSystem']>[1]) => void store.updateSystem(id, patch);

  const edit: MenuItem[] = [];
  if (can.edit && ctx.onEdit)
    edit.push({
      kind: 'action',
      label: 'Edit',
      icon: <Pencil />,
      shortcut: 'Double-click',
      onSelect: ctx.onEdit,
    });
  if (can.edit) {
    const status = statusOptions.find((o) => o.value === system.status);
    edit.push({
      kind: 'submenu',
      label: 'Status',
      icon: <CircleDot />,
      hint: status?.label,
      hintSwatch: { color: status?.color },
      items: statusOptions.map((o) => ({
        kind: 'radio',
        label: o.label,
        checked: o.value === system.status,
        swatch: { color: o.color },
        onSelect: () => update({ status: o.value }),
      })),
    });
    edit.push(labelsMenu(ctx, update));
    const manageTags = can.manage && ctx.onManageTags;
    if (ctx.labels.length > 0 || manageTags) {
      const on = system.labelIds.filter((l) => ctx.labels.some((tag) => tag.id === l)).length;
      edit.push({
        kind: 'submenu',
        label: 'Tags',
        icon: <Tags />,
        hint: on > 0 ? String(on) : undefined,
        items: groups(
          ctx.labels.map((t) => ({
            kind: 'check',
            label: t.name,
            title: t.description || undefined,
            checked: system.labelIds.includes(t.id),
            swatch: { color: t.color, shape: 'square' },
            onSelect: () =>
              update({
                labelIds: system.labelIds.includes(t.id)
                  ? system.labelIds.filter((x) => x !== t.id)
                  : [...system.labelIds, t.id],
              }),
          })),
          manageTags ? [{ kind: 'action', label: 'Manage tags', onSelect: ctx.onManageTags! }] : [],
        ),
      });
    }
    edit.push({
      kind: 'input',
      label: 'Rename',
      icon: <PencilLine />,
      value: system.customName ?? '',
      placeholder: ctx.name,
      maxLength: 64,
      onSubmit: (customName) => update({ customName: customName || null }),
    });
  }
  edit.push(...lockItems(system, can, ctx.managesSource, (locked) => update({ locked }), 'system'));
  // A locked system cannot be hidden (the server refuses), so the toggle goes with the lock.
  const hide: MenuItem[] =
    can.edit && !system.locked
      ? [
          {
            kind: 'check',
            label: 'Hide from routes',
            icon: <EyeOff />,
            checked: !system.visible,
            onSelect: () => update({ visible: !system.visible }),
          },
        ]
      : [];

  const ping = ctx.ping
    ? pingMenuItems({
        ...ctx.ping,
        solarSystemId: id,
        canEdit: can.edit,
        canPing: ctx.ping.canPing ?? can.edit,
      })
    : [];
  // Everything about getting there, in one submenu: waypoints, hubs and whether routes use it.
  const routeItems: MenuItem[] = [
    ...waypointMenu(
      ctx.characters,
      { solarSystemId: id, name: ctx.name, wormhole: isWormholeSpace(ctx.info) },
      ctx.notify,
      ctx.onlineCharacterIds,
    ),
    ...hubMenu(ctx.routes, { solarSystemId: id, name: ctx.name }),
    ...hide,
  ];
  // The name for the game (search, chat, bookmarks): the real one, whatever the map calls it.
  const copy = (text: string) => () =>
    void copyText(text).then((ok) =>
      ctx.notify?.(
        ok
          ? { title: `Copied ${text}`, tone: 'success', duration: 2000 }
          : { title: 'Could not copy to the clipboard', tone: 'warning' },
      ),
    );
  const copyName: MenuItem[] = ctx.info
    ? [{ kind: 'action', label: 'Copy system name', icon: <Copy />, onSelect: copy(ctx.info.name) }]
    : [];
  const links = linksMenu({
    info: ctx.info,
    name: ctx.name,
    dotlan: ctx.dotlan ?? 'system',
    onCopyName: copy(ctx.name),
  });
  // Other maps this system is on belong with the links out.
  const linked = ctx.linked ? linkedMapItems(ctx.linked.maps, ctx.linked.open) : [];
  const linkMenu = links.map((item) =>
    item.kind === 'submenu' ? { ...item, items: groups(item.items, linked) } : item,
  );
  // Ping first, right under the system's name: the menu's primary action.
  const primary = ping.filter((item) => item.kind === 'action' && item.primary);
  const go: MenuItem[] = [
    ...ping.filter((item) => !primary.includes(item)),
    ...(routeItems.length > 0
      ? [{ kind: 'submenu' as const, label: 'Route', icon: <Route />, items: routeItems }]
      : []),
    ...(ctx.holder ? [holderStandingMenu(ctx.holder)] : []),
    ...copyName,
    ...(links.length > 0 ? linkMenu : linked),
  ];
  go.push(...more(ctx.plugins, (close) => ({ mapId: ctx.mapId, solarSystemId: id, close })));

  // A rally kept from before keeps its system on the map (the server refuses too).
  const pinged = ctx.ping?.rally?.solarSystemId === id;
  const remove: MenuItem[] =
    can.edit && !system.locked && !pinged
      ? [
          {
            kind: 'action',
            label: 'Remove from map',
            icon: <Trash2 />,
            danger: true,
            onSelect: () => void store.removeSystem(id),
          },
        ]
      : [];
  return groups(primary, edit, go, remove);
}

export interface ConnectionMenuContext {
  mapId: string;
  connection: ConnectionDto;
  /** Display names of the two ends, for the bubble options. */
  names?: { source: string; target: string };
  can: MapPermissions;
  store: Commands;
  plugins: readonly SlotEntry<'connectionContextMenu'>[];
  onLogJump?(): void;
  onPlanRoll?(): void;
  /** On a merged map: whether the viewer manages the map behind a source (changes what it locks). */
  managesSource?(sourceId: string): boolean;
  /** The viewer's account: Notify when EOL is theirs alone (absent: not offered). */
  accountId?: string | null;
}

/** The same colours as the line on the map (edgeStyle). */
export const MASS_COLOR: Record<MassStatus, string> = {
  fresh: cssVar('edge-color'),
  reduced: cssVar('edge-mass-reduced'),
  critical: cssVar('edge-mass-critical'),
};
/** The same colours and dashes as the line's outside on the map (edgeStyle). */
const LIFETIME_SWATCH: Record<GameLifetime, { color: string; shape: 'line'; dashed?: boolean }> = {
  day: { color: cssVar('edge-color'), shape: 'line' },
  '4h': { color: cssVar('edge-time-eol'), shape: 'line', dashed: true },
  '1h': { color: cssVar('edge-time-critical'), shape: 'line', dashed: true },
  expired: { color: cssVar('edge-time-critical'), shape: 'line', dashed: true },
};
/** The game's four sizes; XL stands for both the freighter and the capital holes. */
const SIZE_CHOICES = ['small', 'medium', 'large', 'capital'] as const satisfies readonly ShipSize[];
const SIZE_NAME: Record<(typeof SIZE_CHOICES)[number], string> = {
  small: 'Small',
  medium: 'Medium',
  large: 'Large',
  capital: 'Extra large',
};
const TYPE_LABEL: Record<ConnectionType, string> = {
  wormhole: 'Wormhole',
  gate: 'Gate',
  bridge: 'Jump bridge',
};

export function connectionMenu(ctx: ConnectionMenuContext): MenuItem[] {
  const { connection: c, can, store } = ctx;
  const update = store.updateConnection.bind(null, c.id);
  const wormhole = c.type === 'wormhole';
  // As the game's Show Info says it now.
  const life = gameLifetime(c, Date.now());
  const names = ctx.names ?? { source: 'source', target: 'target' };
  const BUBBLED_LABEL: Record<Bubbled, string> = {
    none: 'None',
    source: `Near ${names.source}`,
    target: `Near ${names.target}`,
    both: 'Both ends',
  };

  const state: MenuItem[] = [];
  const flags: MenuItem[] = [];
  // A locked connection is changed by managers only (of the map holding the lock); others see it as it is.
  const lock = lockView(c, can.manage, ctx.managesSource);
  const changeable = can.edit && lock.canOverride;
  if (changeable) {
    if (wormhole) {
      state.push(
        {
          kind: 'submenu',
          label: 'Mass stability',
          icon: <Weight />,
          hint: GAME_MASS_SHORT[c.massStatus],
          hintSwatch: { color: MASS_COLOR[c.massStatus], shape: 'line' },
          items: radios(
            MassStatus.options,
            c.massStatus,
            (v) => ({ label: GAME_MASS_LABEL[v], swatch: { color: MASS_COLOR[v], shape: 'line' } }),
            (massStatus) => update({ massStatus }),
          ),
        },
        {
          kind: 'submenu',
          label: 'Reliable lifetime',
          icon: <Hourglass />,
          hint: GAME_LIFETIME_SHORT[life],
          hintSwatch: LIFETIME_SWATCH[life],
          items: radios(
            GameLifetime.options,
            life,
            (v) => ({ label: GAME_LIFETIME_LABEL[v], swatch: LIFETIME_SWATCH[v] }),
            (v) => update(gameLifetimePatch(v)),
          ),
        },
        {
          kind: 'submenu',
          label: 'Size',
          icon: <Ship />,
          hint: SHIP_SIZE_LABEL[c.shipSize],
          items: radios(
            SIZE_CHOICES,
            c.shipSize === 'xlarge' ? 'capital' : c.shipSize,
            (v) => ({ label: SIZE_NAME[v], hint: SHIP_SIZE_LABEL[v] }),
            (shipSize) => update({ shipSize }),
          ),
        },
      );
    }
    state.push(
      {
        kind: 'submenu',
        label: 'Bubbled',
        icon: <CircleDashed />,
        hint: c.bubbled === 'none' ? undefined : c.bubbled === 'both' ? 'Both' : BUBBLED_LABEL[c.bubbled],
        items: radios(
          Bubbled.options,
          c.bubbled,
          (v) => ({ label: BUBBLED_LABEL[v] }),
          (bubbled) => update({ bubbled }),
        ),
      },
      {
        kind: 'submenu',
        label: 'Type',
        icon: <Route />,
        hint: TYPE_LABEL[c.type],
        items: radios(
          ConnectionType.options,
          c.type,
          (v) => ({ label: TYPE_LABEL[v] }),
          (type) => update({ type }),
        ),
      },
    );
    flags.push({
      kind: 'check',
      label: 'Dangerous',
      icon: <TriangleAlert />,
      checked: c.dangerous,
      onSelect: () => update({ dangerous: !c.dangerous }),
    });
    if (wormhole)
      flags.push({
        kind: 'check',
        label: 'Mass saved',
        icon: <PiggyBank />,
        checked: c.massSaved,
        onSelect: () => update({ massSaved: !c.massSaved }),
      });
    if (wormhole)
      flags.push({
        kind: 'check',
        label: 'Rolling',
        icon: <RefreshCw />,
        checked: c.rolling === true,
        onSelect: () => update({ rolling: !c.rolling }),
      });
    // The viewer's own (bell, Discord direct message), on the map's own connections; a merged
    // map's connections belong to their sources.
    const me = ctx.accountId;
    if (wormhole && !c.provenance && me) {
      const notified = c.notifyEolBy?.includes(me) ?? false;
      flags.push({
        kind: 'check',
        label: 'Notify when EOL',
        icon: <Bell />,
        checked: notified,
        onSelect: () => update({ notifyEol: !notified }),
      });
    }
  }
  flags.push(...lockItems(c, can, ctx.managesSource, (locked) => update({ locked }), 'connection'));
  flags.push(...connectionSignatureItems(c, can));
  flags.push(...more(ctx.plugins, (close) => ({ mapId: ctx.mapId, connectionId: c.id, close })));
  const remove: MenuItem[] = changeable
    ? [
        {
          kind: 'action',
          label: 'Remove connection',
          icon: <Trash2 />,
          danger: true,
          onSelect: () =>
            void store.removeConnection(c.id, {
              withSignatures: signaturePrefs().deleteConnectionWithSigs,
            }),
        },
      ]
    : [];
  return groups(state, passageMenuItems(ctx), flags, remove);
}

export interface PaneMenuContext {
  can: MapPermissions;
  /** Starts adding a system at the pointer. */
  onAddSystem(): void;
  onFitChain(): void;
  onCenterOnMe(): void;
  /** What Ctrl+Z would undo now; null or absent when nothing. */
  undoLabel?: string | null;
  onUndo?(): void;
  /** Pastes copied systems at the pointer; absent when the viewer may not paste here. */
  onPaste?(): void;
  /** Opens "Tidy the chain"; absent when the viewer may not (map managers, own maps). */
  onTidy?(): void;
  /** The widgets' switches, as the top bar's layout menu has them (`widgetMenuItems`). */
  widgets?: MenuItem[];
  /** Opens the viewer's site checks. */
  onSiteChecks?(): void;
}

export function paneMenu(ctx: PaneMenuContext): MenuItem[] {
  const undo: MenuItem[] =
    ctx.undoLabel && ctx.onUndo
      ? [
          {
            kind: 'action',
            label: `Undo ${lowerFirst(ctx.undoLabel)}`,
            icon: <Undo2 />,
            shortcut: 'Ctrl+Z',
            onSelect: ctx.onUndo,
          },
        ]
      : [];
  return groups(
    undo,
    [
      ...(ctx.can.edit
        ? [{ kind: 'action', label: 'Add system here', icon: <Plus />, onSelect: ctx.onAddSystem } as const]
        : []),
      ...(ctx.onPaste
        ? [
            {
              kind: 'action',
              label: 'Paste systems here',
              icon: <ClipboardPaste />,
              shortcut: 'Ctrl+V',
              onSelect: ctx.onPaste,
            } as const,
          ]
        : []),
    ],
    [
      { kind: 'action', label: 'Fit chain', icon: <Maximize />, shortcut: 'F', onSelect: ctx.onFitChain },
      ...(ctx.onTidy
        ? [{ kind: 'action', label: 'Tidy the chain', icon: <Sparkles />, onSelect: ctx.onTidy } as const]
        : []),
      {
        kind: 'action',
        label: 'Center on me',
        icon: <LocateFixed />,
        shortcut: 'C',
        onSelect: ctx.onCenterOnMe,
      },
    ],
    [
      ...(ctx.widgets
        ? [{ kind: 'submenu', label: 'Widgets', icon: <LayoutGrid />, items: ctx.widgets } as const]
        : []),
      ...(ctx.onSiteChecks
        ? [
            {
              kind: 'action',
              label: 'Site checks',
              icon: <ScanSearch />,
              onSelect: ctx.onSiteChecks,
            } as const,
          ]
        : []),
    ],
    paneSignatureItems(),
  );
}

/** Plugin items, all in one "More" submenu at the bottom. */
function more<S extends 'systemContextMenu' | 'connectionContextMenu'>(
  entries: readonly SlotEntry<S>[],
  props: (close: () => void) => Parameters<SlotEntry<S>['component']>[0],
): MenuItem[] {
  if (entries.length === 0) return [];
  return [
    {
      kind: 'submenu',
      label: 'More',
      icon: <Puzzle />,
      items: entries.map((entry) => ({
        kind: 'custom',
        key: entry.key,
        render: (close) => <SlotItem entry={entry} props={props(close)} />,
      })),
    },
  ];
}
