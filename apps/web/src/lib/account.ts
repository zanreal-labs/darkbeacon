import type { MeDto } from '@darkbeacon/shared';
import { characterPortraitUrl } from '../ui/Avatar';

/** The picture of the signed-in account: its main character's portrait, else its own picture. */
export function accountImage(me: MeDto): string | null {
  const main = me.characters.find((c) => c.id === me.account.mainCharacterId);
  return accountImageOf({ avatarUrl: me.account.avatarUrl, mainCharacterId: main?.id ?? null });
}

/**
 * The picture of any account (people lists, the account menu): the main character's portrait
 * first, the account's own picture only without one. A connected Discord user's avatar is never
 * the account's picture; the Account page shows it with the Discord connection.
 */
export function accountImageOf(account: {
  avatarUrl: string | null;
  mainCharacterId?: number | null;
}): string | null {
  return account.mainCharacterId ? characterPortraitUrl(account.mainCharacterId, 128) : account.avatarUrl;
}
