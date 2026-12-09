import { afterEach, describe, expect, it, vi } from 'vitest';
import { mapPopups } from './mapPopups';

afterEach(() => {
  mapPopups.setMenu(false);
  mapPopups.clear();
  vi.useRealTimers();
});

describe('mapPopups', () => {
  it('keeps one popup open: opening one closes the other', () => {
    mapPopups.open('node');
    mapPopups.open('kills');
    expect(mapPopups.current()?.key).toBe('kills');
    // Closing one that is not open leaves the open one alone.
    mapPopups.close('node');
    expect(mapPopups.current()?.key).toBe('kills');
    mapPopups.close('kills');
    expect(mapPopups.current()).toBeNull();
  });

  it('closes what is open when a context menu opens, and opens nothing until it closes', () => {
    vi.useFakeTimers();
    mapPopups.open('edge:c1');
    mapPopups.openLater('node', 400);
    mapPopups.setMenu(true);
    expect(mapPopups.current()).toBeNull();
    // Hovering something else while the menu is open: no card, now or after the delay.
    mapPopups.open('edge:c2');
    mapPopups.openLater('kills', 400);
    vi.advanceTimersByTime(400);
    expect(mapPopups.current()).toBeNull();
    // Closed: hover cards open again.
    mapPopups.setMenu(false);
    mapPopups.open('edge:c2');
    expect(mapPopups.current()?.key).toBe('edge:c2');
  });

  it('opens after the hover delay only while the pointer stays, and a pan or a drag closes everything', () => {
    vi.useFakeTimers();
    mapPopups.openLater('peek:1', 400, { solarSystemId: 1 });
    vi.advanceTimersByTime(200);
    // The pointer left before the delay: nothing opens.
    mapPopups.close('peek:1');
    vi.advanceTimersByTime(400);
    expect(mapPopups.current()).toBeNull();
    mapPopups.openLater('peek:1', 400, { solarSystemId: 1 });
    vi.advanceTimersByTime(400);
    expect(mapPopups.current()).toEqual({ key: 'peek:1', payload: { solarSystemId: 1 } });
    // Leaving with a linger, then coming back onto it: it stays.
    mapPopups.close('peek:1', 300);
    mapPopups.open('peek:1', { solarSystemId: 1 });
    vi.advanceTimersByTime(400);
    expect(mapPopups.current()?.key).toBe('peek:1');
    mapPopups.openLater('kills', 400);
    mapPopups.clear();
    vi.advanceTimersByTime(400);
    expect(mapPopups.current()).toBeNull();
  });
});
