import { describe, expect, it } from 'vitest';
import { STRATEGIC_PIN_MS, type NotificationDto } from '@darkbeacon/shared';
import { dismissPing, nextCollapse, openPings, readDismissed } from './pings';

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

class MemoryStorage {
  data = new Map<string, string>();
  getItem(key: string) {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.data.set(key, value);
  }
}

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
    const { shown, more } = openPings(list, 'm1', new Set(), NOW);
    expect(shown.map((p) => p.id)).toEqual(['b', 'd', 'c']);
    expect(more).toBe(1);
  });

  it('close by themselves once their five minutes are up', () => {
    expect(nextCollapse(openPings(list, 'm1', new Set(), NOW).shown)).toBe(NOW - 30_000 + STRATEGIC_PIN_MS);
    const later = openPings(list, 'm1', new Set(), NOW + STRATEGIC_PIN_MS - 15_000);
    expect(later.shown.map((p) => p.id)).toEqual(['b']);
    expect(openPings(list, 'm1', new Set(), NOW + STRATEGIC_PIN_MS).shown).toEqual([]);
    expect(nextCollapse([])).toBeNull();
  });

  it('stay closed once a player closes them, also after a reload', () => {
    const storage = new MemoryStorage();
    dismissPing('b', NOW, storage);
    // A reload reads them back from the browser.
    const dismissed = readDismissed(storage);
    expect([...dismissed]).toEqual(['b']);
    expect(openPings(list, 'm1', dismissed, NOW).shown.map((p) => p.id)).toEqual(['d', 'c', 'a']);
    // Old closings are forgotten as new ones come.
    dismissPing('d', NOW + 3 * STRATEGIC_PIN_MS, storage);
    expect([...readDismissed(storage)]).toEqual(['d']);
    expect(readDismissed(null).size).toBe(0);
  });
});
