import { describe, expect, it } from 'vitest';
import type { AuthProvidersDto, MeDto } from '@darkbeacon/shared';
import { meFixture } from '../test/fixtures';
import { NO_SNOOZES, NOTICE_SNOOZE_MS, pickMapNotice, snooze, type NoticeSnoozes } from './notices';

const NOW = Date.UTC(2026, 11, 9, 12);
const providers = (over: Partial<AuthProvidersDto> = {}): AuthProvidersDto => ({
  discord: true,
  eve: true,
  loginMethod: 'eve',
  demo: false,
  discordRedirectUrl: '',
  ...over,
});

/** Two characters, the second linked before Darkbeacon asked for standings, the third expired. */
function lacking(): MeDto {
  const me = meFixture();
  const base = me.characters[0]!;
  return {
    ...me,
    characters: [
      { ...base, extras: [], missingScopes: [] },
      {
        ...base,
        id: 3_900_000_002,
        name: 'Torren Kade',
        extras: [],
        missingScopes: ['esi-alliances.read_contacts.v1'],
      },
      { ...base, id: 3_900_000_003, name: 'Hard Knock', tokenValid: false },
    ],
  };
}

const pick = (
  me: MeDto,
  over: {
    pingsToDiscord?: boolean;
    snoozes?: NoticeSnoozes;
    providers?: AuthProvidersDto;
    now?: number;
  } = {},
) =>
  pickMapNotice({
    me,
    providers: over.providers ?? providers(),
    pingsToDiscord: over.pingsToDiscord ?? true,
    snoozes: over.snoozes ?? NO_SNOOZES,
    now: over.now ?? NOW,
    returnTo: '/m/home',
  });

describe("the map's notice", () => {
  it('asks for access first, for every character that lacks it, one sign-in after the other', () => {
    const notice = pick(lacking());
    expect(notice).toEqual({
      kind: 'access',
      text: '2 characters need access',
      action: 'Grant access',
      characterIds: [3_900_000_003, 3_900_000_002],
    });
    const one = lacking();
    one.characters = one.characters.slice(0, 2);
    expect(pick(one)).toMatchObject({ kind: 'access', text: 'Torren Kade needs access' });
  });

  it('asks to link Discord only where the map posts pings to Discord and Discord can be linked', () => {
    const me = meFixture();
    expect(pick(me)).toEqual({
      kind: 'discord',
      text: 'Link Discord to be mentioned in pings',
      action: 'Link Discord',
      href: '/api/auth/discord/connect?returnTo=%2Fm%2Fhome',
    });
    expect(pick(me, { pingsToDiscord: false })).toBeNull();
    // Linked already, Discord not set up, or Discord sign-in (linked by signing in).
    expect(pick({ ...me, account: { ...me.account, discordId: '3001' } })).toBeNull();
    expect(pick(me, { providers: providers({ discord: false }) })).toBeNull();
    expect(pick(me, { providers: providers({ loginMethod: 'discord' }) })).toBeNull();
  });

  it('shows nothing when nothing is missing', () => {
    expect(pick(meFixture(), { pingsToDiscord: false })).toBeNull();
  });

  it('never asks again for optional access a sign-in kept, only for what EVE took back', () => {
    const me = meFixture();
    const ayla: MeDto['characters'][number] = { ...me.characters[0]!, missingScopes: [] };
    // Signed in again with the grant intact, or with no optional access ever granted: nothing.
    const intact: MeDto = { ...me, characters: [{ ...ayla, extras: ['wallet', 'jumps'] }] };
    expect(pick(intact, { pingsToDiscord: false })).toBeNull();
    expect(pick({ ...me, characters: [{ ...ayla, extras: [] }] }, { pingsToDiscord: false })).toBeNull();
    // EVE refused the earlier grant: the same notice, one Grant access.
    const lost: MeDto = { ...me, characters: [{ ...ayla, extras: [], droppedExtras: ['wallet'] }] };
    expect(pick(lost, { pingsToDiscord: false })).toEqual({
      kind: 'access',
      text: 'Ayla Vex needs access',
      action: 'Grant access',
      characterIds: [ayla.id],
    });
  });

  it('stays away a week after it was dismissed, and the next one shows meanwhile', () => {
    const snoozed = snooze(NO_SNOOZES, 'access', NOW);
    expect(snoozed.snoozed.access).toBe(NOW + NOTICE_SNOOZE_MS);
    // Access put away: the Discord notice has its turn.
    expect(pick(lacking(), { snoozes: snoozed })).toMatchObject({ kind: 'discord' });
    const both = snooze(snoozed, 'discord', NOW);
    expect(pick(lacking(), { snoozes: both })).toBeNull();
    expect(pick(lacking(), { snoozes: both, now: NOW + NOTICE_SNOOZE_MS - 1 })).toBeNull();
    expect(pick(lacking(), { snoozes: both, now: NOW + NOTICE_SNOOZE_MS + 1 })).toMatchObject({
      kind: 'access',
    });
  });
});
