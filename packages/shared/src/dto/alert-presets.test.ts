import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ALERT_PRESETS,
  eveTime,
  isPinnedPing,
  isMapFc,
  mayPing,
  orderNotifications,
  pingFieldRows,
  pingRefusal,
  pingRoleFor,
  PingFields,
  renderAlertPreset,
  SaveAlertPresetRequest,
  SendAlertRequest,
  STRATEGIC_PIN_MS,
} from './notifications.js';
import { MapSettings } from './mapping.js';

const preset = (
  title: string,
  message = '',
  requiresSystem = true,
  level: 'strategic' | 'peacetime' = 'peacetime',
) => ({
  title,
  message,
  level,
  requiresSystem,
});
const J130256 = { solarSystemId: 31000399, name: 'J130256' };

describe('ping preset templates', () => {
  it('puts the real system name where {system} stands, and names the system it is about', () => {
    expect(
      renderAlertPreset(preset('Hostiles in {system}', 'Dock up or warp out of {system}.'), J130256),
    ).toEqual({
      title: 'Hostiles in J130256',
      body: 'Dock up or warp out of J130256.',
      severity: 'info',
      level: 'peacetime',
      solarSystemId: 31000399,
    });
  });

  it("sends at the preset's own level unless the sender picks another, strategic as urgent", () => {
    const strategic = preset('Hostiles in {system}', '', true, 'strategic');
    expect(renderAlertPreset(strategic, J130256)).toMatchObject({ level: 'strategic', severity: 'danger' });
    expect(renderAlertPreset(strategic, J130256, 'peacetime')).toMatchObject({
      level: 'peacetime',
      severity: 'info',
    });
  });

  it('adds the system after the title when a preset needs one and names it nowhere', () => {
    const amamake = { solarSystemId: 30002537, name: 'Amamake' };
    expect(renderAlertPreset(preset('Form up', 'Bring logi'), amamake).title).toBe('Form up: Amamake');
    // Not needed: nothing is added, and no system is named.
    expect(renderAlertPreset(preset('Form up', '', false), amamake)).toMatchObject({
      title: 'Form up',
      solarSystemId: null,
    });
  });

  it('drops {system} cleanly when there is none', () => {
    expect(renderAlertPreset(preset('Hostiles in {system}, dock up', '', false), null)).toMatchObject({
      title: 'Hostiles in, dock up',
    });
    expect(renderAlertPreset(preset('Ping {system} now'), null).title).toBe('Ping now');
  });

  it('stays within the alert limits', () => {
    const long = renderAlertPreset(preset('x'.repeat(60) + ' {system}', 'y'.repeat(400)), {
      solarSystemId: 1,
      name: 'Z'.repeat(40),
    });
    expect(long.title.length).toBeLessThanOrEqual(80);
    expect(long.body.length).toBeLessThanOrEqual(500);
  });

  it('checks a preset when it is saved, peacetime unless said', () => {
    expect(SaveAlertPresetRequest.parse({ title: ' Form up ' })).toEqual({
      title: 'Form up',
      message: '',
      level: 'peacetime',
      requiresSystem: false,
    });
    expect(SaveAlertPresetRequest.safeParse({ title: '' }).success).toBe(false);
    expect(SaveAlertPresetRequest.safeParse({ title: 'x'.repeat(61) }).success).toBe(false);
    expect(SendAlertRequest.parse({ title: 'x' }).level).toBe('peacetime');
  });
});

describe('strategic pings in the bell', () => {
  const NOW = 10 * STRATEGIC_PIN_MS;
  const n = (
    id: string,
    ago: number,
    kind: 'alert' | 'structure',
    level: 'strategic' | 'peacetime' | null,
  ) => ({
    id,
    kind,
    level,
    createdAt: NOW - ago,
  });

  it('pins a strategic ping for five minutes, above anything newer', () => {
    const ping = n('ping', 4 * 60_000, 'alert', 'strategic');
    const list = [
      n('fuel', 1000, 'structure', null),
      n('chat', 2000, 'alert', 'peacetime'),
      ping,
      n('old', 60 * 60_000, 'alert', 'strategic'),
    ];
    expect(orderNotifications(list, NOW).map((x) => x.id)).toEqual(['ping', 'fuel', 'chat', 'old']);
    expect(isPinnedPing(ping, NOW)).toBe(true);
    // Five minutes on it falls back into its place by time.
    expect(isPinnedPing(ping, NOW + 60_001)).toBe(false);
    expect(orderNotifications(list, NOW + 60_001).map((x) => x.id)).toEqual(['fuel', 'chat', 'ping', 'old']);
  });

  it('never pins a peacetime ping or what the server raised', () => {
    expect(isPinnedPing(n('a', 0, 'alert', 'peacetime'), NOW)).toBe(false);
    expect(isPinnedPing(n('b', 0, 'structure', null), NOW)).toBe(false);
  });
});

describe('ping details', () => {
  it('are all optional: a ping with only a message is valid, and empty details are dropped', () => {
    expect(SendAlertRequest.parse({ title: 'Hostiles' })).not.toHaveProperty('fields');
    expect(
      SendAlertRequest.parse({ title: 'Form up', fields: { fc: ' ', comms: '', doctrine: '  Harpy fleet ' } })
        .fields,
    ).toEqual({ doctrine: 'Harpy fleet' });
  });

  it('take Comms as text, an https link or both, and refuse any other link', () => {
    const comms = (value: string) => PingFields.safeParse({ comms: value }).success;
    expect(comms('Op 1')).toBe(true);
    expect(comms('https://gnf.lt/dYehZh9.html')).toBe(true);
    expect(comms('Op 1 https://gnf.lt/dYehZh9.html')).toBe(true);
    expect(comms('Op 1 http://gnf.lt/dYehZh9.html')).toBe(false);
    expect(comms('mumble://voice.example:64738')).toBe(false);
    expect(comms('HTTPS://gnf.lt/x')).toBe(false);
  });

  it('keep within their limits, and Formup is a system id', () => {
    expect(PingFields.safeParse({ fc: 'x'.repeat(41) }).success).toBe(false);
    expect(PingFields.safeParse({ doctrine: 'x'.repeat(121) }).success).toBe(false);
    expect(PingFields.safeParse({ comms: 'x'.repeat(201) }).success).toBe(false);
    expect(PingFields.safeParse({ formup: 'J130256' }).success).toBe(false);
    expect(PingFields.parse({ formup: 31000399 })).toEqual({ formup: 31000399 });
  });

  it('come from a preset with it, editable before the ping goes', () => {
    const formUp = {
      ...DEFAULT_ALERT_PRESETS[1]!,
      level: 'strategic' as const,
      fields: { comms: 'Op 1 https://gnf.lt/x', doctrine: 'Harpy fleet' },
    };
    expect(SaveAlertPresetRequest.parse(formUp).fields).toEqual(formUp.fields);
    expect(renderAlertPreset(formUp, J130256)).toMatchObject({
      title: 'Form up in J130256',
      level: 'strategic',
      fields: { comms: 'Op 1 https://gnf.lt/x', doctrine: 'Harpy fleet' },
    });
    expect(renderAlertPreset(preset('Hostiles'), null)).not.toHaveProperty('fields');
  });

  it('show only what is set, in a fixed order, the level never among them', () => {
    const name = (id: number) => (id === 31000399 ? 'J130256' : null);
    expect(pingFieldRows(undefined, name)).toEqual([]);
    expect(pingFieldRows({}, name)).toEqual([]);
    expect(
      pingFieldRows({ doctrine: 'Harpy fleet', formup: 31000399, fc: 'Sonreir', comms: 'Op 1' }, name).map(
        (r) => [r.label, r.value],
      ),
    ).toEqual([
      ['FC', 'Sonreir'],
      ['Formup', 'J130256'],
      ['Comms', 'Op 1'],
      ['Doctrine', 'Harpy fleet'],
    ]);
    expect(pingFieldRows({ doctrine: 'Harpy fleet' }, name).map((r) => r.label)).toEqual(['Doctrine']);
  });

  it('are signed in EVE time', () => {
    const at = Date.UTC(2026, 11, 8, 13, 1, 39);
    expect(eveTime(at, at + 60_000)).toBe('13:01');
    expect(eveTime(at, Date.UTC(2026, 11, 9, 1))).toBe('2026-12-08 13:01');
  });
});

describe('who may ping a map', () => {
  it('is every member unless its admins chose managers or admins, stricter for strategic if they like', () => {
    expect(pingRoleFor(undefined)).toBe('member');
    expect(mayPing('viewer', undefined)).toBe(false);
    expect(mayPing('member', undefined, 'strategic')).toBe(true);
    const managers = { send: 'manager' as const };
    expect(mayPing('member', managers)).toBe(false);
    expect(mayPing('manager', managers, 'strategic')).toBe(true);
    const strict = { send: 'member' as const, strategic: 'admin' as const };
    expect(mayPing('member', strict)).toBe(true);
    expect(mayPing('manager', strict, 'strategic')).toBe(false);
    expect(mayPing('admin', strict, 'strategic')).toBe(true);
    // A strategic role below the ping role changes nothing.
    expect(pingRoleFor({ send: 'admin', strategic: 'member' }, 'strategic')).toBe('admin');
    expect(mayPing('blocked', undefined)).toBe(false);
    expect(pingRefusal(strict, 'strategic')).toBe('Only admins may send strategic pings on this map');
  });

  it("lets the map's FCs ping whatever the choice but admins only, and FCs and admins alone when chosen", () => {
    const fcs = { send: 'fc' as const };
    expect(mayPing('member', fcs)).toBe(false);
    expect(mayPing('manager', fcs)).toBe(false);
    expect(mayPing('admin', fcs)).toBe(true);
    expect(mayPing('member', fcs, 'strategic', true)).toBe(true);
    // An FC below the threshold still pings, but only from member up: never a viewer or someone blocked.
    expect(mayPing('member', { send: 'manager' }, 'peacetime', true)).toBe(true);
    expect(mayPing('viewer', { send: 'manager' }, 'peacetime', true)).toBe(false);
    expect(mayPing('viewer', undefined, 'peacetime', true)).toBe(false);
    expect(mayPing('viewer', undefined, 'strategic', true)).toBe(false);
    expect(mayPing('blocked', undefined, 'peacetime', true)).toBe(false);
    expect(mayPing('member', { send: 'admin' }, 'peacetime', true)).toBe(false);
    expect(pingRefusal(fcs)).toBe('Only FCs and admins may ping this map');
    expect(pingRoleFor({ send: 'manager', strategic: 'fc' }, 'strategic')).toBe('fc');
    expect(
      isMapFc([{ subjectKind: 'character', subjectId: '2112' }], { accountId: 'a1', characterIds: [2112] }),
    ).toBe(true);
    expect(
      isMapFc([{ subjectKind: 'account', subjectId: 'a1' }], { accountId: 'a2', characterIds: [] }),
    ).toBe(false);
  });

  it('is a map setting that only takes roles from member up', () => {
    expect(MapSettings.parse({ pings: { send: 'manager' } }).pings).toEqual({ send: 'manager' });
    expect(MapSettings.safeParse({ pings: { send: 'viewer' } }).success).toBe(false);
    expect(MapSettings.parse({}).pings).toBeUndefined();
  });
});
