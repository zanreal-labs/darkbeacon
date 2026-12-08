import { describe, expect, it } from 'vitest';
import type { ConnectionDto, MapSystemDto, UniverseSystemDto } from '@darkbeacon/plugin-sdk';
import { builtInThemes } from '@darkbeacon/theme-sdk';
import { messageBody } from './deliver.js';
import {
  COLORS,
  commsValue,
  connectionAdded,
  connectionChanged,
  notificationNote,
  securityLabel,
  systemLabel,
  wayHomeNote,
  type MapView,
} from './describe.js';
import { DEFAULT_SETTINGS, inQuietHours, parseUpdate, unionMentions, withDefaults } from './settings.js';

const UNIVERSE: Record<number, Partial<UniverseSystemDto>> = {
  31000001: { name: 'J100001', whClass: 3 },
  31000002: { name: 'J100002', whClass: 5 },
  30002537: { name: 'Amamake', whClass: 8 },
  30000142: { name: 'Jita', whClass: 7 },
};
const universe = (id: number) => (UNIVERSE[id] ? ({ id, ...UNIVERSE[id] } as UniverseSystemDto) : null);

const system = (solarSystemId: number, extra: Partial<MapSystemDto> = {}): MapSystemDto =>
  ({
    mapId: 'm1',
    solarSystemId,
    position: { x: 0, y: 0 },
    customName: null,
    temporaryName: null,
    tag: null,
    status: 'unknown',
    description: '',
    labelIds: [],
    locked: false,
    visible: true,
    createdAt: 0,
    updatedAt: 0,
    ...extra,
  }) as MapSystemDto;

const connection = (id: string, source: number, target: number, extra: Partial<ConnectionDto> = {}) =>
  ({
    id,
    mapId: 'm1',
    source,
    target,
    type: 'wormhole',
    timeStatus: 'normal',
    massStatus: 'fresh',
    shipSize: 'large',
    massSaved: false,
    dangerous: false,
    bubbled: 'none',
    eolAt: null,
    createdAt: 0,
    updatedAt: 0,
    ...extra,
  }) as ConnectionDto;

const view = (systems: MapSystemDto[]): MapView => ({
  map: { id: 'm1', slug: 'home-chain', name: 'Home chain' },
  systems: new Map(systems.map((s) => [s.solarSystemId, s])),
  universe,
  publicUrl: 'https://beacon.example',
});

describe('what notifications say', () => {
  it('calls out a new exit to known space and links the system on the map', () => {
    const note = connectionAdded(
      view([system(31000001), system(30002537)]),
      connection('c', 31000001, 30002537),
      0,
    );
    expect(note.embed).toMatchObject({
      title: 'New exit to Amamake (LS)',
      url: 'https://beacon.example/m/home-chain?system=30002537',
      color: COLORS.exit,
    });
    const inner = connectionAdded(view([]), connection('c', 31000001, 31000002), 0);
    expect(inner.embed.title).toBe('New connection: J100001 (C3) ↔ J100002 (C5)');
  });

  it('only reports changes for the worse, once', () => {
    const v = view([]);
    const c = connection('c', 31000001, 31000002, { timeStatus: 'eol', bubbled: 'target' });
    expect(connectionChanged(v, null, c, 0).map((n) => n.embed.title)).toEqual([
      'End of life: J100001 (C3) ↔ J100002 (C5)',
      'Bubbled: J100001 (C3) ↔ J100002 (C5)',
    ]);
    const before = { timeStatus: 'eol', massStatus: 'fresh', dangerous: false, bubbled: 'target' } as const;
    expect(connectionChanged(v, before, { ...c, massStatus: 'critical' }, 0).map((n) => n.kind)).toEqual([
      'eol',
    ]);
    expect(connectionChanged(v, before, c, 0)).toEqual([]);
  });

  it('names systems with their alias and class', () => {
    expect(systemLabel(view([system(31000001, { temporaryName: 'Home' })]), 31000001)).toBe(
      'J100001 «Home» (C3)',
    );
    expect(systemLabel(view([]), 1)).toBe('System 1');
  });

  it('names each hub of the way home with its jumps and exit, the near ones first in bold', () => {
    const v = view([
      system(31000001, { customName: 'Whatever Bay' }),
      system(31000002, { temporaryName: 'WH3' }),
    ]);
    const route = (name: string, jumps: number, space: 'high' | 'low' | 'mixed', viaEveScout = false) => ({
      hub: { solarSystemId: 1, name, security: 0.9, kind: 'map' as const, near: null },
      jumps,
      mouth: { solarSystemId: 30002537, name: 'Amamake', security: 0.4 },
      space,
      viaEveScout,
    });
    const home = { solarSystemId: 31000001, name: 'J100001' };
    const note = wayHomeNote(
      v,
      {
        home,
        routes: [
          route('Jita', 7, 'high'),
          route('Amarr', 9, 'mixed', true),
          route('Rens', 10, 'low'),
          route('Dodixie', 13, 'high'),
          route('Hek', 15, 'mixed'),
        ],
      },
      Date.UTC(2026, 11, 8, 18, 40),
    )!;
    expect(note.kind).toBe('wayHome');
    expect(note.embed).toMatchObject({
      author: { name: 'Home chain', url: 'https://beacon.example/m/home-chain' },
      title: 'Way home to J100001 «Whatever Bay»',
      url: 'https://beacon.example/m/home-chain?system=31000001',
      color: COLORS.exit,
      timestamp: '2026-12-08T18:40:00.000Z',
    });
    expect(note.embed).not.toHaveProperty('footer');
    expect(note.embed.description!.split('\n')).toEqual([
      '**Jita** · **7J** via Amamake · high sec only',
      '**Amarr** · **9J** via Amamake · through Thera/Turnur',
      '**Rens** · **10J** via Amamake · low/null only',
      '',
      '*Beyond 10 jumps*',
      'Dodixie · 13J via Amamake · high sec only',
      'Hek · 15J via Amamake',
    ]);

    // New exits: named on top, one list for all of them; more than eight hubs are counted.
    const exits = wayHomeNote(
      v,
      { home, routes: Array.from({ length: 11 }, (_, i) => route(`Hub ${i}`, 3 + i, 'mixed')) },
      0,
      [
        { exit: 30002537, inside: 31000002 },
        { exit: 30000142, inside: 31000001 },
      ],
    )!;
    const lines = exits.embed.description!.split('\n');
    expect(exits.kind).toBe('connections');
    expect(lines[0]).toBe('New exits: Amamake (LS) via WH3, Jita (HS) via Whatever Bay');
    expect(lines[1]).toBe('');
    expect(lines.at(-1)).toBe('+3 more, 11J or farther');
    expect(wayHomeNote(v, { home: null, routes: [] }, 0)).toBeNull();
    expect(
      wayHomeNote(v, { home: { solarSystemId: 31000001, name: 'J100001' }, routes: [] }, 0)!.embed
        .description,
    ).toBe('No hub of the map has a way into the chain right now.');
  });

  it('shows security as the game does', () => {
    expect([securityLabel(0.66), securityLabel(-0.2), securityLabel(0)]).toEqual(['0.7', '-0.2', '0.0']);
  });

  it('uses the map state colours of the built-in dark theme', () => {
    const dark = builtInThemes.find((t) => t.id === 'dark')!.tokens;
    const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`;
    expect(hex(COLORS.eol)).toBe(dark['edge-time-eol']);
    expect(hex(COLORS.critical)).toBe(dark['edge-mass-critical']);
    expect(hex(COLORS.danger)).toBe(dark['status-hostile']);
    expect(hex(COLORS.exit)).toBe(dark['security-high']);
    expect(hex(COLORS.kill)).toBe(dark['status-occupied']);
    expect(hex(COLORS.ping)).toBe(dark['status-warning']);
    expect(hex(COLORS.arrival)).toBe(dark['status-friendly']);
    expect(hex(COLORS.connection)).toBe(dark['color-accent']);
  });

  it('mentions exactly the chosen mix, and allows nothing else', () => {
    const set = (here: boolean, everyone: boolean, roles: string[]) => ({ here, everyone, roles });
    const body = (mention: ReturnType<typeof set> | null, users?: string[]) =>
      messageBody({ embeds: [], mention, ...(users ? { users } : {}) }, null);
    expect(messageBody({ embeds: [], mention: null }, 'Darkbeacon')).toEqual({
      username: 'Darkbeacon',
      embeds: [],
      allowed_mentions: { parse: [] },
    });
    expect(body(set(false, false, []))).toEqual({ embeds: [], allowed_mentions: { parse: [] } });
    expect(body(set(true, false, []))).toEqual({
      content: '@here',
      embeds: [],
      allowed_mentions: { parse: ['everyone'] },
    });
    expect(body(set(false, true, []))).toEqual({
      content: '@everyone',
      embeds: [],
      allowed_mentions: { parse: ['everyone'] },
    });
    // Roles alone never allow @everyone.
    expect(body(set(false, false, ['42', '43']))).toEqual({
      content: '<@&42> <@&43>',
      embeds: [],
      allowed_mentions: { parse: [], roles: ['42', '43'] },
    });
    // "@here + @FC + @Logi", and a route alert's member in the same message.
    expect(body(set(true, false, ['42', '43']), ['777'])).toEqual({
      content: '@here <@&42> <@&43> <@777>',
      embeds: [],
      allowed_mentions: { parse: ['everyone'], roles: ['42', '43'], users: ['777'] },
    });
    expect(body(set(true, true, ['42']))).toEqual({
      content: '@here @everyone <@&42>',
      embeds: [],
      allowed_mentions: { parse: ['everyone'], roles: ['42'] },
    });
    // A member by name, once, and only real Discord ids.
    expect(body(null, ['777', '777', '@everyone'])).toEqual({
      content: '<@777>',
      embeds: [],
      allowed_mentions: { parse: [], users: ['777'] },
    });
    // A message with pings of both levels mentions both sets, each once.
    expect(unionMentions([set(true, false, ['42']), set(false, false, ['42', '43'])])).toEqual(
      set(true, false, ['42', '43']),
    );
  });

  it('posts a ping as one embed with only its details that are set, in order', () => {
    const v = view([system(31000001, { customName: 'Whatever Bay' })]);
    const at = Date.UTC(2026, 11, 8, 18, 40);
    const ping = (over: Record<string, unknown>) =>
      notificationNote(
        v,
        {
          id: 'n1',
          mapId: 'm1',
          kind: 'alert',
          severity: 'danger',
          title: 'Hostiles in Amamake',
          body: 'Dock up or stay aligned.',
          url: null,
          author: 'Ayla Vex',
          level: 'strategic',
          solarSystemId: 30002537,
          createdAt: at,
          ...over,
        } as never,
        at,
      );
    const strategic = ping({
      fields: {
        fc: 'Kael Morrow',
        formup: 31000001,
        comms: 'Op 1 https://discord.gg/op1',
        doctrine: 'Ferox fleet',
      },
    });
    expect(strategic).toMatchObject({ kind: 'strategic', urgent: true, key: 'notification:n1' });
    expect(strategic.embed).toEqual({
      author: { name: 'Home chain', url: 'https://beacon.example/m/home-chain' },
      title: 'Strategic: Hostiles in Amamake',
      description: 'Dock up or stay aligned.',
      url: 'https://beacon.example/m/home-chain?system=31000001',
      color: COLORS.critical,
      fields: [
        {
          name: 'Formup',
          value: '[J100001 «Whatever Bay» (C3)](https://beacon.example/m/home-chain?system=31000001)',
          inline: true,
        },
        { name: 'FC', value: 'Kael Morrow', inline: true },
        { name: 'Comms', value: '[Op 1](https://discord.gg/op1)', inline: true },
        { name: 'Doctrine', value: 'Ferox fleet', inline: true },
      ],
      footer: { text: 'Sent by Ayla Vex · 18:40 EVE' },
    });

    // Peacetime, only some details: the others are left out, and no "Strategic".
    const peacetime = ping({
      level: 'peacetime',
      severity: 'info',
      title: 'Rolling the static',
      fields: { doctrine: 'Gila', fc: 'Kael' },
    });
    expect(peacetime).toMatchObject({ kind: 'peacetime', urgent: false });
    expect(peacetime.embed.title).toBe('Rolling the static');
    expect(peacetime.embed.color).toBe(COLORS.connection);
    expect(peacetime.embed.fields!.map((x) => x.name)).toEqual(['FC', 'Doctrine']);
    expect(peacetime.embed.url).toBe('https://beacon.example/m/home-chain?system=30002537');

    // No details, no fields; an alert without a level is peacetime; the server's has no sender.
    const plain = ping({ level: null, author: null, severity: 'info', createdAt: at - 86_400_000 });
    expect(plain.kind).toBe('peacetime');
    expect(plain.embed).not.toHaveProperty('fields');
    expect(plain.embed.footer).toEqual({ text: '2026-12-07 18:40 EVE' });
  });

  it('links only https comms, as masked links', () => {
    expect(commsValue('https://discord.gg/fleet/')).toBe('[discord.gg/fleet](https://discord.gg/fleet/)');
    expect(commsValue('Op 1 https://discord.gg/x')).toBe('[Op 1](https://discord.gg/x)');
    expect(commsValue('Mumble channel 3')).toBe('Mumble channel 3');
    expect(commsValue('[x] https://a.example/(y)')).toBe('[x](https://a.example/%28y%29)');
    expect(commsValue('https://a.example https://b.example')).toBe(
      '[a.example](https://a.example) · [b.example](https://b.example)',
    );
  });

  it("never mentions anyone a ping's own text names", () => {
    const v = view([]);
    const note = notificationNote(
      v,
      {
        id: 'n2',
        mapId: 'm1',
        kind: 'alert',
        severity: 'danger',
        title: '@everyone form up <@&42>',
        body: '@here <@&43> <@777> now',
        url: null,
        author: '@everyone',
        level: 'strategic',
        fields: { fc: '<@&44>', comms: '@everyone https://discord.gg/x', doctrine: '@here' },
        createdAt: 0,
      } as never,
      0,
    );
    // Nothing chosen: nothing mentioned, whatever the text says.
    const quiet = messageBody({ embeds: [note.embed], mention: null }, null);
    expect(quiet).not.toHaveProperty('content');
    expect(quiet.allowed_mentions).toEqual({ parse: [] });
    // One role chosen: that role alone, never @everyone or the roles in the text.
    const loud = messageBody(
      { embeds: [note.embed], mention: { here: false, everyone: false, roles: ['50'] } },
      null,
    );
    expect(loud.content).toBe('<@&50>');
    expect(loud.allowed_mentions).toEqual({ parse: [], roles: ['50'] });
  });
});

describe('settings', () => {
  it('checks updates by hand', () => {
    expect(() => parseUpdate({ target: { kind: 'webhook', url: 'https://example.com/x' } })).toThrow(
      /webhook URL/,
    );
    expect(() => parseUpdate({ mention: { kind: 'role', roleId: null, kinds: [] } })).toThrow(/role/);
    expect(() =>
      parseUpdate({ mentions: { strategic: { here: true, everyone: false, roles: ['x'] } } }),
    ).toThrow(/roles/);
    expect(() =>
      parseUpdate({
        mentions: {
          strategic: { here: false, everyone: false, roles: Array.from({ length: 11 }, (_, i) => `${i}`) },
        },
      }),
    ).toThrow(/At most 10/);
    expect(
      parseUpdate({ mentions: { strategic: { here: true, everyone: false, roles: ['42', '42'] } } }),
    ).toEqual({
      mentions: {
        strategic: { here: true, everyone: false, roles: ['42'] },
        peacetime: { here: false, everyone: false, roles: [] },
      },
    });
    // A page from before levels: its one mention is the strategic set.
    expect(parseUpdate({ mention: { kind: 'role', roleId: '42', kinds: ['pings'] } })).toEqual({
      mentions: {
        strategic: { here: false, everyone: false, roles: ['42'] },
        peacetime: { here: false, everyone: false, roles: [] },
      },
    });
    expect(() =>
      parseUpdate({ quietHours: { enabled: true, start: '23:00', end: '07:00', timeZone: 'Mars/Olympus' } }),
    ).toThrow(/time zone/);
    expect(parseUpdate({ enabled: false, target: null })).toEqual({ enabled: false, target: null });
  });

  it('starts a new channel with the pings only', () => {
    expect(withDefaults(null)).toBe(DEFAULT_SETTINGS);
    const on = Object.entries(DEFAULT_SETTINGS.kinds)
      .filter(([, v]) => v)
      .map(([k]) => k);
    expect(on.sort()).toEqual(['peacetime', 'strategic']);
    expect(DEFAULT_SETTINGS.mentions).toEqual({
      strategic: { here: false, everyone: false, roles: [] },
      peacetime: { here: false, everyone: false, roles: [] },
    });
  });

  it('reads settings saved before ping levels: rally pings become the ping switches', () => {
    // As discord-notify 2.2 saved them (main): rally pings off, a role for pings.
    const saved = {
      enabled: false,
      kinds: {
        connections: true,
        eol: true,
        danger: true,
        kills: false,
        pings: false,
        wayHome: true,
        arrivals: false,
        routeWatches: true,
      },
      mention: { kind: 'role' as const, roleId: '42', kinds: ['pings' as const, 'eol' as const] },
      quietHours: { enabled: true, start: '23:00', end: '07:00', timeZone: 'Europe/Warsaw' },
    };
    const read = withDefaults(saved as never);
    expect(read.enabled).toBe(false);
    expect(read.kinds).toMatchObject({
      strategic: false,
      peacetime: false,
      connections: true,
      eol: true,
      wayHome: true,
      structures: false,
      routes: false,
    });
    expect(read.mentions).toEqual({
      strategic: { here: false, everyone: false, roles: ['42'] },
      peacetime: { here: false, everyone: false, roles: [] },
    });
    expect(read).not.toHaveProperty('mention');
    expect(read.quietHours.timeZone).toBe('Europe/Warsaw');

    // Rally pings on and @here for them: both levels on, @here for strategic only.
    const here = withDefaults({
      ...saved,
      kinds: { ...saved.kinds, pings: true },
      mention: { kind: 'here', roleId: null, kinds: ['pings'] },
    } as never);
    expect([here.kinds.strategic, here.kinds.peacetime]).toEqual([true, true]);
    expect(here.mentions.strategic).toEqual({ here: true, everyone: false, roles: [] });
    // A mention only for other kinds is not a ping mention; branch settings with only `alerts`.
    expect(
      withDefaults({ ...saved, mention: { kind: 'here', roleId: null, kinds: ['eol'] } } as never).mentions
        .strategic,
    ).toEqual({ here: false, everyone: false, roles: [] });
    expect(withDefaults({ ...saved, kinds: { alerts: true } } as never).kinds.strategic).toBe(true);
    // Once saved with levels, those win.
    expect(
      withDefaults({ ...saved, kinds: { ...saved.kinds, strategic: true } } as never).kinds,
    ).toMatchObject({
      strategic: true,
      peacetime: false,
    });
  });

  it('knows quiet hours over midnight, in the chosen time zone', () => {
    const quiet = { enabled: true, start: '23:00', end: '07:00', timeZone: 'UTC' };
    expect(inQuietHours(quiet, Date.UTC(2026, 9, 12, 23, 30))).toBe(true);
    expect(inQuietHours(quiet, Date.UTC(2026, 9, 12, 6, 59))).toBe(true);
    expect(inQuietHours(quiet, Date.UTC(2026, 9, 12, 12, 0))).toBe(false);
    // 23:30 in Warsaw (summer time, UTC+2) is 21:30 UTC.
    expect(inQuietHours({ ...quiet, timeZone: 'Europe/Warsaw' }, Date.UTC(2026, 6, 12, 21, 30))).toBe(true);
    expect(inQuietHours({ ...quiet, enabled: false }, Date.UTC(2026, 9, 12, 23, 30))).toBe(false);
  });
});
