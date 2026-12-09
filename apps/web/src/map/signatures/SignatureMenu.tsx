'use client';

import {
  Copy,
  Hourglass,
  Link2,
  Megaphone,
  Pencil,
  PencilLine,
  ScanSearch,
  Shapes,
  Trash2,
  Type,
  Unlink,
  Weight,
} from 'lucide-react';
import {
  GAME_MASS_LABEL,
  GAME_MASS_SHORT,
  MassStatus,
  SITE_CHECK_GROUP_LABEL,
  SiteCheckGroup,
  normalizeSiteCheck,
  type ConnectionDto,
  type SignatureDto,
  type SignatureGroup,
  type SiteCheckDto,
  type UniverseSystemDto,
  type UpdateSignatureRequest,
} from '@darkbeacon/shared';
import { cssVar } from '@darkbeacon/theme-sdk';
import type { MenuItem } from '../../components/ContextMenu';
import { systemClass } from '../../lib/universe';
import { groups, MASS_COLOR, radios } from '../menus';
import { GROUP_LABEL, leadsToChoices, typeChoices } from './facts';
import { GroupIcon } from './GroupIcon';
import { jumpsText } from '../checks/compute';

/** The groups a row's menu sets in one pick, as the editor orders them (unknown first). */
export const MENU_GROUPS: readonly SignatureGroup[] = [
  'unknown',
  'wormhole',
  'gas',
  'relic',
  'data',
  'ore',
  'combat',
];

/** How far a "Track" from a signature looks, as the Site checks' quick adds. */
export const TRACK_JUMPS = 3;

/** The Site check a signature's "Track" makes: its category, or its site, within 3 jumps. */
export function trackCheck(group: SiteCheckGroup, name: string | null): Omit<SiteCheckDto, 'id'> {
  return { group, name, maxJumps: TRACK_JUMPS };
}

/**
 * The pilot's check that already counts what a Track would (the same category and the same site
 * name, any case, at any distance), or undefined.
 */
export function trackedBy(
  checks: readonly SiteCheckDto[],
  group: SiteCheckGroup,
  name: string | null,
): SiteCheckDto | undefined {
  const want = name?.trim().toLowerCase() ?? null;
  return checks
    .map(normalizeSiteCheck)
    .find((c) => c.group === group && (c.name?.trim().toLowerCase() ?? null) === want);
}

export interface SignatureMenuContext {
  signature: SignatureDto;
  /** The system the signature is in. */
  system: UniverseSystemDto | undefined;
  connections: Map<string, ConnectionDto>;
  universe: Map<number, UniverseSystemDto>;
  systemName(solarSystemId: number): string;
  /** Site names of a group seen on the map, those of systems of this system's class first. */
  siteNames(group: SignatureGroup): string[];
  /** May change the map's signatures. */
  canEdit: boolean;
  /** May ping the map. */
  canPing: boolean;
  /** The pilot's Site checks on this map (undefined while they load). */
  checks: readonly SiteCheckDto[] | undefined;
  update(patch: UpdateSignatureRequest): void;
  onEdit(): void;
  onRemove(): void;
  onCopy(): void;
  onPing(): void;
  onTrack(check: Omit<SiteCheckDto, 'id'>): void;
  /** Opens the Site checks window (an existing check). */
  onOpenChecks(): void;
}

/**
 * The menu of a signature row (right click, a long press on touch, the menu key): what the row's
 * editor sets, a pick each: the group, a site's name, a wormhole's type, the connection it leads
 * through, its lifetime and mass; then tracking its sites in the Site checks, a ping about it,
 * Copy ID, Edit and Remove (the removal bar undoes it).
 */
export function signatureMenu(ctx: SignatureMenuContext): MenuItem[] {
  const s = ctx.signature;
  const wormhole = s.group === 'wormhole';
  const update = ctx.update;
  const set: MenuItem[] = [];
  if (ctx.canEdit) {
    set.push({
      kind: 'submenu',
      label: 'Group',
      icon: <Shapes />,
      hint: GROUP_LABEL[s.group],
      items: radios(
        MENU_GROUPS,
        s.group,
        (g) => ({ label: GROUP_LABEL[g], icon: <GroupIcon group={g} /> }),
        (group) => update(groupPatch(s, group)),
      ),
    });
    if (wormhole) set.push(...wormholeItems(ctx));
    else if (s.group !== 'unknown') set.push(siteItem(ctx));
  }

  const track: MenuItem[] = [];
  const category = SiteCheckGroup.safeParse(s.group);
  if (category.success && ctx.checks) {
    const word = SITE_CHECK_GROUP_LABEL[category.data];
    track.push(trackItem(ctx, category.data, null, word));
    if (s.name) track.push(trackItem(ctx, category.data, s.name, s.name));
  }

  const ping: MenuItem[] = ctx.canPing
    ? [{ kind: 'action', label: 'Ping', icon: <Megaphone />, primary: true, onSelect: ctx.onPing }]
    : [];
  const rest: MenuItem[] = [{ kind: 'action', label: 'Copy ID', icon: <Copy />, onSelect: ctx.onCopy }];
  if (ctx.canEdit)
    rest.push({
      kind: 'action',
      label: 'Edit',
      icon: <Pencil />,
      shortcut: 'Double-click',
      onSelect: ctx.onEdit,
    });
  const remove: MenuItem[] = ctx.canEdit
    ? [{ kind: 'action', label: 'Remove', icon: <Trash2 />, danger: true, onSelect: ctx.onRemove }]
    : [];
  // Ping first, right under the title: the menu's primary action.
  return groups(ping, set, track, rest, remove);
}

/** What a group change sends: as the editor saves it (a wormhole's type and link go with it). */
export function groupPatch(s: SignatureDto, group: SignatureGroup): UpdateSignatureRequest {
  const patch: UpdateSignatureRequest = { group };
  if (group === 'wormhole') {
    if (s.group !== 'wormhole') patch.name = null;
  } else {
    if (group === 'unknown') patch.name = null;
    if (s.group === 'wormhole') {
      patch.type = null;
      if (s.connectionId) patch.connectionId = null;
    }
  }
  return patch;
}

function siteItem(ctx: SignatureMenuContext): MenuItem {
  const s = ctx.signature;
  const names = ctx.siteNames(s.group);
  if (s.name && !names.includes(s.name)) names.unshift(s.name);
  return {
    kind: 'submenu',
    label: 'Site',
    icon: <Type />,
    hint: s.name ?? undefined,
    items: groups(
      names.map((name) => ({
        kind: 'radio',
        label: name,
        checked: name === s.name,
        onSelect: () => ctx.update({ name }),
      })),
      [
        {
          kind: 'input',
          label: names.length > 0 ? 'Another name' : 'Name',
          icon: <PencilLine />,
          value: '',
          maxLength: 128,
          placeholder: "The site's name",
          onSubmit: (value) => value.trim() && ctx.update({ name: value.trim() }),
        },
      ],
      s.name ? [{ kind: 'action', label: 'No name', onSelect: () => ctx.update({ name: null }) }] : [],
    ),
  };
}

function wormholeItems(ctx: SignatureMenuContext): MenuItem[] {
  const s = ctx.signature;
  const code = s.type?.toUpperCase() ?? null;
  const choices = typeChoices(ctx.system);
  const listed = [...choices.statics];
  const type: MenuItem = {
    kind: 'submenu',
    label: 'Type',
    icon: <Type />,
    hint: code ?? undefined,
    items: groups(
      [...(code && !listed.includes(code) && !choices.wandering.includes(code) ? [code] : []), ...listed].map(
        (c) => ({ kind: 'radio', label: c, checked: c === code, onSelect: () => ctx.update({ type: c }) }),
      ),
      choices.wandering.length > 0
        ? [
            {
              kind: 'submenu',
              label: 'Wandering',
              items: choices.wandering.map((c) => ({
                kind: 'radio',
                label: c,
                checked: c === code,
                onSelect: () => ctx.update({ type: c }),
              })),
            },
          ]
        : [],
      code ? [{ kind: 'action', label: 'Not known yet', onSelect: () => ctx.update({ type: null }) }] : [],
    ),
  };

  const leads = leadsToChoices(s, ctx.connections.values(), ctx.universe);
  const leadItem = (l: (typeof leads)[number]): MenuItem => {
    const pill = systemClass(ctx.universe.get(l.systemId));
    return {
      kind: 'radio',
      label: ctx.systemName(l.systemId),
      hint: pill.label,
      swatch: { color: cssVar(pill.token) },
      checked: l.connection.id === s.connectionId,
      onSelect: () => ctx.update({ connectionId: l.connection.id }),
    };
  };
  const fitting = leads.filter((l) => l.fits || l.connection.id === s.connectionId);
  const others = leads.filter((l) => !l.fits && l.connection.id !== s.connectionId);
  const linked = s.connectionId ? leads.find((l) => l.connection.id === s.connectionId) : undefined;
  const link: MenuItem = {
    kind: 'submenu',
    label: 'Leads to',
    icon: <Link2 />,
    hint: linked ? ctx.systemName(linked.systemId) : undefined,
    items:
      leads.length === 0
        ? [{ kind: 'label', label: 'No connection from this system yet' }]
        : groups(
            fitting.map(leadItem),
            others.length > 0 ? [{ kind: 'label', label: 'Other classes' }, ...others.map(leadItem)] : [],
            s.connectionId
              ? [
                  {
                    kind: 'action',
                    label: 'Unlink',
                    icon: <Unlink />,
                    onSelect: () => ctx.update({ connectionId: null }),
                  },
                ]
              : [],
          ),
  };

  // A linked hole's state is its connection's: the signature's patch changes it there.
  const connection = s.connectionId ? ctx.connections.get(s.connectionId) : undefined;
  const mass = connection?.massStatus ?? s.massStatus ?? 'fresh';
  const eol = (connection?.timeStatus ?? s.timeStatus) === 'eol';
  return [
    type,
    link,
    {
      kind: 'check',
      label: 'End of life',
      icon: <Hourglass />,
      checked: eol,
      onSelect: () => ctx.update({ timeStatus: eol ? 'normal' : 'eol' }),
    },
    {
      kind: 'submenu',
      label: 'Mass stability',
      icon: <Weight />,
      hint: GAME_MASS_SHORT[mass],
      hintSwatch: { color: MASS_COLOR[mass], shape: 'line' },
      items: radios(
        MassStatus.options,
        mass,
        (v) => ({ label: GAME_MASS_LABEL[v], swatch: { color: MASS_COLOR[v], shape: 'line' } }),
        (massStatus) => ctx.update({ massStatus }),
      ),
    },
  ];
}

function trackItem(
  ctx: SignatureMenuContext,
  group: SiteCheckGroup,
  name: string | null,
  what: string,
): MenuItem {
  const existing = trackedBy(ctx.checks ?? [], group, name);
  return existing
    ? {
        kind: 'action',
        label: `Tracked: ${what}`,
        icon: <ScanSearch />,
        hint: existing.maxJumps === 0 ? 'home' : jumpsText(existing.maxJumps),
        onSelect: ctx.onOpenChecks,
      }
    : {
        kind: 'action',
        label: `Track ${what} within ${TRACK_JUMPS} jumps`,
        icon: <ScanSearch />,
        onSelect: () => ctx.onTrack(trackCheck(group, name)),
      };
}
