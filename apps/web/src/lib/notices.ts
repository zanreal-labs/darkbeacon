import { routes, type AuthProvidersDto, type CharacterDto, type MeDto } from '@darkbeacon/shared';
import { charactersNeedingAttention } from './scope-health';

/*
 * What is missing for something to work (EVE access, the Discord link) and the one button that
 * fixes it. Pure, so when each notice shows is tested without a browser.
 */

/** My preferences area of the map's notice: until when each kind is put away. */
export const NOTICES_AREA = 'notices';
/** Dismissing the map's notice puts it away for a week. */
export const NOTICE_SNOOZE_MS = 7 * 24 * 60 * 60 * 1000;

export type MapNoticeKind = 'access' | 'discord';

export interface NoticeSnoozes {
  /** Kind -> until when (epoch ms) it stays away. */
  snoozed: Partial<Record<MapNoticeKind, number>>;
}

export const NO_SNOOZES: NoticeSnoozes = { snoozed: {} };
export const isNoticeSnoozes = (v: unknown): v is NoticeSnoozes =>
  typeof v === 'object' &&
  v !== null &&
  typeof (v as { snoozed?: unknown }).snoozed === 'object' &&
  (v as { snoozed?: unknown }).snoozed !== null;

export type MapNotice =
  | { kind: 'access'; text: string; action: 'Grant access'; characterIds: number[] }
  | { kind: 'discord'; text: string; action: 'Link Discord'; href: string };

/** Discord can be connected to this account here: EVE sign-in with Discord set up, and it is not yet. */
export function canLinkDiscord(
  me: MeDto | null | undefined,
  providers: AuthProvidersDto | null | undefined,
): boolean {
  return !!me && providers?.loginMethod === 'eve' && providers.discord && !me.account.discordId;
}

/** Where connecting Discord starts, coming back to `returnTo`. */
export function linkDiscordHref(returnTo: string): string {
  return `${routes.auth.discordConnect.path}?${new URLSearchParams({ returnTo })}`;
}

/**
 * The characters whose EVE access is missing something Darkbeacon asks for, expired, or lost
 * optional access to a sign-in (EVE refused the earlier grant). Optional access never granted is
 * not missing: it is asked for once, on the Access page, and a later sign-in keeps what was granted.
 */
export function charactersNeedingAccess(me: MeDto | null | undefined): CharacterDto[] {
  return charactersNeedingAttention(me).map((a) => a.character);
}

/**
 * The map's one notice, or none: characters missing access first ("3 characters need access",
 * Grant access), then the Discord link, only where the map posts
 * pings to Discord. A kind dismissed less than a week ago stays away.
 */
export function pickMapNotice(input: {
  me: MeDto | null | undefined;
  providers: AuthProvidersDto | null | undefined;
  /** The map posts pings to Discord. */
  pingsToDiscord: boolean;
  snoozes: NoticeSnoozes;
  now: number;
  returnTo: string;
}): MapNotice | null {
  const { me, providers, snoozes, now } = input;
  const away = (kind: MapNoticeKind) => (snoozes.snoozed[kind] ?? 0) > now;
  const lacking = providers?.eve ? charactersNeedingAccess(me) : [];
  if (lacking.length > 0 && !away('access')) {
    return {
      kind: 'access',
      text:
        lacking.length === 1
          ? `${lacking[0]!.name} needs access`
          : `${lacking.length} characters need access`,
      action: 'Grant access',
      // Grant access signs them in one after the other, straight away.
      characterIds: lacking.map((c) => c.id),
    };
  }
  if (input.pingsToDiscord && canLinkDiscord(me, providers) && !away('discord')) {
    return {
      kind: 'discord',
      text: 'Link Discord to be mentioned in pings',
      action: 'Link Discord',
      href: linkDiscordHref(input.returnTo),
    };
  }
  return null;
}

/** The snoozes with `kind` put away for a week from `now`. */
export function snooze(snoozes: NoticeSnoozes, kind: MapNoticeKind, now: number): NoticeSnoozes {
  return { snoozed: { ...snoozes.snoozed, [kind]: now + NOTICE_SNOOZE_MS } };
}
