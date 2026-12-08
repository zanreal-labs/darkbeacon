// What each kind of notification says. Pure functions over event data, the map and static
// universe data, so they are tested without Discord.
import type {
  ConnectionDto,
  DiscordNotifyKind,
  MapDto,
  MapSystemDto,
  NotificationRaisedDto,
  PingDto,
  PingFields,
  UniverseSystemDto,
  WayHomeDto,
} from '@darkbeacon/plugin-sdk';

/**
 * Embed colours: the map's own state colours, as the built-in dark theme draws them (most people
 * run Discord dark). A test keeps them equal to `@darkbeacon/theme-sdk`.
 */
export const COLORS = {
  /** color-accent */
  connection: 0x4fb3bf,
  /** security-high: a way out to known space */
  exit: 0x4dcbf5,
  /** edge-time-eol */
  eol: 0xa275c4,
  /** edge-mass-critical */
  critical: 0xe05a5a,
  /** status-hostile */
  danger: 0x940604,
  /** status-occupied */
  kill: 0xb8964f,
  /** status-warning */
  ping: 0xc44604,
  /** status-friendly */
  arrival: 0x2c66c4,
} as const;

export interface Embed {
  /** Who it is from: the map, linked (pings and the way home). */
  author?: { name: string; url?: string };
  title: string;
  description?: string;
  url?: string;
  color: number;
  fields?: Array<{ name: string; value: string; inline?: boolean }>;
  footer?: { text: string };
  timestamp?: string;
}

/** One message-to-be: a kind (for the toggles), whether it may mention, and its embed. */
export interface Note {
  kind: DiscordNotifyKind;
  embed: Embed;
  /** Mention this account's Discord user (a route alert, for the one who set it). */
  ping?: { accountId: string };
  /**
   * False for a note of an urgent kind that is not urgent itself (a peacetime alert, fuel for
   * under a week): it neither mentions nor goes out in quiet hours.
   */
  urgent?: boolean;
  /** Told apart from a copy of itself (the same kill, the same notification) in the outbox. */
  key?: string;
}

/** What describing a map's events needs to know about the map. */
export interface MapView {
  map: Pick<MapDto, 'id' | 'slug' | 'name'>;
  systems: ReadonlyMap<number, MapSystemDto>;
  universe(id: number): UniverseSystemDto | null;
  publicUrl: string;
}

const SHIP_SIZE: Record<ConnectionDto['shipSize'], string> = {
  small: 'Frigates only',
  medium: 'Up to battlecruisers',
  large: 'Up to battleships',
  xlarge: 'Up to freighters',
  capital: 'Capitals',
};

/** C1-C6, HS, LS, NS, Thera, C13, Drifter, Pochven. */
export function classLabel(whClass: number | null | undefined): string | null {
  if (whClass == null) return null;
  if (whClass >= 1 && whClass <= 6) return `C${whClass}`;
  const named: Record<number, string> = { 7: 'HS', 8: 'LS', 9: 'NS', 12: 'Thera', 13: 'C13', 25: 'Pochven' };
  if (named[whClass]) return named[whClass];
  if (whClass >= 14 && whClass <= 18) return 'Drifter';
  return null;
}

/** High-, low- and null-sec: the exits a wormhole chain is about. */
export function isKnownSpace(whClass: number | null | undefined): boolean {
  return whClass === 7 || whClass === 8 || whClass === 9;
}

export function mapLink(view: MapView, systemId?: number): string {
  const base = `${view.publicUrl.replace(/\/+$/, '')}/m/${encodeURIComponent(view.map.slug)}`;
  return systemId === undefined ? base : `${base}?system=${systemId}`;
}

export const zkillSystem = (systemId: number) => `https://zkillboard.com/system/${systemId}/`;
export const zkillKill = (killId: number) => `https://zkillboard.com/kill/${killId}/`;

/** "J123456 (C3)", "Amamake (LS)", with the map's own name for it when there is one. */
export function systemLabel(view: MapView, id: number): string {
  const u = view.universe(id);
  const placed = view.systems.get(id);
  const name = u?.name ?? `System ${id}`;
  const cls = classLabel(u?.whClass);
  const alias = placed?.customName ?? placed?.temporaryName;
  return `${name}${alias && alias !== name ? ` «${alias}»` : ''}${cls ? ` (${cls})` : ''}`;
}

function footer(view: MapView): { text: string } {
  return { text: view.map.name };
}

const when = (at: number) => new Date(at).toISOString();

/**
 * The known-space side of a new wormhole out of the chain and the chain system it opens from;
 * null for anything else (a hole between two wormholes, a gate, Thera).
 */
export function exitOf(view: MapView, c: ConnectionDto): { exit: number; inside: number } | null {
  if (c.type !== 'wormhole') return null;
  const [a, b] = [view.universe(c.source), view.universe(c.target)];
  if (isKnownSpace(b?.whClass) && !isKnownSpace(a?.whClass)) return { exit: c.target, inside: c.source };
  if (isKnownSpace(a?.whClass) && !isKnownSpace(b?.whClass)) return { exit: c.source, inside: c.target };
  return null;
}

/** A new connection; louder when it opens a way out to known space. */
export function connectionAdded(view: MapView, c: ConnectionDto, at: number): Note {
  const exitSide = exitOf(view, c)?.exit ?? null;
  const exit = exitSide !== null;
  return {
    kind: 'connections',
    embed: {
      title: exit
        ? `New exit to ${systemLabel(view, exitSide)}`
        : `New connection: ${systemLabel(view, c.source)} ↔ ${systemLabel(view, c.target)}`,
      description: exit
        ? `${systemLabel(view, exitSide === c.source ? c.target : c.source)} now connects to known space.`
        : undefined,
      url: mapLink(view, exitSide ?? c.target),
      color: exit ? COLORS.exit : COLORS.connection,
      fields: [
        {
          name: 'Type',
          value: c.type === 'wormhole' ? 'Wormhole' : c.type === 'gate' ? 'Stargate' : 'Jump bridge',
          inline: true,
        },
        { name: 'Ships', value: SHIP_SIZE[c.shipSize], inline: true },
      ],
      footer: footer(view),
      timestamp: when(at),
    },
  };
}

/** What changed for the worse on a connection: end of life, critical mass, danger, bubbles. */
export function connectionChanged(
  view: MapView,
  before: Pick<ConnectionDto, 'timeStatus' | 'massStatus' | 'dangerous' | 'bubbled'> | null,
  c: ConnectionDto,
  at: number,
): Note[] {
  const notes: Note[] = [];
  const pair = `${systemLabel(view, c.source)} ↔ ${systemLabel(view, c.target)}`;
  const base = { url: mapLink(view, c.target), footer: footer(view), timestamp: when(at) };
  if (c.timeStatus === 'eol' && before?.timeStatus !== 'eol') {
    notes.push({
      kind: 'eol',
      embed: {
        ...base,
        title: `End of life: ${pair}`,
        description: 'Less than 4 hours left.',
        color: COLORS.eol,
      },
    });
  }
  if (c.massStatus === 'critical' && before?.massStatus !== 'critical') {
    notes.push({
      kind: 'eol',
      embed: {
        ...base,
        title: `Critical mass: ${pair}`,
        description: 'Less than 10 % of its mass left.',
        color: COLORS.critical,
      },
    });
  }
  if (c.dangerous && !before?.dangerous) {
    notes.push({ kind: 'danger', embed: { ...base, title: `Dangerous: ${pair}`, color: COLORS.danger } });
  }
  if (c.bubbled !== 'none' && (before?.bubbled ?? 'none') === 'none') {
    const at =
      c.bubbled === 'both'
        ? 'both sides'
        : `the ${systemLabel(view, c.bubbled === 'source' ? c.source : c.target)} side`;
    notes.push({
      kind: 'danger',
      embed: { ...base, title: `Bubbled: ${pair}`, description: `Bubble on ${at}.`, color: COLORS.danger },
    });
  }
  return notes;
}

/** A system marked hostile. */
export function systemMarkedHostile(view: MapView, s: MapSystemDto, at: number): Note {
  return {
    kind: 'danger',
    embed: {
      title: `Hostile: ${systemLabel(view, s.solarSystemId)}`,
      description: s.description ? s.description.slice(0, 300) : undefined,
      url: mapLink(view, s.solarSystemId),
      color: COLORS.danger,
      fields: [{ name: 'Kills', value: `[zKillboard](${zkillSystem(s.solarSystemId)})`, inline: true }],
      footer: footer(view),
      timestamp: when(at),
    },
  };
}

/** What a ping is: an alert sent to the map, or a rally made through the API. */
export interface PingInput {
  level: 'strategic' | 'peacetime' | null | undefined;
  title: string;
  body: string;
  /** The character who sent it; null for what the server raised. */
  author: string | null;
  fields?: PingFields | null;
  solarSystemId?: number | null;
  createdAt: number;
}

/** A time in EVE time (UTC): `13:01`, with the date (`2026-12-08 13:01`) when not today's. */
export function eveTime(at: number, now: number = at): string {
  const iso = new Date(at).toISOString();
  const day = iso.slice(0, 10);
  const time = iso.slice(11, 16);
  return day === new Date(now).toISOString().slice(0, 10) ? time : `${day} ${time}`;
}

/** Text safe inside a masked link's label: no brackets, no markdown. */
const linkLabel = (text: string) => text.replace(/[[\]\\*_~`|]/g, '').trim();
/** A link safe inside a masked link's parentheses. */
const linkTarget = (url: string) => url.replace(/\(/g, '%28').replace(/\)/g, '%29');
/** `discord.gg/fleet` for `https://discord.gg/fleet/`. */
const shortUrl = (url: string) => url.replace(/^https:\/\//, '').replace(/\/+$/, '');

/**
 * Comms as Discord shows them: each https link a masked link, labelled with the text around it
 * ("Op 1 https://discord.gg/x" is `[Op 1](https://discord.gg/x)`) or with the link itself
 * without its scheme. Only https links become links; text without one stays text.
 */
export function commsValue(comms: string): string {
  const links = [...comms.matchAll(/https:\/\/\S+/g)].map((m) => m[0]).filter((l) => URL.canParse(l));
  if (links.length === 0) return comms.slice(0, 1024);
  const text = linkLabel(comms.replace(/[a-z][a-z0-9+.-]*:\/\/\S*/gi, ' ').replace(/\s+/g, ' '));
  if (links.length === 1) return `[${text || linkLabel(shortUrl(links[0]!))}](${linkTarget(links[0]!)})`;
  const masked = links.map((l) => `[${linkLabel(shortUrl(l))}](${linkTarget(l)})`).join(' · ');
  return (text ? `${text} · ${masked}` : masked).slice(0, 1024);
}

/**
 * A ping as one embed: the map as its author, the title ("Strategic: " in front of a strategic
 * one's), the message as the description, then only the details that are set, in the order
 * Formup, FC, Comms (masked https links), Doctrine, and "Sent by <character> · <EVE time> EVE"
 * as the footer. Strategic is urgent (it mentions, and goes out in quiet hours without them);
 * peacetime waits quiet hours out. Mentions are never taken from the text: the message's
 * `allowed_mentions` names only the map's chosen ones, and nothing in an embed pings.
 */
export function pingNote(view: MapView, p: PingInput, key?: string, now?: number): Note {
  const strategic = p.level === 'strategic';
  const f = p.fields ?? {};
  const fields: NonNullable<Embed['fields']> = [];
  if (f.formup)
    fields.push({
      name: 'Formup',
      value: `[${linkLabel(systemLabel(view, f.formup))}](${mapLink(view, f.formup)})`,
      inline: true,
    });
  if (f.fc) fields.push({ name: 'FC', value: f.fc.slice(0, 100), inline: true });
  if (f.comms) fields.push({ name: 'Comms', value: commsValue(f.comms), inline: true });
  if (f.doctrine) fields.push({ name: 'Doctrine', value: f.doctrine.slice(0, 200), inline: true });
  const time = `${eveTime(p.createdAt, now ?? p.createdAt)} EVE`;
  const system = f.formup ?? p.solarSystemId ?? undefined;
  return {
    kind: strategic ? 'strategic' : 'peacetime',
    urgent: strategic,
    ...(key ? { key } : {}),
    embed: {
      author: { name: view.map.name.slice(0, 256), url: mapLink(view) },
      title: `${strategic ? 'Strategic: ' : ''}${p.title}`.slice(0, 256),
      ...(p.body ? { description: p.body.slice(0, 4000) } : {}),
      url: mapLink(view, system),
      color: strategic ? COLORS.critical : COLORS.connection,
      ...(fields.length > 0 ? { fields } : {}),
      footer: { text: p.author ? `Sent by ${p.author.slice(0, 100)} · ${time}` : time },
    },
  };
}

/** A rally made through the API (pings replaced rallies in the app): a peacetime ping. */
export function rallyPing(view: MapView, ping: PingDto, at: number): Note {
  const by = ping as PingDto & { characterName?: string | null; createdByName?: string | null };
  return pingNote(
    view,
    {
      level: 'peacetime',
      title: `Ping in ${systemLabel(view, ping.solarSystemId)}`,
      body: ping.message.slice(0, 1000),
      author: by.characterName ?? by.createdByName ?? null,
      solarSystemId: ping.solarSystemId,
      createdAt: at,
    },
    `ping:${ping.id}`,
  );
}

const NOTIFICATION_KIND: Record<NotificationRaisedDto['kind'], DiscordNotifyKind> = {
  alert: 'alerts',
  structure: 'structures',
  route: 'routes',
};

const SEVERITY_COLOR: Record<NotificationRaisedDto['severity'], number> = {
  danger: COLORS.critical,
  warning: COLORS.ping,
  info: COLORS.connection,
};

/**
 * What the bell kept for the map: an alert (a ping from a preset), a structure in trouble, a
 * route alert. A strategic alert is urgent and a peacetime one is not; an alert from before
 * levels and a structure are urgent when they are dangers. A route alert is for the one member
 * who set it: it mentions them alone (never a role or @here) and is posted in quiet hours too,
 * without the mention. The routing words it ("Route to Jita: 3 jumps, high-sec only", "3 jumps
 * from the exit Nourvukaiken (0.8)."), whether the jumps count from Home or from the chain.
 */
export function notificationNote(view: MapView, n: NotificationRaisedDto, now?: number): Note {
  // Alerts are pings: a level of their own (none is peacetime), the ping's embed.
  if (n.kind === 'alert')
    return pingNote(
      view,
      {
        level: n.level ?? null,
        title: n.title,
        body: n.body,
        author: n.author,
        fields: n.fields ?? null,
        solarSystemId: n.solarSystemId ?? null,
        createdAt: n.createdAt,
      },
      `notification:${n.id}`,
      now,
    );
  const route = n.kind === 'route';
  const exit = route && typeof n.data?.exitSystemId === 'number' ? n.data.exitSystemId : undefined;
  const system = n.solarSystemId ?? exit;
  const fields = [
    ...(system !== undefined && !route
      ? [{ name: 'System', value: systemLabel(view, system), inline: true }]
      : []),
    ...(n.author ? [{ name: 'From', value: n.author.slice(0, 100), inline: true }] : []),
  ];
  return {
    kind: NOTIFICATION_KIND[n.kind],
    ...(route ? {} : { urgent: n.severity === 'danger' }),
    ...(route && n.accountId ? { ping: { accountId: n.accountId } } : {}),
    key: `notification:${n.id}`,
    embed: {
      title: n.title.slice(0, 256),
      ...(n.body ? { description: n.body.slice(0, 2000) } : {}),
      url: mapLink(view, system),
      color: route ? COLORS.exit : SEVERITY_COLOR[n.severity],
      ...(fields.length > 0 ? { fields } : {}),
      footer: footer(view),
      timestamp: when(n.createdAt),
    },
  };
}

export function arrival(view: MapView, character: string, systemId: number, at: number): Note {
  return {
    kind: 'arrivals',
    embed: {
      title: `${character} entered the chain`,
      description: `In ${systemLabel(view, systemId)}.`,
      url: mapLink(view, systemId),
      color: COLORS.arrival,
      footer: footer(view),
      timestamp: when(at),
    },
  };
}

export interface KillSummary {
  killId: number;
  systemId: number;
  victim: string | null;
  ship: string | null;
  value: number | null;
  attackers: number | null;
  time: number;
}

export function isk(value: number): string {
  if (value >= 1e9) return `${(value / 1e9).toFixed(1)}B ISK`;
  if (value >= 1e6) return `${(value / 1e6).toFixed(1)}M ISK`;
  return `${Math.round(value / 1e3)}K ISK`;
}

export function killInChain(view: MapView, kill: KillSummary): Note {
  const what = [kill.ship, kill.victim ? `of ${kill.victim}` : null].filter(Boolean).join(' ');
  return {
    kind: 'kills',
    key: `kill:${kill.killId}`,
    embed: {
      title: `Kill in ${systemLabel(view, kill.systemId)}`,
      description:
        [what || 'A ship', 'died', kill.value ? `(${isk(kill.value)})` : null].filter(Boolean).join(' ') +
        '.',
      url: zkillKill(kill.killId),
      color: COLORS.kill,
      fields: [
        ...(kill.attackers ? [{ name: 'Attackers', value: String(kill.attackers), inline: true }] : []),
        {
          name: 'On the map',
          value: `[Open ${view.map.name}](${mapLink(view, kill.systemId)})`,
          inline: true,
        },
        { name: 'System', value: `[zKillboard](${zkillSystem(kill.systemId)})`, inline: true },
      ],
      footer: footer(view),
      timestamp: when(kill.time),
    },
  };
}

/** Hubs this near home (in jumps, from home) lead the way home, in bold. */
export const WAY_HOME_NEAR_JUMPS = 10;
/** At most this many hubs are listed one per line; the rest are counted in one line. */
export const WAY_HOME_LINES = 8;

/** The tag of a route whose known-space part keeps to one security band. */
const SPACE: Record<WayHomeDto['routes'][number]['space'], string | null> = {
  high: 'high sec only',
  low: 'low/null only',
  mixed: null,
};

/** "J164751 «Whatever Bay»": the system's name, with the map's own name for it. */
function namedSystem(view: MapView, id: number): string {
  const name = view.universe(id)?.name ?? `System ${id}`;
  const placed = view.systems.get(id);
  const alias = placed?.customName ?? placed?.temporaryName;
  return alias && alias !== name ? `${name} «${alias}»` : name;
}

/** The name the map knows a chain system by ("WH3", "Static"), else its own. */
function shortName(view: MapView, id: number): string {
  const placed = view.systems.get(id);
  return placed?.temporaryName ?? placed?.customName ?? view.universe(id)?.name ?? `System ${id}`;
}

/** A new way out of the chain: the known-space system, and the chain system it opens from. */
export interface NewExit {
  exit: number;
  inside: number;
}

/**
 * The way home: from each hub, how many jumps from home and through which exit the trip leaves
 * known space, nearest first, as the Routes widget routes it. One line per hub ("**Rens** ·
 * **6J** via Gyng · high sec only"), the tag only when the whole gate route keeps to one security
 * band; hubs within 10 jumps in bold first, the farther ones plain under "Beyond 10 jumps", and
 * past eight lines counted as "+3 more". New exits that just opened are named on top. The map is
 * the author; Discord shows the time under it.
 */
export function wayHomeNote(
  view: MapView,
  wayHome: WayHomeDto,
  at: number,
  newExits: readonly NewExit[] = [],
): Note | null {
  if (!wayHome.home) return null;
  const home = wayHome.home.solarSystemId;
  const line = (r: WayHomeDto['routes'][number], near: boolean) => {
    const tags = [SPACE[r.space], r.viaEveScout ? 'through Thera/Turnur' : null].filter(Boolean);
    const hub = near ? `**${r.hub.name}**` : r.hub.name;
    const jumps = near ? `**${r.jumps}J**` : `${r.jumps}J`;
    return [`${hub} · ${jumps} via ${r.mouth.name}`, ...tags].join(' · ');
  };
  const shown = wayHome.routes.slice(0, WAY_HOME_LINES);
  const hidden = wayHome.routes.slice(WAY_HOME_LINES);
  const near = shown.filter((r) => r.jumps <= WAY_HOME_NEAR_JUMPS);
  const far = shown.filter((r) => r.jumps > WAY_HOME_NEAR_JUMPS);
  const lines: string[] = [];
  if (newExits.length > 0) {
    const named = newExits.map(
      (e) => `${systemLabel(view, e.exit).replace(/ «[^»]*»/, '')} via ${shortName(view, e.inside)}`,
    );
    lines.push(`${newExits.length > 1 ? 'New exits' : 'New exit'}: ${named.join(', ')}`, '');
  }
  if (shown.length === 0) lines.push('No hub of the map has a way into the chain right now.');
  lines.push(...near.map((r) => line(r, true)));
  if (far.length > 0) {
    if (near.length > 0) lines.push('');
    lines.push(`*Beyond ${WAY_HOME_NEAR_JUMPS} jumps*`, ...far.map((r) => line(r, false)));
  }
  if (hidden.length > 0) lines.push(`+${hidden.length} more, ${hidden[0]!.jumps}J or farther`);
  return {
    kind: newExits.length > 0 ? 'connections' : 'wayHome',
    embed: {
      author: { name: view.map.name.slice(0, 256), url: mapLink(view) },
      title: `Way home to ${namedSystem(view, home)}`.slice(0, 256),
      description: lines.join('\n').slice(0, 4000),
      url: mapLink(view, home),
      color: COLORS.exit,
      timestamp: when(at),
    },
  };
}

export function testNote(view: MapView, at: number): Note {
  return {
    kind: 'connections',
    embed: {
      title: 'Darkbeacon is connected',
      description: `Notifications of ${view.map.name} will show up here.`,
      url: mapLink(view),
      color: COLORS.connection,
      footer: footer(view),
      timestamp: when(at),
    },
  };
}

/** Security as the game shows it: one decimal, 0.0-0.05 shown as 0.1. */
export function securityLabel(security: number): string {
  return (security > 0 && security < 0.05 ? 0.1 : Math.round(security * 10) / 10).toFixed(1);
}
