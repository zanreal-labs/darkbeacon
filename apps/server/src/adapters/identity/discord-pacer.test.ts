import { describe, expect, it } from 'vitest';
import { DiscordPacer } from './discord-pacer.js';

describe('DiscordPacer', () => {
  it('caps messages per channel, per server and overall', () => {
    let now = 0;
    const pacer = new DiscordPacer(() => now, {
      globalPerSecond: 6,
      perGuild: 4,
      perChannel: 2,
      windowMs: 5_000,
    });
    const message = (guild: string, channel: string) =>
      pacer.take(['global', `guild:${guild}`, `channel:${channel}`]);
    expect(message('g1', 'c1')).toBe(0);
    expect(message('g1', 'c1')).toBe(0);
    // The channel is spent for the rest of its window; another channel of the server is not.
    expect(message('g1', 'c1')).toBe(5_000);
    expect(message('g1', 'c2')).toBe(0);
    expect(message('g1', 'c3')).toBe(0);
    // Four from one server: it waits, while another server still goes.
    expect(message('g1', 'c4')).toBe(5_000);
    expect(message('g2', 'c9')).toBe(0);
    expect(message('g3', 'c8')).toBe(0);
    // Six a second overall.
    expect(message('g4', 'c7')).toBe(1_000);
    now = 1_000;
    expect(message('g4', 'c7')).toBe(0);
    now = 5_000;
    expect(message('g1', 'c1')).toBe(0);
  });

  it('keeps a bucket Discord reports empty closed until it resets', () => {
    let now = 0;
    const pacer = new DiscordPacer(() => now);
    pacer.close('channel:c1', 2_500);
    expect(pacer.take(['global', 'channel:c1'])).toBe(2_500);
    // A refused request is not counted.
    expect(pacer.take(['global', 'channel:c2'])).toBe(0);
    now = 2_500;
    expect(pacer.take(['global', 'channel:c1'])).toBe(0);
  });
});
