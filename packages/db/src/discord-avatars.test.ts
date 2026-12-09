import { expect, it } from 'vitest';
import { repairDiscordAvatars } from '../migrations/identity/0007_discord_profile.js';
import { describeEachDialect } from './testing.js';

interface Tables {
  account: {
    id: string;
    discord_id: string | null;
    name: string;
    avatar_url: string | null;
    instance_role: string;
    main_character_id: number | null;
    created_at: number;
    updated_at: number;
    discord_avatar_url: string | null;
  };
}

const DISCORD = 'https://cdn.discordapp.com/avatars/3001/abc.png';

describeEachDialect('migration identity/0007_discord_profile', (t) => {
  const db = () => t.db.db<Tables>();
  const account = (
    id: string,
    values: Partial<Pick<Tables['account'], 'discord_id' | 'avatar_url' | 'main_character_id'>>,
  ) =>
    db()
      .insertInto('account')
      .values({
        id,
        name: id,
        instance_role: 'user',
        created_at: 1,
        updated_at: 1,
        discord_id: null,
        avatar_url: null,
        main_character_id: null,
        discord_avatar_url: null,
        ...values,
      })
      .execute();
  const read = async () =>
    Object.fromEntries(
      (
        await db()
          .selectFrom('account')
          .select(['id', 'avatar_url', 'discord_avatar_url'])
          .orderBy('id')
          .execute()
      ).map((r) => [r.id, { avatar: r.avatar_url, discord: r.discord_avatar_url }]),
    );

  it('gives accounts with a main character their portrait back, keeping the avatar as the Discord one', async () => {
    // Connected Discord on an EVE account: the avatar took the portrait's place.
    await account('a-linked', { discord_id: '3001', avatar_url: DISCORD, main_character_id: 2112000001 });
    // Connected, then disconnected: the avatar stayed behind.
    await account('b-unlinked', { avatar_url: DISCORD, main_character_id: 2112000002 });
    // EVE accounts as they should be.
    await account('c-eve', { main_character_id: 2112000003 });
    // A Discord-only account without a character: its avatar is all it has.
    await account('d-discord-only', { discord_id: '3004', avatar_url: DISCORD });
    // A picture that is not Discord's stays.
    await account('e-own', { avatar_url: 'https://example.test/me.png', main_character_id: 2112000005 });

    expect(await repairDiscordAvatars(t.db.db())).toBe(2);
    expect(await read()).toEqual({
      'a-linked': { avatar: null, discord: DISCORD },
      'b-unlinked': { avatar: null, discord: null },
      'c-eve': { avatar: null, discord: null },
      'd-discord-only': { avatar: DISCORD, discord: null },
      'e-own': { avatar: 'https://example.test/me.png', discord: null },
    });
    // Running again changes nothing.
    expect(await repairDiscordAvatars(t.db.db())).toBe(0);
  });
});
