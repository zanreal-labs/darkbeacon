import { describe, expect, it } from 'vitest';
import {
  isPinnedPing,
  orderNotifications,
  renderAlertPreset,
  SaveAlertPresetRequest,
  SendAlertRequest,
  STRATEGIC_PIN_MS,
} from './notifications.js';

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
