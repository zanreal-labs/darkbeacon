import { describe, expect, it } from 'vitest';
import { STRATEGIC_PIN_MS, type NotificationDto } from '@darkbeacon/shared';
import { nextCollapse, openPings } from './pings';

const NOW = 100 * STRATEGIC_PIN_MS;
const ping = (id: string, ago: number, over: Partial<NotificationDto> = {}): NotificationDto => ({
  id,
  mapId: 'm1',
  mapName: 'Home chain',
  kind: 'alert',
  severity: 'danger',
  title: id,
  body: '',
  url: null,
  author: 'Ayla Vex',
  level: 'strategic',
  createdAt: NOW - ago,
  unread: true,
  ...over,
});

describe('strategic pings on the map', () => {
  const list = [
    ping('a', 60_000),
    ping('b', 10_000),
    ping('c', 30_000),
    ping('d', 20_000),
    ping('quiet', 1_000, { level: 'peacetime' }),
    ping('other map', 1_000, { mapId: 'm2' }),
    ping('stale', STRATEGIC_PIN_MS + 1),
  ];

  it('open newest first, three at most, the rest counted; peacetime and other maps never', () => {
    const { shown, more } = openPings(list, 'm1', NOW);
    expect(shown.map((p) => p.id)).toEqual(['b', 'd', 'c']);
    expect(more).toBe(1);
  });

  it('close by themselves once their five minutes are up', () => {
    expect(nextCollapse(openPings(list, 'm1', NOW).shown)).toBe(NOW - 30_000 + STRATEGIC_PIN_MS);
    const later = openPings(list, 'm1', NOW + STRATEGIC_PIN_MS - 15_000);
    expect(later.shown.map((p) => p.id)).toEqual(['b']);
    expect(openPings(list, 'm1', NOW + STRATEGIC_PIN_MS).shown).toEqual([]);
    expect(nextCollapse([])).toBeNull();
  });
});
