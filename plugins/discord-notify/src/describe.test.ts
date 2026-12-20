import { describe, expect, it } from 'vitest';
import type { ConnectionDto, MapSystemDto, UniverseSystemDto } from '@darkbeacon/plugin-sdk';
import { builtInThemes, contrastRatio } from '@darkbeacon/theme-sdk';
import { messageBody } from './deliver.js';
import {
  COLORS,
  commsValue,
  connectionAdded,
  connectionChanged,
  killInChain,
  notificationNote,
  plainText,
  securityLabel,
  systemMarkedHostile,
  wayHomeKey,
  nearHubs,
  wayHomeNote,
  type MapView,
} from './describe.js';
import { DEFAULT_SETTINGS, inQuietHours, parseUpdate, readSettings, unionMentions } from './settings.js';

const UNIVERSE: Record<number, Partial<UniverseSystemDto>> = {
  31000001: { name: 'J100001', whClass: 3 },
  31000002: { name: 'J100002', whClass: 5 },
  31000003: { name: 'J164751', whClass: 2, security: -1, regionName: 'C-R00014' },
  30002537: { name: 'Amamake', whClass: 8, security: 0.4, regionName: 'Heimatar' },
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

const view = (systems: MapSystemDto[], connections: MapView['connections'] = []): MapView => ({
  map: {
    id: 'm1',
    slug: 'home-chain',
    name: 'Home chain',
    systemLabels: [
      { id: 'wh1', name: 'WH1', description: '' },
      { id: 'wh2', name: 'WH2', description: '' },
    ],
  },
  systems: new Map(systems.map((s) => [s.solarSystemId, s])),
  connections,
  universe,
  publicUrl: 'https://beacon.example',
});

/** Home "Whatever Bay", WH1 behind it, WH2 behind WH1. */
const chain = () =>
  view(
    [
      system(31000001, { status: 'home', customName: 'Whatever Bay' }),
      system(31000002, { systemLabelIds: ['wh1'] }),
      system(31000003, { systemLabelIds: ['wh2'] }),
    ],
    [connection('a', 31000001, 31000002), connection('b', 31000002, 31000003)],
  );

describe('what notifications say', () => {
  it('calls out a new exit to known space and links the system on the map', () => {
    const note = connectionAdded(
      view([system(31000001), system(30002537)]),
      connection('c', 31000001, 30002537),
      0,
    );
    expect(note.embed).toMatchObject({
      title: 'New exit to Amamake',
      description: 'J100001 now connects to known space.\n\nType: Wormhole\nShips: Up to battleships',
      url: 'https://beacon.example/m/home-chain?system=30002537',
      color: COLORS.exit,
    });
    const inner = connectionAdded(chain(), connection('b', 31000002, 31000003), 0);
    expect(inner.embed.title).toBe('New connection: J100002 (WH1) ↔ J164751 (WH1 > WH2)');
    expect(inner.embed.description).toBe('Type: Wormhole\nShips: Up to battleships');
  });

  it('only reports changes for the worse, once', () => {
    const v = chain();
    const c = connection('c', 31000001, 31000002, { timeStatus: 'eol', bubbled: 'target' });
    expect(connectionChanged(v, null, c, 0).map((n) => n.embed.title)).toEqual([
      'End of life: Whatever Bay (Home) ↔ J100002 (WH1)',
      'Bubbled: Whatever Bay (Home) ↔ J100002 (WH1)',
    ]);
    expect(connectionChanged(v, null, c, 0)[1]!.embed.description).toBe('Bubble on the J100002 (WH1) side.');
    const before = { timeStatus: 'eol', massStatus: 'fresh', dangerous: false, bubbled: 'target' } as const;
    expect(connectionChanged(v, before, { ...c, massStatus: 'critical' }, 0).map((n) => n.kind)).toEqual([
      'eol',
    ]);
    expect(connectionChanged(v, before, c, 0)).toEqual([]);
  });

  it('puts information one line under another, never side by side or split by dots', () => {
    const v = chain();
    const exit = connection('c', 31000003, 30002537);
    const opened = view([...v.systems.values(), system(30002537)], [...v.connections!, exit]);
    const embeds = [
      connectionAdded(opened, exit, 0).embed,
      systemMarkedHostile(v, { ...v.systems.get(31000003)!, description: 'Loki camp' }, 0).embed,
      notificationNote(v, {
        id: 'n9',
        mapId: 'm1',
        kind: 'structure',
        severity: 'danger',
        title: 'Fortizar: Reinforced',
        body: 'Armor timer',
        url: null,
        author: 'Ayla Vex',
        solarSystemId: 31000001,
        createdAt: 0,
      } as never).embed,
    ];
    for (const embed of embeds) expect(embed).not.toHaveProperty('fields');
    expect(JSON.stringify(embeds)).not.toMatch(/[·«»]/);
    expect(embeds.map((e) => e.description)).toEqual([
      'J164751 (WH1 > WH2) now connects to known space.\n\nType: Wormhole\nShips: Up to battleships',
      'Loki camp\n\nKills: [zKillboard](https://zkillboard.com/system/31000003/)',
      'Armor timer\n\nSystem: Whatever Bay (Home)\nFrom: Ayla Vex',
    ]);
    expect(embeds[0]!.title).toBe('New exit to Amamake (WH1 > WH2)');
    expect(embeds[1]!.title).toBe('Hostile: J164751 (WH1 > WH2)');
  });

  it('names places in titles, structures and route alerts as the map does', () => {
    const base = chain();
    const exit = connection('x', 31000002, 30002537);
    const v = view([...base.systems.values(), system(30002537)], [...base.connections!, exit]);
    const raised = (over: Record<string, unknown>) =>
      notificationNote(v, {
        id: 'n',
        mapId: 'm1',
        kind: 'alert',
        severity: 'danger',
        title: '',
        body: '',
        url: null,
        author: null,
        createdAt: 0,
        ...over,
      } as never);

    // A ping's title names its system with the helper, and is not written twice.
    const hostiles = raised({ level: 'strategic', title: 'Hostiles in J164751', solarSystemId: 31000003 });
    expect(hostiles.embed.title).toBe('Hostiles in J164751 (WH1 > WH2)');
    const home = raised({ level: 'peacetime', title: 'Form up in J100001 now', solarSystemId: 31000001 });
    expect(home.embed.title).toBe('Form up in Whatever Bay (Home) now');
    const written = raised({ title: 'Hostiles in J164751 (WH1 > WH2)', solarSystemId: 31000003 });
    expect(written.embed.title).toBe('Hostiles in J164751 (WH1 > WH2)');

    // A structure: what happened to it as the title, the place, and when in Discord's live time.
    const fuel = raised({
      kind: 'structure',
      title: 'Whatever Fab: Fuel for under 7 days',
      body: 'J100001: fuel for 5 days 2 h',
      data: {
        solarSystemId: 31000001,
        structure: 'Whatever Fab',
        trouble: 'Fuel for under 7 days',
        detail: 'Fuel for 5 days 2 h',
        at: 1_800_000_000_000,
        lead: 'Fuel runs out',
        was: null,
      },
    });
    expect(fuel.embed).toMatchObject({
      title: 'Structures in Whatever Bay (Home)',
      fields: [
        {
          name: 'Whatever Fab: Fuel for under 7 days',
          value: 'Fuel runs out <t:1800000000:R> (<t:1800000000:f>)',
        },
      ],
      url: 'https://beacon.example/m/home-chain?system=31000001',
    });
    const refuel = raised({
      kind: 'structure',
      data: {
        solarSystemId: 31000001,
        structure: 'Whatever Fab',
        trouble: 'Refuelled',
        detail: 'Fuel for 29 days 16 h (was 14 days 2 h)',
        at: 1_800_000_000_000,
        lead: 'Fuel runs out',
        was: 1_799_000_000_000,
      },
    });
    expect(refuel.embed.fields![0]!.value).toBe(
      'Was running out <t:1799000000:R>, now <t:1800000000:R> (<t:1800000000:f>)',
    );
    // Kept before live times: the words it came with.
    const old = raised({
      kind: 'structure',
      data: {
        solarSystemId: 31000001,
        structure: 'Whatever Fab',
        trouble: 'Refuelled',
        detail: 'Fuel for 3 h',
      },
    });
    expect(old.embed.fields![0]!.value).toBe('Fuel for 3 h');

    // Every structure that changed in one message: a section each, the place once, the burn rate
    // and the structure's picture.
    const fab = {
      solarSystemId: 31000001,
      structure: 'Whatever Fab',
      trouble: 'Refuelled',
      detail: 'Fuel for 50 days 0 h (was 14 days 0 h)',
      typeId: 35835,
      perHour: 12,
      at: 1_800_000_000_000,
      lead: 'Fuel runs out',
      was: 1_799_000_000_000,
    };
    const bay = {
      ...fab,
      structure: 'Whatever Bay',
      typeId: 35832,
      perHour: 19.5,
      was: null,
      trouble: 'Fuel for under 7 days',
    };
    const both = raised({ kind: 'structure', data: { ...fab, structures: [fab, bay] } });
    expect(both.embed).toMatchObject({
      title: 'Structures in Whatever Bay (Home)',
      thumbnail: { url: 'https://images.evetech.net/types/35835/render?size=128' },
      fields: [
        {
          name: 'Whatever Fab: Refuelled',
          value:
            'Was running out <t:1799000000:R>, now <t:1800000000:R> (<t:1800000000:f>)\nBurns 12 blocks an hour, 288 blocks a day',
        },
        {
          name: 'Whatever Bay: Fuel for under 7 days',
          value:
            'Fuel runs out <t:1800000000:R> (<t:1800000000:f>)\nBurns 19.5 blocks an hour, 468 blocks a day',
        },
      ],
    });

    // A route alert names its exit as the map does.
    const route = raised({
      kind: 'route',
      severity: 'info',
      title: 'Route to Jita: 3 jumps, high-sec only',
      body: '3 jumps from the exit Amamake (0.4).',
      accountId: 'a1',
      data: { exitSystemId: 30002537, destinationSystemId: 30000142, jumps: 3, from: 'chain' },
    });
    expect(route.embed).toMatchObject({
      title: 'Route to Jita: 3 jumps, high-sec only',
      description: '3 jumps from the exit Amamake (WH1).',
    });
    expect(JSON.stringify([hostiles, home, fuel, route])).not.toMatch(/[·«»]/);
  });

  it('posts a kill as KillFeed does, solo or with a fleet', () => {
    const v = chain();
    const who = (id: number, name: string, group: string, ship: [number, string]) => ({
      character: { id, name, ticker: null },
      corporation: { id: id + 1, name: `${group} Corp`, ticker: null },
      alliance: { id: id + 2, name: group, ticker: null },
      ship: { id: ship[0], name: ship[1], ticker: null },
    });
    const time = Date.UTC(2026, 11, 9, 18, 40);
    const solo = killInChain(v, {
      id: 124556781,
      solarSystemId: 31000003,
      time,
      value: 67_300_000,
      npc: false,
      solo: true,
      victim: who(90001, 'Kael Morrow', 'Dziury', [11202, 'Gila']),
      finalBlow: who(90011, 'Vex Arborn', 'Hard Knocks', [12011, 'Ishtar']),
      attackerCount: 1,
      attackers: [],
    });
    expect(solo).toMatchObject({ kind: 'kills', key: 'kill:124556781' });
    expect(solo.embed).toEqual({
      author: {
        name: 'From the map in J164751 (-1.0), C-R00014',
        url: 'https://beacon.example/m/home-chain?system=31000003',
        icon_url: 'https://beacon.example/icons/icon-192.png',
      },
      title: 'Gila destroyed',
      description: [
        '[Kael Morrow](https://zkillboard.com/character/90001/) (**Dziury**) lost their Gila to ' +
          '[Vex Arborn](https://zkillboard.com/character/90011/) (**Hard Knocks**) flying an Ishtar, solo.',
        '',
        '- ZKill Value: 67.3M ISK',
        `- Time: <t:${time / 1000}:f>`,
      ].join('\n'),
      url: 'https://zkillboard.com/kill/124556781/',
      color: COLORS.kill,
      thumbnail: { url: 'https://images.evetech.net/types/11202/render?size=128' },
    });

    // A fleet kill in known space: the others counted, the region named; a victim without an
    // alliance shows the corporation.
    const fleet = killInChain(v, {
      id: 124556802,
      solarSystemId: 30002537,
      time,
      value: 1_640_000_000,
      npc: false,
      solo: false,
      victim: { ...who(90021, 'Mira Tsukada', 'Roam', [29990, 'Loki']), alliance: null },
      finalBlow: who(90031, 'Jonah Reyes', 'Hard Knocks', [22456, 'Sabre']),
      attackerCount: 7,
      attackers: [],
    });
    expect(fleet.embed.author!.name).toBe('From the map in Amamake (0.4), Heimatar');
    expect(fleet.embed.title).toBe('Loki destroyed');
    expect(fleet.embed.description!.split('\n')[0]).toBe(
      '[Mira Tsukada](https://zkillboard.com/character/90021/) (**Roam Corp**) lost their Loki to ' +
        '[Jonah Reyes](https://zkillboard.com/character/90031/) (**Hard Knocks**) flying a Sabre, and 6 others.',
    );
    expect(JSON.stringify([solo.embed, fleet.embed])).not.toMatch(/[·«»]/);
  });

  it('posts every route of the way home that has a connection, nearest first, with its space', () => {
    const v = view([system(31001269, { status: 'home', customName: 'Whatever Bay' })]);
    const trosquesere = { solarSystemId: 30002668, name: 'Trosquesere', security: 0.871457 };
    const vay = { solarSystemId: 30005318, name: 'Vay', security: 0.758522 };
    const tama = { solarSystemId: 30002813, name: 'Tama', security: 0.3 };
    type Space = 'high' | 'low' | 'null';
    const route = (name: string, jumps: number, mouth: typeof vay, spaces: Space[]) => ({
      hub: { solarSystemId: 1, name, security: 0.9, kind: 'map' as const, near: null },
      jumps,
      mouth,
      space: (spaces.length === 1 && spaces[0] === 'high'
        ? 'high'
        : spaces.includes('high')
          ? 'mixed'
          : 'low') as 'high' | 'low' | 'mixed',
      spaces,
      viaEveScout: false,
    });
    const home = { solarSystemId: 31001269, name: 'J164751' };
    const routes = [
      route('Hek', 8, trosquesere, ['high']),
      route('Dodixie', 6, trosquesere, ['high']),
      route('Rens', 9, trosquesere, ['high', 'low']),
      route('Rens', 12, vay, ['high']),
      route('Amarr', 7, vay, ['high', 'low']),
      route('C-J6MT', 9, tama, ['low', 'null']),
      route('Jita', 15, tama, ['high']),
    ];
    const note = wayHomeNote(v, { home, routes }, Date.UTC(2026, 11, 8, 18, 40))!;
    expect(note.kind).toBe('wayHome');
    expect(note.embed).toEqual({
      author: { name: 'Home chain', url: 'https://beacon.example/m/home-chain' },
      title: 'Way home to Whatever Bay',
      url: 'https://beacon.example/m/home-chain?system=31001269',
      color: COLORS.exit,
      // Every route, however far and whichever exit it shares; a hub's low-sec way and its longer
      // high-sec way each on a line of their own.
      fields: [
        { name: 'Dodixie', value: '6J - Trosquesere (HS)' },
        { name: 'Amarr', value: '7J - Vay (HS, LS)' },
        { name: 'Hek', value: '8J - Trosquesere (HS)' },
        { name: 'C-J6MT', value: '9J - Tama (LS, NS)' },
        { name: 'Rens', value: '9J - Trosquesere (HS, LS)' },
        { name: 'Rens', value: '12J - Vay (HS)' },
        { name: 'Jita', value: '15J - Tama (HS)' },
      ],
      timestamp: '2026-12-08T18:40:00.000Z',
    });
    expect(note.embed.fields!.every((f) => !('inline' in f))).toBe(true);
    expect(JSON.stringify(note.embed)).not.toMatch(/[·«»*…]|Beyond|New exit|Mixed|LS\/NS|No hub/);

    // A way home routed before it carried the kinds of space reads its summary.
    const old = { ...route('Rens', 6, vay, ['low']), spaces: undefined, space: 'low' as const };
    expect(wayHomeNote(v, { home, routes: [old] }, 0)!.embed.fields).toEqual([
      { name: 'Rens', value: '6J - Vay (LS, NS)' },
    ]);

    // Every listed jump, exit or space is news; the order the routes come in is not.
    const key = wayHomeKey({ home, routes });
    expect(wayHomeKey({ home, routes: [...routes].reverse() })).toBe(key);
    expect(wayHomeKey({ home, routes: [...routes.slice(0, 6), route('Jita', 14, vay, ['high'])] })).not.toBe(
      key,
    );
    expect(wayHomeKey({ home, routes: routes.slice(0, 6) })).not.toBe(key);
    expect(wayHomeKey({ home, routes: [...routes.slice(0, 6), route('Jita', 15, vay, ['high'])] })).not.toBe(
      key,
    );
    expect(
      wayHomeKey({ home, routes: [...routes.slice(0, 6), route('Jita', 15, tama, ['high', 'low'])] }),
    ).not.toBe(key);

    // New exits make it a connections post and add nothing to it.
    const exits = wayHomeNote(v, { home, routes }, 0, [{ exit: 30002537, inside: 31001269 }])!;
    expect(exits.kind).toBe('connections');
    expect(exits.embed.fields).toEqual(note.embed.fields);
    // Without a home there is nothing to post; without any connection it says so in one line.
    expect(wayHomeNote(v, { home: null, routes: [] }, 0)).toBeNull();
    const none = wayHomeNote(v, { home, routes: [] }, 0)!;
    expect(none.embed).not.toHaveProperty('fields');
    expect(none.embed).toMatchObject({
      title: 'Way home to Whatever Bay',
      description: 'No connection to any hub',
    });
    expect(none.contentKey).not.toBe(key);

    // The hubs within 5 jumps, read back from a message: what decides a new post over an edit.
    expect(nearHubs(note.embed)).toEqual([]);
    expect(
      nearHubs(wayHomeNote(v, { home, routes: [...routes, route('Rens', 4, vay, ['high'])] }, 0)!.embed),
    ).toEqual(['Rens']);
    expect(nearHubs(wayHomeNote(v, { home, routes: [route('Hek', 5, vay, ['high'])] }, 0)!.embed)).toEqual([
      'Hek',
    ]);
    expect(nearHubs(none.embed)).toEqual([]);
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
    // Connections have a grey of their own that reads on Discord's dark and light embeds.
    expect(hex(COLORS.connection)).toBe('#878787');
    for (const embed of ['#2b2d31', '#f2f3f5', '#ffffff']) {
      expect(contrastRatio(hex(COLORS.connection), embed), embed).toBeGreaterThanOrEqual(3);
    }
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

  it('posts a ping as fields one under another, with who sent it and the FC by their portraits', () => {
    const v = view([system(31000001, { status: 'home', customName: 'Whatever Bay' })]);
    const at = Date.UTC(2026, 11, 8, 18, 40);
    const ping = (over: Record<string, unknown>, people = {}) =>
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
        people,
      );
    const strategic = ping(
      {
        fields: {
          fc: 'Kael Morrow',
          formup: 31000001,
          comms: 'Op 1 https://discord.gg/op1',
          doctrine: 'Ferox fleet',
        },
      },
      { authorId: 2112000001, fcId: 2112000002 },
    );
    expect(strategic).toMatchObject({ kind: 'strategic', urgent: true, key: 'notification:n1' });
    expect(strategic.embed).toEqual({
      author: { name: 'Home chain', url: 'https://beacon.example/m/home-chain' },
      title: 'Hostiles in Amamake',
      description: 'Dock up or stay aligned.',
      url: 'https://beacon.example/m/home-chain?system=30002537',
      color: COLORS.critical,
      fields: [
        { name: 'Level', value: 'Strategic' },
        { name: 'Where', value: '[Amamake](https://beacon.example/m/home-chain?system=30002537)' },
        { name: 'FC', value: '[Kael Morrow](https://zkillboard.com/character/2112000002/)' },
        {
          name: 'Formup',
          value: '[Whatever Bay (Home)](https://beacon.example/m/home-chain?system=31000001)',
        },
        { name: 'Comms', value: 'Op 1 [discord.gg/op1](https://discord.gg/op1)' },
        { name: 'Doctrine', value: 'Ferox fleet' },
      ],
      thumbnail: { url: 'https://images.evetech.net/characters/2112000002/portrait?size=128' },
      footer: {
        text: 'Sent by Ayla Vex',
        icon_url: 'https://images.evetech.net/characters/2112000001/portrait?size=64',
      },
      timestamp: '2026-12-08T18:40:00.000Z',
    });
    // Never side by side, never a dot.
    expect(strategic.embed.fields!.every((f) => !('inline' in f))).toBe(true);
    expect(JSON.stringify(strategic.embed)).not.toMatch(/[·«»]/);

    // Peacetime, only some details; no FC: the sender's portrait. Its place is where it is about.
    const peacetime = ping(
      {
        level: 'peacetime',
        severity: 'info',
        title: 'Rolling the static',
        solarSystemId: 31000001,
        fields: { doctrine: 'Gila', formup: 31000001 },
      },
      { authorId: 2112000001 },
    );
    expect(peacetime).toMatchObject({ kind: 'peacetime', urgent: false });
    expect(peacetime.embed.title).toBe('Rolling the static');
    expect(peacetime.embed.color).toBe(COLORS.connection);
    expect(peacetime.embed.fields).toEqual([
      { name: 'Level', value: 'Peacetime' },
      { name: 'Where', value: '[Whatever Bay (Home)](https://beacon.example/m/home-chain?system=31000001)' },
      { name: 'Doctrine', value: 'Gila' },
    ]);
    expect(peacetime.embed.thumbnail).toEqual({
      url: 'https://images.evetech.net/characters/2112000001/portrait?size=128',
    });

    // An FC ESI does not know stays a name; the server's has no sender, only the time.
    const plain = ping({
      level: null,
      author: null,
      severity: 'info',
      createdAt: at - 86_400_000,
      fields: { fc: 'Someone' },
    });
    expect(plain.kind).toBe('peacetime');
    expect(plain.embed.fields).toContainEqual({ name: 'FC', value: 'Someone' });
    expect(plain.embed).not.toHaveProperty('footer');
    expect(plain.embed).not.toHaveProperty('thumbnail');
    expect(plain.embed.timestamp).toBe('2026-12-07T18:40:00.000Z');
  });

  it('links only https comms, each labelled with its own address', () => {
    expect(commsValue('https://discord.gg/fleet/')).toBe('[discord.gg/fleet](https://discord.gg/fleet/)');
    expect(commsValue('Op 1 https://discord.gg/x')).toBe('Op 1 [discord.gg/x](https://discord.gg/x)');
    expect(commsValue('Mumble channel 3')).toBe('Mumble channel 3');
    expect(commsValue('[x] https://a.example/(y)')).toBe('x [a.example/(y)](https://a.example/%28y%29)');
    expect(commsValue('https://a.example https://b.example')).toBe(
      '[a.example](https://a.example), [b.example](https://b.example)',
    );
  });

  it("never mentions anyone a ping's own text names", () => {
    const v = view([]);
    const note = notificationNote(v, {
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
    } as never);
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
    // Settings from before notifications: a page that still sends them is stale.
    expect(() => parseUpdate({ target: { kind: 'channel', guildId: '1', channelId: '2' } })).toThrow(
      /Reload/,
    );
    expect(() => parseUpdate({ kinds: { kills: true } })).toThrow(/Reload/);
    expect(() => parseUpdate({ destinations: [{ guildId: '1', kinds: [] }] })).toThrow(
      /server and a channel/,
    );
    expect(() => parseUpdate({ destinations: [{ kinds: ['kills'] }] })).toThrow(/server and a channel/);
    expect(() => parseUpdate({ destinations: [{ guildId: 'x', channelId: '2', kinds: [] }] })).toThrow(
      /Pick a server/,
    );
    expect(() => parseUpdate({ destinations: [{ guildId: '1', channelId: '2', kinds: ['pings'] }] })).toThrow(
      /kinds/,
    );
    expect(() =>
      parseUpdate({
        destinations: [
          {
            guildId: '1',
            channelId: '2',
            kinds: ['strategic'],
            mentions: { strategic: { here: true, everyone: false, roles: ['x'] } },
          },
        ],
      }),
    ).toThrow(/roles/);
    expect(
      parseUpdate({
        destinations: [{ id: 'd1', guildId: '1', channelId: '2', kinds: ['kills', 'kills', 'strategic'] }],
      }),
    ).toEqual({ destinations: [{ id: 'd1', guildId: '1', channelId: '2', kinds: ['kills', 'strategic'] }] });
    expect(() =>
      parseUpdate({
        quietHours: { enabled: true, start: '23:00', end: '07:00', timeZone: 'Mars/Olympus' },
      }),
    ).toThrow(/time zone/);
    expect(parseUpdate({ enabled: false })).toEqual({ enabled: false });
  });

  it('starts a map with no notification', () => {
    expect(readSettings(null, null, () => null)).toBe(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS.destinations).toEqual([]);
  });

  it("moves production's settings into exactly two notifications, posting still on", () => {
    // As discord-notify 2.4 saved Dziurawce's map: pings to the connected channel with their
    // mentions, kills to a channel of their own; the old `pings` and `alerts` switches too.
    const stored = {
      enabled: true,
      kinds: {
        strategic: true,
        peacetime: true,
        kills: true,
        pings: true,
        alerts: true,
        connections: false,
        eol: false,
        danger: false,
        wayHome: false,
        arrivals: false,
        routeWatches: false,
        structures: false,
        routes: false,
      },
      mentions: {
        strategic: { here: false, everyone: true, roles: [] },
        peacetime: { here: true, everyone: false, roles: [] },
      },
      quietHours: { enabled: false, start: '23:00', end: '07:00', timeZone: 'UTC' },
      channels: { kills: '1516742505746661496' },
    };
    const read = readSettings(
      stored as never,
      {
        target: { kind: 'channel', guildId: '1300000000000000001', channelId: '1516742505746661400' },
        label: '#❗-ping-❗ on Dziurawce',
        boundBy: 'owner',
      },
      (id) => (id === '1516742505746661496' ? '#💣-kille-w-dziurze on Dziurawce' : null),
    );
    expect(read.enabled).toBe(true);
    expect(read.destinations).toEqual([
      {
        id: 'legacy',
        target: { kind: 'channel', guildId: '1300000000000000001', channelId: '1516742505746661400' },
        label: '#❗-ping-❗ on Dziurawce',
        boundBy: 'owner',
        kinds: ['strategic', 'peacetime'],
        mentions: {
          strategic: { here: false, everyone: true, roles: [] },
          peacetime: { here: true, everyone: false, roles: [] },
        },
      },
      {
        id: 'legacy-1516742505746661496',
        target: { kind: 'channel', guildId: '1300000000000000001', channelId: '1516742505746661496' },
        label: '#💣-kille-w-dziurze on Dziurawce',
        boundBy: 'owner',
        kinds: ['kills'],
        mentions: {
          strategic: { here: false, everyone: false, roles: [] },
          peacetime: { here: false, everyone: false, roles: [] },
        },
      },
    ]);
    // Switched off stays off; saved again in the new shape, it reads the same.
    expect(readSettings({ ...stored, enabled: false } as never, null, () => null).enabled).toBe(false);
    expect(readSettings(JSON.parse(JSON.stringify(read)) as never, null, () => null)).toEqual(read);
  });

  it("moves production's settings after the connected channel was dropped: kills alone, mentions kept", () => {
    // Saved at 09:02 by a form from before: no connected channel any more, kills still with its own.
    const stored = {
      enabled: true,
      kinds: { strategic: true, peacetime: true, kills: true, pings: true, alerts: true },
      mentions: {
        strategic: { here: false, everyone: true, roles: [] },
        peacetime: { here: true, everyone: false, roles: [] },
      },
      quietHours: { enabled: false, start: '23:00', end: '07:00', timeZone: 'UTC' },
      channels: { kills: '1516742505746661496' },
    };
    const read = readSettings(
      stored as never,
      { target: null, label: null, boundBy: null, guildId: '1516503434298130592' },
      (id) => (id === '1516742505746661496' ? '#💣-kille-w-dziurze on Dziurawce' : null),
    );
    expect(read.enabled).toBe(true);
    // The pings went to the dropped channel: no notification for them.
    expect(read.destinations).toEqual([
      {
        id: 'legacy-1516742505746661496',
        target: { kind: 'channel', guildId: '1516503434298130592', channelId: '1516742505746661496' },
        label: '#💣-kille-w-dziurze on Dziurawce',
        boundBy: null,
        kinds: ['kills'],
        mentions: {
          strategic: { here: false, everyone: false, roles: [] },
          peacetime: { here: false, everyone: false, roles: [] },
        },
      },
    ]);
    // Who the pings mentioned is kept for the ping notification still to be added.
    expect(read.mentions).toEqual(stored.mentions);
    // Without the server known, nothing can be posted: no notification.
    expect(
      readSettings(stored as never, { target: null, label: null, boundBy: null }, () => null).destinations,
    ).toEqual([]);
  });

  it('reads settings saved before ping levels: rally pings become the ping kinds', () => {
    // As discord-notify 2.2 saved them: rally pings off, a role for pings, a webhook.
    const saved = {
      enabled: false,
      kinds: { connections: true, eol: true, pings: false, wayHome: true, routeWatches: true },
      mention: { kind: 'role' as const, roleId: '42', kinds: ['pings' as const, 'eol' as const] },
      quietHours: { enabled: true, start: '23:00', end: '07:00', timeZone: 'Europe/Warsaw' },
    };
    const hook = {
      target: { kind: 'webhook' as const, sealed: 'sealed:x' },
      label: 'Webhook “Alerts”',
      boundBy: null,
    };
    const read = readSettings(saved as never, hook, () => null);
    expect(read.enabled).toBe(false);
    expect(read.quietHours.timeZone).toBe('Europe/Warsaw');
    expect(read.destinations).toHaveLength(1);
    // EOL is set per connection now: a saved EOL switch is dropped.
    expect(read.destinations[0]).toMatchObject({
      kinds: ['wayHome', 'connections'],
      label: 'Webhook “Alerts”',
    });
    // Rally pings on and a role for them: both ping kinds, the role for strategic only.
    const pings = readSettings(
      { ...saved, kinds: { ...saved.kinds, pings: true } } as never,
      hook,
      () => null,
    );
    expect(pings.destinations[0]!.kinds.slice(0, 2)).toEqual(['strategic', 'peacetime']);
    expect(pings.destinations[0]!.mentions.strategic).toEqual({
      here: false,
      everyone: false,
      roles: ['42'],
    });
    // Never connected: no notification, nothing else lost.
    expect(readSettings(saved as never, null, () => null).destinations).toEqual([]);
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

describe('link spoofing in what people write', () => {
  const v = view([]);
  const alert = (over: Record<string, unknown>) =>
    notificationNote(v, {
      id: 'n3',
      mapId: 'm1',
      kind: 'alert',
      severity: 'danger',
      title: 'Form up',
      body: 'Form up',
      url: null,
      author: 'Ayla Vex',
      level: 'strategic',
      createdAt: 0,
      ...over,
    } as never);
  /** Every masked link Discord would render in a description or a field. */
  const maskedLinks = (text: string) =>
    [...text.matchAll(/(?<!\\)\[((?:[^\]\\]|\\.)*)\]\((<?https?:[^)]*)\)/g)].map((m) => [m[1], m[2]]);

  it('shows a masked link someone typed as text, and keeps plain links clickable', () => {
    const note = alert({
      body: 'Read [Darkbeacon Official](https://evil.example/login) or https://discord.gg/x',
      fields: {
        fc: '[CCP Falcon](https://evil.example)',
        doctrine: '\\[Ferox](https://evil.example)',
        comms: '[Alliance comms](<https://evil.example>)',
      },
    });
    const embed = note.embed;
    expect(embed.description).toBe(
      'Read \\[Darkbeacon Official\\](https://evil.example/login) or https://discord.gg/x',
    );
    expect(maskedLinks(embed.description!)).toEqual([]);
    for (const f of embed.fields!.filter((f) => ['FC', 'Doctrine', 'Comms'].includes(f.name)))
      for (const [label, target] of maskedLinks(f.value)) {
        // Only links this plugin writes, labelled with where they go.
        expect(target, f.name).not.toContain('<');
        expect(new URL(target!).host, f.name).toBe(label!.split('/')[0]);
      }
    expect(embed.fields).toContainEqual({ name: 'FC', value: '\\[CCP Falcon\\](https://evil.example)' });
    // An escape typed before the bracket does not undo the plugin's own.
    expect(embed.fields).toContainEqual({ name: 'Doctrine', value: '\\\\\\[Ferox\\](https://evil.example)' });
    expect(embed.fields).toContainEqual({
      name: 'Comms',
      value: '\\[Alliance comms\\](<https://evil.example>)',
    });
  });

  it('never labels a comms link with the text around it, nor with a name before an @', () => {
    expect(commsValue('Official Darkbeacon comms https://evil.example/x')).toBe(
      'Official Darkbeacon comms [evil.example/x](https://evil.example/x)',
    );
    expect(commsValue('https://discord.gg@evil.example/')).toBe(
      '[evil.example](https://discord.gg@evil.example/)',
    );
  });

  it('drops bidirectional controls that would make an address read as another', () => {
    const note = alert({ body: 'Go to https://\u202Eelpmaxe.live\u202C now' });
    expect(note.embed.description).toBe('Go to https://elpmaxe.live now');
    expect(plainText('a\u2066b\u2069c')).toBe('abc');
  });

  it('escapes the notes and labels of systems and structures too', () => {
    const hostile = systemMarkedHostile(
      v,
      { solarSystemId: 31000001, description: '[zKillboard](https://evil.example)' } as never,
      0,
    );
    expect(maskedLinks(hostile.embed.description!)).toEqual([
      ['zKillboard', `https://zkillboard.com/system/${31000001}/`],
    ]);
    const structure = notificationNote(v, {
      id: 'n4',
      mapId: 'm1',
      kind: 'structure',
      severity: 'danger',
      title: 'Structure',
      body: null,
      url: null,
      author: null,
      createdAt: 0,
      data: {
        solarSystemId: 31000001,
        trouble: 'Under attack',
        structure: '[Free ISK](https://evil.example)',
        detail: null,
      },
    } as never);
    expect(maskedLinks(structure.embed.fields!.map((f) => `${f.name}\n${f.value}`).join('\n'))).toEqual([]);
  });

  it('stays within what Discord takes, counting the escapes', () => {
    const body = alert({ body: '['.repeat(5000) }).embed.description!;
    expect(body.length).toBe(4000);
    expect(body).toBe('\\['.repeat(2000));
    expect(plainText('a[b', 2)).toBe('a');
  });
});
