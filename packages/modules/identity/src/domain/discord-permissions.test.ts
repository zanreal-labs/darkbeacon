import { describe, expect, it } from 'vitest';
import {
  canManageChannel,
  canViewChannel,
  channelPermissions,
  DISCORD_MANAGE_CHANNELS,
  DISCORD_MANAGE_GUILD,
  DISCORD_VIEW_CHANNEL,
  guildPermissions,
  has,
} from './discord-permissions.js';

const VIEW = String(DISCORD_VIEW_CHANNEL);
const guild = {
  id: '100',
  ownerId: '1',
  roles: [
    { id: '100', permissions: VIEW }, // @everyone
    { id: '200', permissions: String(DISCORD_MANAGE_GUILD) }, // Officers
    { id: '300', permissions: String(DISCORD_MANAGE_CHANNELS) }, // Channel keepers
    { id: '400', permissions: '8' }, // Administrator
  ],
};
const member = (userId: string, ...roleIds: string[]) => ({ userId, roleIds });

describe('Discord permissions', () => {
  it('gives the owner and administrators everything', () => {
    expect(has(guildPermissions(guild, member('1')), DISCORD_MANAGE_GUILD)).toBe(true);
    expect(has(guildPermissions(guild, member('9', '400')), DISCORD_MANAGE_GUILD)).toBe(true);
    expect(has(guildPermissions(guild, member('9')), DISCORD_MANAGE_GUILD)).toBe(false);
  });

  it('lets Manage Server bind any channel, even one it cannot see', () => {
    const hidden = [{ id: '100', type: 0 as const, allow: '0', deny: VIEW }];
    expect(canManageChannel(guild, member('9', '200'), hidden)).toBe(true);
    expect(canManageChannel(guild, member('9'), [])).toBe(false);
  });

  it('lets Manage Channels bind only channels where it is not taken away', () => {
    const keeper = member('9', '300');
    expect(canManageChannel(guild, keeper, [])).toBe(true);
    const taken = [{ id: '300', type: 0 as const, allow: '0', deny: String(DISCORD_MANAGE_CHANNELS) }];
    expect(canManageChannel(guild, keeper, taken)).toBe(false);
    // A member overwrite comes last and wins over the roles.
    const back = [...taken, { id: '9', type: 1 as const, allow: String(DISCORD_MANAGE_CHANNELS), deny: '0' }];
    expect(canManageChannel(guild, keeper, back)).toBe(true);
  });

  it('applies @everyone, then roles together, then the member', () => {
    const overwrites = [
      { id: '100', type: 0 as const, allow: '0', deny: VIEW },
      { id: '300', type: 0 as const, allow: VIEW, deny: '0' },
    ];
    expect(canViewChannel(guild, member('9'), overwrites)).toBe(false);
    expect(canViewChannel(guild, member('9', '300'), overwrites)).toBe(true);
    // A role overwrite allowing it beats another role denying it (allows are applied after denies).
    const mixed = [
      { id: '200', type: 0 as const, allow: '0', deny: VIEW },
      { id: '300', type: 0 as const, allow: VIEW, deny: '0' },
    ];
    expect(has(channelPermissions(guild, member('9', '200', '300'), mixed), DISCORD_VIEW_CHANNEL)).toBe(true);
  });

  it('treats unreadable numbers as no permission', () => {
    const odd = { ...guild, roles: [{ id: '100', permissions: 'lots' }] };
    expect(guildPermissions(odd, member('9'))).toBe(0n);
  });
});
