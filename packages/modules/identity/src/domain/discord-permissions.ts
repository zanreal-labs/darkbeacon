/*
 * Discord permissions, computed the way Discord documents them
 * (https://docs.discord.com/developers/topics/permissions#permission-overwrites): the @everyone
 * role and the member's roles give the server-wide permissions; the channel's overwrites for
 * @everyone, then the member's roles together, then the member themself adjust them per channel.
 * The server owner and Administrator have everything.
 */

export const DISCORD_ADMINISTRATOR = 1n << 3n;
export const DISCORD_MANAGE_CHANNELS = 1n << 4n;
export const DISCORD_MANAGE_GUILD = 1n << 5n;
export const DISCORD_VIEW_CHANNEL = 1n << 10n;
export const DISCORD_SEND_MESSAGES = 1n << 11n;
export const DISCORD_EMBED_LINKS = 1n << 14n;
export const DISCORD_MENTION_EVERYONE = 1n << 17n;

/** Every permission bit (what the owner and Administrator have). */
const ALL = (1n << 64n) - 1n;

export interface PermissionRole {
  id: string;
  /** Discord sends permissions as a decimal string (they no longer fit a double). */
  permissions: string;
}

export interface PermissionOverwrite {
  /** A role id (type 0) or a member's user id (type 1). */
  id: string;
  type: 0 | 1;
  allow: string;
  deny: string;
}

export interface PermissionGuild {
  /** The guild id, which is also the id of its @everyone role. */
  id: string;
  ownerId: string;
  roles: readonly PermissionRole[];
}

export interface PermissionMember {
  userId: string;
  roleIds: readonly string[];
}

const bits = (value: string | undefined): bigint => {
  try {
    return value ? BigInt(value) : 0n;
  } catch {
    return 0n;
  }
};

/** The member's permissions on the server, before any channel. */
export function guildPermissions(guild: PermissionGuild, member: PermissionMember): bigint {
  if (member.userId === guild.ownerId) return ALL;
  const roles = new Map(guild.roles.map((r) => [r.id, bits(r.permissions)]));
  let permissions = roles.get(guild.id) ?? 0n;
  for (const roleId of member.roleIds) permissions |= roles.get(roleId) ?? 0n;
  return permissions & DISCORD_ADMINISTRATOR ? ALL : permissions;
}

/** The member's permissions in one channel, its overwrites applied. */
export function channelPermissions(
  guild: PermissionGuild,
  member: PermissionMember,
  overwrites: readonly PermissionOverwrite[],
): bigint {
  const base = guildPermissions(guild, member);
  if (base === ALL) return ALL;
  let permissions = base;
  const everyone = overwrites.find((o) => o.type === 0 && o.id === guild.id);
  if (everyone) permissions = (permissions & ~bits(everyone.deny)) | bits(everyone.allow);
  let allow = 0n;
  let deny = 0n;
  const roleIds = new Set(member.roleIds);
  for (const o of overwrites) {
    if (o.type === 0 && roleIds.has(o.id)) {
      allow |= bits(o.allow);
      deny |= bits(o.deny);
    }
  }
  permissions = (permissions & ~deny) | allow;
  const own = overwrites.find((o) => o.type === 1 && o.id === member.userId);
  if (own) permissions = (permissions & ~bits(own.deny)) | bits(own.allow);
  return permissions;
}

export const has = (permissions: bigint, permission: bigint): boolean =>
  (permissions & permission) === permission;

/**
 * Whether the member may point Darkbeacon at a channel: Manage Server on the server, or View
 * Channel and Manage Channels on that channel. Anyone who could already configure the channel
 * (webhooks, integrations) can.
 */
export function canManageChannel(
  guild: PermissionGuild,
  member: PermissionMember,
  overwrites: readonly PermissionOverwrite[],
): boolean {
  if (has(guildPermissions(guild, member), DISCORD_MANAGE_GUILD)) return true;
  const inChannel = channelPermissions(guild, member, overwrites);
  return has(inChannel, DISCORD_VIEW_CHANNEL) && has(inChannel, DISCORD_MANAGE_CHANNELS);
}

/** Whether the member sees the channel at all (for pickers that list channels). */
export function canViewChannel(
  guild: PermissionGuild,
  member: PermissionMember,
  overwrites: readonly PermissionOverwrite[],
): boolean {
  return has(channelPermissions(guild, member, overwrites), DISCORD_VIEW_CHANNEL);
}
