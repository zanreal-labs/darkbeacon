// What each kind of notification says. Pure functions over event data, the map and static
// universe data, so they are tested without Discord.
import type {
  ConnectionDto,
  DiscordNotifyKind,
  KillmailDto,
  MapDto,
  MapSystemDto,
  NotificationRaisedDto,
  PingDto,
  PingFields,
  UniverseSystemDto,
  WayHomeDto,
} from '@darkbeacon/plugin-sdk';
// TODO(ping-entry): `from '@darkbeacon/plugin-sdk'` once fix/ping-entry lands (see place.ts).
import { pingPlace, type PlaceMap } from './place.js';

/**
 * Embed colours: the map's own state colours, as the built-in dark theme draws them (most people
 * run Discord dark). A test keeps them equal to `@darkbeacon/theme-sdk`.
 */
export const COLORS = {
  /**
   * Connections and peacetime pings: a neutral mid grey of the embeds' own (Geist gray-600 of the
   * dark scale), not the app's accent, which is near-white in the dark and near-black in the light.
   * It reads 3:1 or more on Discord's dark and light embed backgrounds alike.
   */
  connection: 0x878787,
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
  author?: { name: string; url?: string; icon_url?: string };
  title: string;
  description?: string;
  url?: string;
  color: number;
  fields?: Array<{ name: string; value: string; inline?: boolean }>;
  footer?: { text: string; icon_url?: string };
  /** A small picture on the right (a kill's ship). */
  thumbnail?: { url: string };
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
  /**
   * What it says (the way home: hubs, jumps, exits and spaces), so a notification is not sent the
   * same thing twice in a row. A note with one is a way home: posted as a message of its own,
   * which later ones edit unless they bring a hub newly within `WAY_HOME_NEW_POST_JUMPS`.
   */
  contentKey?: string;
}

/** What describing a map's events needs to know about the map. */
export interface MapView {
  map: Pick<MapDto, 'id' | 'slug' | 'name'> & Partial<Pick<MapDto, 'systemLabels'>>;
  systems: ReadonlyMap<number, MapSystemDto>;
  /** The map's connections; without them only home is told apart. */
  connections?: readonly ConnectionDto[];
  universe(id: number): UniverseSystemDto | null;
  publicUrl: string;
}

/** The map as `pingPlace` reads it. */
function placeMap(view: MapView): PlaceMap {
  return {
    systems: [...view.systems.values()],
    connections: view.connections ?? [],
    systemLabels: view.map.systemLabels ?? [],
    nameOf: (id) => view.universe(id)?.name,
  };
}

/** Where a system is ("Whatever Bay (Home)", "J164751 (WH1 > WH2)", "Jita"): `pingPlace`. */
export function placeName(view: MapView, id: number): string {
  return pingPlace(id, placeMap(view));
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Bidirectional controls, which can make a link's address read as another. */
const BIDI = /[\u202A-\u202E\u2066-\u2069]/g;

/**
 * Someone's text (a ping, a system's note, a label) as an embed's description or field shows it:
 * never a masked link. Brackets and backslashes are escaped, so `[Darkbeacon](https://evil.example)`
 * shows as typed instead of a link that reads as something else, and bidirectional controls are
 * dropped. A plain https address stays a link, showing where it goes. At most `max` characters,
 * counting the escapes (Discord refuses a longer field), never cut inside one.
 */
export function plainText(text: string, max = Number.POSITIVE_INFINITY): string {
  let out = '';
  for (const ch of text.replace(BIDI, '')) {
    const piece = ch === '\\' || ch === '[' || ch === ']' ? `\\${ch}` : ch;
    if (out.length + piece.length > max) break;
    out += piece;
  }
  return out;
}

/**
 * Text that names a system by its EVE name ("Hostiles in B-VIP9") with that name written by
 * `pingPlace` instead ("Hostiles in B-VIP9 (WH1 > WH2)"), once; `bracketed` also takes the
 * brackets after the name with it ("the exit Amamake (0.4)"). A name already followed by
 * brackets is left as it is, so text written with the helper is not written twice.
 */
export function placedText(
  view: MapView,
  text: string,
  systemId: number | undefined,
  bracketed = false,
): string {
  if (systemId === undefined) return text;
  const name = view.universe(systemId)?.name;
  const place = placeName(view, systemId);
  if (!name || place === name) return text;
  const at = new RegExp(
    `(?<![\\w-])${escapeRegExp(name)}(?![\\w-])${bracketed ? ' \\([^)]*\\)' : '(?!\\s*\\()'}`,
  );
  return text.replace(at, () => place);
}

const SHIP_SIZE: Record<ConnectionDto['shipSize'], string> = {
  small: 'Frigates only',
  medium: 'Up to battlecruisers',
  large: 'Up to battleships',
  xlarge: 'Up to freighters',
  capital: 'Capitals',
};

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

/** Markdown this plugin writes itself (a link to zKillboard), kept as it is in `lines`. */
interface Markdown {
  markdown: string;
}

/**
 * A description of lines one under another: the text first, then "Name: value" for each detail
 * that has a value, after an empty line. Text and values are someone's (`plainText`), unless a
 * value is this plugin's own `Markdown`.
 */
function lines(
  text: string | null | undefined,
  details: Array<[string, string | Markdown | null | undefined]>,
) {
  const value = (v: string | Markdown) => (typeof v === 'string' ? plainText(v) : v.markdown);
  const set = details.filter(([, v]) => v).map(([k, v]) => `${k}: ${value(v!)}`);
  const first = text ? plainText(text) : null;
  const all = [...(first ? [first] : []), ...(first && set.length > 0 ? [''] : []), ...set].join('\n');
  return all ? { description: all } : {};
}

/** A new connection; louder when it opens a way out to known space. */
export function connectionAdded(view: MapView, c: ConnectionDto, at: number): Note {
  const exitSide = exitOf(view, c)?.exit ?? null;
  const exit = exitSide !== null;
  return {
    kind: 'connections',
    embed: {
      title: exit
        ? `New exit to ${placeName(view, exitSide)}`
        : `New connection: ${placeName(view, c.source)} ↔ ${placeName(view, c.target)}`,
      ...lines(
        exit
          ? `${placeName(view, exitSide === c.source ? c.target : c.source)} now connects to known space.`
          : null,
        [
          ['Type', c.type === 'wormhole' ? 'Wormhole' : c.type === 'gate' ? 'Stargate' : 'Jump bridge'],
          ['Ships', SHIP_SIZE[c.shipSize]],
        ],
      ),
      url: mapLink(view, exitSide ?? c.target),
      color: exit ? COLORS.exit : COLORS.connection,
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
  const pair = `${placeName(view, c.source)} ↔ ${placeName(view, c.target)}`;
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
        : `the ${plainText(placeName(view, c.bubbled === 'source' ? c.source : c.target))} side`;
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
      title: `Hostile: ${placeName(view, s.solarSystemId)}`,
      ...lines(s.description ? s.description.slice(0, 300) : null, [
        ['Kills', { markdown: `[zKillboard](${zkillSystem(s.solarSystemId)})` }],
      ]),
      url: mapLink(view, s.solarSystemId),
      color: COLORS.danger,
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

/** The EVE characters a ping names, by id (asked of ESI by name): its sender and its FC. */
export interface PingPeople {
  authorId?: number | null;
  fcId?: number | null;
}

/** A character's portrait from CCP's image server. */
export const portrait = (id: number, size = 128) =>
  `https://images.evetech.net/characters/${id}/portrait?size=${size}`;
const zkillCharacter = (id: number) => `https://zkillboard.com/character/${id}/`;

/** Text safe inside a masked link's label: no brackets, no markdown, no bidirectional controls. */
const linkLabel = (text: string) =>
  text
    .replace(BIDI, '')
    .replace(/[[\]\\*_~`|]/g, '')
    .trim();
/** A link safe inside a masked link's parentheses. */
const linkTarget = (url: string) => url.replace(/\(/g, '%28').replace(/\)/g, '%29');
/**
 * `discord.gg/fleet` for `https://discord.gg/fleet/`: the address as the browser reads it, so a
 * name before an `@` (`https://discord.gg@evil.example`) does not show as the host.
 */
const shortUrl = (url: string) => {
  const u = new URL(url);
  return `${u.host}${u.pathname}${u.search}${u.hash}`.replace(/\/+$/, '');
};

/**
 * Comms as Discord shows them: the text, then each https link labelled with its own address
 * without the scheme ("Op 1 https://discord.gg/x/" is `Op 1 [discord.gg/x](https://discord.gg/x/)`).
 * A link is never labelled with the text around it: "Official comms https://evil.example" would
 * read as something it is not. Only https links become links; text without one stays text.
 */
export function commsValue(comms: string): string {
  const links = [...comms.matchAll(/https:\/\/\S+/g)].map((m) => m[0]).filter((l) => URL.canParse(l));
  if (links.length === 0) return plainText(comms, 1024);
  const text = linkLabel(comms.replace(/[a-z][a-z0-9+.-]*:\/\/\S*/gi, ' ').replace(/\s+/g, ' '));
  const masked = links.map((l) => `[${linkLabel(shortUrl(l))}](${linkTarget(l)})`).join(', ');
  return (text ? `${text} ${masked}` : masked).slice(0, 1024);
}

/**
 * A ping as one embed, its parts one under another: the map as its author, the title, the
 * message, then a field for each part that is set: Level (Strategic or Peacetime, also the
 * colour), Where (its system as the map names it, linked to it on the map), FC (linked to
 * zKillboard), Formup, Comms (masked https links), Doctrine. The FC's portrait on the right (the
 * sender's without an FC); "Sent by <character>" with the sender's portrait under it, and the
 * time as Discord's own. Strategic is urgent (it mentions, and goes out in quiet hours without
 * them); peacetime waits quiet hours out. Mentions are never taken from the text: the message's
 * `allowed_mentions` names only the notification's chosen ones, and nothing in an embed pings.
 */
export function pingNote(view: MapView, p: PingInput, key?: string, people: PingPeople = {}): Note {
  const strategic = p.level === 'strategic';
  const f = p.fields ?? {};
  const where = p.solarSystemId ?? f.formup ?? undefined;
  const linked = (id: number) => `[${linkLabel(placeName(view, id))}](${mapLink(view, id)})`;
  const fields: NonNullable<Embed['fields']> = [
    { name: 'Level', value: strategic ? 'Strategic' : 'Peacetime' },
    ...(where !== undefined ? [{ name: 'Where', value: linked(where) }] : []),
    ...(f.fc
      ? [
          {
            name: 'FC',
            value: people.fcId
              ? `[${linkLabel(f.fc)}](${zkillCharacter(people.fcId)})`
              : plainText(f.fc, 100),
          },
        ]
      : []),
    // The formup apart from where the ping is about; the same system is said once.
    ...(f.formup && f.formup !== where ? [{ name: 'Formup', value: linked(f.formup) }] : []),
    ...(f.comms ? [{ name: 'Comms', value: commsValue(f.comms) }] : []),
    ...(f.doctrine ? [{ name: 'Doctrine', value: plainText(f.doctrine, 200) }] : []),
  ];
  const face = (f.fc ? people.fcId : null) ?? people.authorId ?? null;
  return {
    kind: strategic ? 'strategic' : 'peacetime',
    urgent: strategic,
    ...(key ? { key } : {}),
    embed: {
      author: { name: view.map.name.slice(0, 256), url: mapLink(view) },
      title: placedText(view, p.title, where).slice(0, 256),
      ...(p.body ? { description: plainText(p.body, 4000) } : {}),
      url: mapLink(view, where),
      color: strategic ? COLORS.critical : COLORS.connection,
      fields,
      ...(face ? { thumbnail: { url: portrait(face) } } : {}),
      ...(p.author
        ? {
            footer: {
              text: `Sent by ${p.author.slice(0, 100)}`,
              ...(people.authorId ? { icon_url: portrait(people.authorId, 64) } : {}),
            },
          }
        : {}),
      timestamp: when(p.createdAt),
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
      title: `Ping in ${placeName(view, ping.solarSystemId)}`,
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
  eol: 'eol',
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
export function notificationNote(view: MapView, n: NotificationRaisedDto, people: PingPeople = {}): Note {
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
      people,
    );
  const route = n.kind === 'route';
  const exit = route && typeof n.data?.exitSystemId === 'number' ? n.data.exitSystemId : undefined;
  const parts = n.kind === 'structure' ? structuresOf(n.data) : [];
  const structure = parts[0] ?? null;
  const system = n.solarSystemId ?? exit ?? structure?.solarSystemId;
  const text = route && n.body ? placedText(view, n.body, exit, true) : n.body;
  // Structures: one message, a section for each structure that changed, the system once when
  // they share it.
  const oneSystem = parts.every((p) => p.solarSystemId === structure?.solarSystemId);
  const body = structure
    ? parts.length === 1
      ? {
          description: [
            plainText(placeName(view, structure.solarSystemId)),
            ...structureLines(structure),
          ].join('\n'),
        }
      : {
          ...(oneSystem ? { description: plainText(placeName(view, structure.solarSystemId)) } : {}),
          fields: parts.slice(0, 25).map((p) => ({
            name: `${p.structure}: ${p.trouble}`.slice(0, 256),
            value:
              [...(oneSystem ? [] : [plainText(placeName(view, p.solarSystemId))]), ...structureLines(p)]
                .join('\n')
                .slice(0, 1024) || '-',
          })),
        }
    : lines(text ? text.slice(0, 2000) : null, [
        ['System', system !== undefined && !route ? placeName(view, system) : null],
        ['From', n.author?.slice(0, 100)],
      ]);
  const title = structure
    ? parts.length === 1
      ? [structure.structure, structure.trouble].filter(Boolean).join(': ')
      : `${parts.length} structures`
    : n.title;
  const typeId = parts.find((p) => p.typeId !== null)?.typeId;
  return {
    kind: NOTIFICATION_KIND[n.kind],
    ...(route ? {} : { urgent: n.severity === 'danger' }),
    ...(route && n.accountId ? { ping: { accountId: n.accountId } } : {}),
    key: `notification:${n.id}`,
    embed: {
      title: title.slice(0, 256),
      ...body,
      ...(typeId ? { thumbnail: { url: `https://images.evetech.net/types/${typeId}/render?size=128` } } : {}),
      url: mapLink(view, system),
      color: route ? COLORS.exit : SEVERITY_COLOR[n.severity],
      footer: footer(view),
      timestamp: when(n.createdAt),
    },
  };
}

/** What a structure notice carries for the message to word it (`StructureNotice.data`). */
interface StructureData {
  solarSystemId: number;
  structure: string;
  trouble: string;
  detail: string | null;
  typeId: number | null;
  /** Fuel blocks an hour. */
  perHour: number | null;
  /** When what `lead` says happens, epoch ms (shown as Discord's live time). */
  at: number | null;
  lead: string | null;
  /** When fuel ran out before it moved. */
  was: number | null;
}

/** Discord's own time, in each reader's zone: `<t:…:R>` "in 2 months", `<t:…:f>` the date. */
const live = (at: number, style: 'R' | 'f') => `<t:${Math.floor(at / 1000)}:${style}>`;

/**
 * A structure's lines: when ("Was running out in 14 days, now in a month (date)", "Fuel runs out
 * in 3 days (date)") and what it burns ("Burns 12 blocks an hour, 288 a day").
 */
function structureLines(s: StructureData): string[] {
  const burn =
    s.perHour !== null ? [`Burns ${blocks(s.perHour)} an hour, ${blocks(s.perHour * 24)} a day`] : [];
  if (s.at === null) return [...(s.detail ? [plainText(s.detail)] : []), ...burn];
  const at = `${live(s.at, 'R')} (${live(s.at, 'f')})`;
  if (s.was !== null) return [`Was running out ${live(s.was, 'R')}, now ${at}`, ...burn];
  return [`${plainText(s.lead ?? 'At')} ${at}`, ...burn];
}

const blocks = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1)} ${n === 1 ? 'block' : 'blocks'}`;

function structureOf(data: Record<string, unknown> | null | undefined): StructureData | null {
  if (!data || typeof data.solarSystemId !== 'number' || typeof data.trouble !== 'string') return null;
  return {
    solarSystemId: data.solarSystemId,
    trouble: data.trouble,
    structure: typeof data.structure === 'string' ? data.structure : '',
    detail: typeof data.detail === 'string' ? data.detail : null,
    typeId: typeof data.typeId === 'number' ? data.typeId : null,
    perHour: typeof data.perHour === 'number' ? data.perHour : null,
    at: typeof data.at === 'number' ? data.at : null,
    lead: typeof data.lead === 'string' ? data.lead : null,
    was: typeof data.was === 'number' ? data.was : null,
  };
}

/** Every structure of a notice: `data.structures`, or the one at the top of older notices. */
function structuresOf(data: NotificationRaisedDto['data']): StructureData[] {
  const list = Array.isArray(data?.structures) ? (data.structures as unknown[]) : null;
  const parts = (list ?? [data]).flatMap((d) =>
    d && typeof d === 'object' ? [structureOf(d as Record<string, unknown>)].filter((x) => x !== null) : [],
  );
  return parts;
}

export function arrival(view: MapView, character: string, systemId: number, at: number): Note {
  return {
    kind: 'arrivals',
    embed: {
      title: `${character} entered the chain`,
      description: `In ${plainText(placeName(view, systemId))}.`,
      url: mapLink(view, systemId),
      color: COLORS.arrival,
      footer: footer(view),
      timestamp: when(at),
    },
  };
}

export function isk(value: number): string {
  if (value >= 1e9) return `${(value / 1e9).toFixed(1)}B ISK`;
  if (value >= 1e6) return `${(value / 1e6).toFixed(1)}M ISK`;
  return `${Math.round(value / 1e3)}K ISK`;
}

type KillParticipant = KillmailDto['victim'];

/** A pilot linked to zKillboard, with their alliance (else corporation) in bold brackets. */
function killPilot(p: KillParticipant): string {
  const group = p.alliance?.name ?? p.corporation?.name ?? null;
  const name = p.character?.name
    ? `[${linkLabel(p.character.name)}](https://zkillboard.com/character/${p.character.id}/)`
    : null;
  if (name) return group ? `${name} (**${linkLabel(group)}**)` : name;
  return group ? `**${linkLabel(group)}**` : 'Someone';
}

/** "a Loki", "an Ishtar". */
const aShip = (ship: string) => `${/^[aeiou]/i.test(ship) ? 'an' : 'a'} ${ship}`;

/**
 * A kill as KillFeed posts it: "From the map in J164751 (-1.0), C-R00014" as the author (the
 * system, its security, its region: C-R00014 is a C3 region), "<Ship> destroyed" linked to
 * zKillboard, one sentence of who lost what to whom ("..., solo." or "..., and 6 others."), the
 * zKillboard value and the time as a list, the ship's render on the right.
 */
export function killInChain(view: MapView, kill: KillmailDto): Note {
  const u = view.universe(kill.solarSystemId);
  const where = [
    `${u?.name ?? `System ${kill.solarSystemId}`}${u ? ` (${securityLabel(u.security)})` : ''}`,
    u?.regionName,
  ]
    .filter(Boolean)
    .join(', ');
  const ship = kill.victim.ship?.name ?? 'Ship';
  const others = Math.max(0, kill.attackerCount - 1);
  const by = kill.finalBlow
    ? `${killPilot(kill.finalBlow)}${kill.finalBlow.ship?.name ? ` flying ${aShip(kill.finalBlow.ship.name)}` : ''}`
    : 'NPCs';
  const company = kill.solo || others === 0 ? 'solo' : `and ${others} ${others === 1 ? 'other' : 'others'}`;
  const sentence = `${killPilot(kill.victim)} lost their ${ship} to ${by}${kill.finalBlow ? `, ${company}` : ''}.`;
  const list = [
    ...(kill.value ? [`- ZKill Value: ${isk(kill.value)}`] : []),
    `- Time: <t:${Math.floor(kill.time / 1000)}:f>`,
  ];
  return {
    kind: 'kills',
    key: `kill:${kill.id}`,
    embed: {
      author: {
        name: `From the map in ${where}`.slice(0, 256),
        url: mapLink(view, kill.solarSystemId),
        icon_url: `${view.publicUrl.replace(/\/+$/, '')}/icons/icon-192.png`,
      },
      title: `${ship} destroyed`.slice(0, 256),
      description: [sentence, '', ...list].join('\n').slice(0, 4000),
      url: zkillKill(kill.id),
      color: COLORS.kill,
      ...(kill.victim.ship
        ? { thumbnail: { url: `https://images.evetech.net/types/${kill.victim.ship.id}/render?size=128` } }
        : {}),
    },
  };
}

/** A new way out of the chain: the known-space system, and the chain system it opens from. */
export interface NewExit {
  exit: number;
  inside: number;
}

type WayHomeRoute = WayHomeDto['routes'][number];

/**
 * A way home is a new message only when a hub is this near home (jumps) and was not in the
 * message posted before; any other change edits that message in place.
 */
export const WAY_HOME_NEW_POST_JUMPS = 5;

/** What a way home message says when no hub has a connection (an edit only, never a new post). */
export const WAY_HOME_NONE = 'No connection to any hub';

const SPACE_SHORT = { high: 'HS', low: 'LS', null: 'NS' } as const;

/**
 * The kinds of space a route's known-space part goes through, high-sec first: "HS", "LS, NS".
 * A way home routed before it carried them reads its summary (no high-sec: low and null).
 */
function spacesOf(r: WayHomeRoute): string {
  const spaces =
    r.spaces ??
    (r.space === 'high' ? ['high'] : r.space === 'low' ? ['low', 'null'] : ['high', 'low', 'null']);
  return (['high', 'low', 'null'] as const)
    .filter((k) => spaces.includes(k))
    .map((k) => SPACE_SHORT[k])
    .join(', ');
}

/** Nearest first; at the same jumps by hub, then by space. */
const byJumps = (a: WayHomeRoute, b: WayHomeRoute) =>
  a.jumps - b.jumps || a.hub.name.localeCompare(b.hub.name) || spacesOf(a).localeCompare(spacesOf(b));

/** Every route of the way home that has a connection, nearest first; Discord takes 25 fields. */
const listed = (wayHome: WayHomeDto): WayHomeRoute[] => [...wayHome.routes].sort(byJumps).slice(0, 25);

/**
 * What a way home says, without when: each listed route's hub, jumps, exit and space. The same
 * key twice in a row is not posted again to a notification.
 */
export function wayHomeKey(wayHome: WayHomeDto): string {
  return JSON.stringify([
    wayHome.home?.solarSystemId ?? null,
    listed(wayHome).map((r) => [r.hub.name, r.jumps, r.mouth.name, spacesOf(r)]),
  ]);
}

/**
 * The hubs a way home message lists within `WAY_HOME_NEW_POST_JUMPS` of home, read back from its
 * fields ("4J - Tama (HS, LS)" under the hub).
 */
export function nearHubs(embed: Embed): string[] {
  const near = (embed.fields ?? []).filter((f) => {
    const jumps = /^(\d+)J - /.exec(f.value)?.[1];
    return jumps !== undefined && Number(jumps) <= WAY_HOME_NEW_POST_JUMPS;
  });
  return [...new Set(near.map((f) => f.name))];
}

/**
 * The way home in the corp's format: "Way home to Whatever Bay", then a field per route of the
 * map's Routes (Map tab) that has a connection, nearest first, however far: the hub, and under
 * it "6J - Trosquesere (HS)": the jumps from home, the exit where the trip leaves the chain for
 * known space, and the kinds of space the route goes through (HS, LS, NS in that order: "HS, LS").
 * A hub whose shortest way leaves high-sec and that has a longer high-sec way gets a field for
 * each. Without any connection it says so in one line (`WAY_HOME_NONE`), which only ever edits
 * the message before. New exits that just opened make it a `connections` post. The map is the
 * author; the timestamp is when the message was last posted or edited.
 */
export function wayHomeNote(
  view: MapView,
  wayHome: WayHomeDto,
  at: number,
  newExits: readonly NewExit[] = [],
): Note | null {
  if (!wayHome.home) return null;
  const routes = listed(wayHome);
  const home = wayHome.home.solarSystemId;
  const name = view.systems.get(home)?.customName || wayHome.home.name;
  return {
    kind: newExits.length > 0 ? 'connections' : 'wayHome',
    contentKey: wayHomeKey(wayHome),
    embed: {
      author: { name: view.map.name.slice(0, 256), url: mapLink(view) },
      title: `Way home to ${name}`.slice(0, 256),
      ...(routes.length > 0
        ? {
            fields: routes.map((r) => ({
              name: r.hub.name,
              value: `${r.jumps}J - ${r.mouth.name} (${spacesOf(r)})`,
            })),
          }
        : { description: WAY_HOME_NONE }),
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
      description: `Notifications of ${plainText(view.map.name)} will show up here.`,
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
