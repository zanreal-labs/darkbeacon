import { describe, expect, it } from 'vitest';
import { EsiUnavailableError } from '@darkbeacon/identity';
import { DiscordBotHttp } from './discord-bot-http.js';
import { DiscordPacer } from './discord-pacer.js';
import { EsiDirectoryHttp } from './esi-directory-http.js';
import type { FetchLike } from './oauth-http.js';

const clock = (start = 1_000_000) => {
  let now = start;
  return { now: () => now, advance: (ms: number) => (now += ms) };
};

const answer = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

describe('EsiDirectoryHttp', () => {
  it('searches one category with the compatibility date and the character token', async () => {
    const seen: Array<{ url: string; headers: Headers }> = [];
    const fetchFn: FetchLike = (url, init) => {
      seen.push({ url, headers: new Headers(init?.headers) });
      return Promise.resolve(answer({ corporation: [1, 2] }));
    };
    const esi = new EsiDirectoryHttp(clock(), fetchFn);
    expect(
      await esi.search({ characterId: 9, accessToken: 'tok', category: 'corporation', text: 'goon' }),
    ).toEqual([1, 2]);
    const url = new URL(seen[0]!.url);
    expect(url.pathname).toBe('/characters/9/search');
    expect(url.searchParams.getAll('categories')).toEqual(['corporation']);
    expect(url.searchParams.get('search')).toBe('goon');
    expect(seen[0]!.headers.get('authorization')).toBe('Bearer tok');
    expect(seen[0]!.headers.get('x-compatibility-date')).toBe('2020-01-01');
  });

  it('splits a /universe/names batch that has an unknown id', async () => {
    const known = new Map([
      [1, 'One'],
      [3, 'Three'],
    ]);
    const fetchFn: FetchLike = (_url, init) => {
      const ids = JSON.parse(String(init?.body)) as number[];
      if (ids.some((id) => !known.has(id)))
        return Promise.resolve(answer({ error: 'Ensure all IDs are valid' }, 404));
      return Promise.resolve(answer(ids.map((id) => ({ id, name: known.get(id), category: 'corporation' }))));
    };
    const esi = new EsiDirectoryHttp(clock(), fetchFn);
    expect(await esi.names([1, 2, 3])).toEqual([
      { id: 1, name: 'One', category: 'corporation' },
      { id: 3, name: 'Three', category: 'corporation' },
    ]);
  });

  it('rests after a 420 and before the error limit runs out', async () => {
    const time = clock();
    let next: Response = answer({}, 420, { 'retry-after': '30' });
    const esi = new EsiDirectoryHttp(time, () => Promise.resolve(next));
    await expect(esi.idsByName(['x'])).rejects.toBeInstanceOf(EsiUnavailableError);
    // No call is made while resting.
    next = answer({});
    await expect(esi.idsByName(['x'])).rejects.toBeInstanceOf(EsiUnavailableError);
    time.advance(31_000);
    next = answer({}, 200, { 'x-esi-error-limit-remain': '5', 'x-esi-error-limit-reset': '20' });
    expect(await esi.idsByName(['x'])).toEqual([]);
    await expect(esi.idsByName(['x'])).rejects.toMatchObject({ retryAt: time.now() + 20_000 });
  });
});

describe('DiscordBotHttp', () => {
  it('waits out a short 429 once and maps channel kinds and categories', async () => {
    const waits: number[] = [];
    let calls = 0;
    const fetchFn: FetchLike = () => {
      calls += 1;
      if (calls === 1) return Promise.resolve(answer({ retry_after: 0.25, global: false }, 429));
      return Promise.resolve(
        answer([
          { id: '1', name: 'Ops', type: 4, position: 0 },
          { id: '2', name: 'alerts', type: 0, position: 1, parent_id: '1' },
          { id: '3', name: 'news', type: 5, position: 2 },
          { id: '4', name: 'voice', type: 2, position: 3 },
        ]),
      );
    };
    const bot = new DiscordBotHttp(fetchFn, (ms) => {
      waits.push(ms);
      return Promise.resolve();
    });
    expect(await bot.channels('token', '9')).toEqual([
      { id: '2', name: 'alerts', kind: 'text', category: 'Ops', position: 1 },
      { id: '3', name: 'news', kind: 'announcement', category: null, position: 2 },
    ]);
    expect(waits).toEqual([250]);
  });

  it('pages through servers and reads owners, roles, members and overwrites', async () => {
    const asked: string[] = [];
    const page = (from: number, n: number) =>
      Array.from({ length: n }, (_, i) => ({ id: String(from + i), name: `S${from + i}`, icon: null }));
    const fetchFn: FetchLike = (url) => {
      const u = new URL(String(url));
      asked.push(`${u.pathname}${u.search}`);
      if (u.pathname.endsWith('/users/@me/guilds'))
        return Promise.resolve(answer(u.searchParams.get('after') ? page(1200, 3) : page(1000, 200)));
      if (u.pathname.endsWith('/guilds/500'))
        return Promise.resolve(
          answer({
            id: '500',
            name: 'Hard Knocks',
            icon: 'abc',
            owner_id: '1',
            roles: [{ id: '500', permissions: '1024' }],
          }),
        );
      if (u.pathname.endsWith('/guilds/500/members/3001')) return Promise.resolve(answer({ roles: ['520'] }));
      if (u.pathname.endsWith('/guilds/500/channels'))
        return Promise.resolve(
          answer([
            {
              id: '601',
              name: 'alerts',
              type: 0,
              position: 0,
              permission_overwrites: [{ id: '520', type: 0, allow: '16', deny: '0' }],
            },
          ]),
        );
      return Promise.resolve(answer({ message: 'Unknown Member', code: 10007 }, 404));
    };
    const bot = new DiscordBotHttp(fetchFn);
    expect(await bot.guilds('token')).toHaveLength(203);
    expect(asked.filter((a) => a.includes('/users/@me/guilds'))).toEqual([
      '/api/v10/users/@me/guilds?limit=200',
      '/api/v10/users/@me/guilds?limit=200&after=1199',
    ]);
    expect(await bot.guild('token', '500')).toEqual({
      id: '500',
      name: 'Hard Knocks',
      iconUrl: 'https://cdn.discordapp.com/icons/500/abc.png',
      ownerId: '1',
      roles: [{ id: '500', permissions: '1024' }],
    });
    expect(await bot.member('token', '500', '3001')).toEqual({ userId: '3001', roleIds: ['520'] });
    expect(await bot.member('token', '500', '3002')).toBeNull();
    expect((await bot.channels('token', '500'))[0]!.overwrites).toEqual([
      { id: '520', type: 0, allow: '16', deny: '0' },
    ]);
  });

  it('treats a server that removed the bot as gone', async () => {
    const bot = new DiscordBotHttp(() =>
      Promise.resolve(answer({ message: 'Missing Access', code: 50001 }, 403)),
    );
    expect(await bot.guild('token', '500')).toBeNull();
  });

  it('paces messages and says when to try again instead of waiting long', async () => {
    const waits: number[] = [];
    let now = 0;
    const fetchFn: FetchLike = () =>
      Promise.resolve(
        answer({ id: 'm' }, 200, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset-after': '3' }),
      );
    const bot = new DiscordBotHttp(
      fetchFn,
      (ms) => {
        waits.push(ms);
        now += ms;
        return Promise.resolve();
      },
      new DiscordPacer(() => now),
      () => now,
    );
    await bot.send('token', '601', { content: 'a' }, '500');
    // Discord said the channel's bucket is spent for 3 s: the next one is told to come back.
    await expect(bot.send('token', '601', { content: 'b' }, '500')).rejects.toThrow(/try again in 3 s/);
    // Another channel of the server goes on.
    await bot.send('token', '602', { content: 'c' }, '500');
    expect(waits).toEqual([]);
  });

  it('reports Discord refusals in words', async () => {
    const bot = new DiscordBotHttp(() =>
      Promise.resolve(answer({ message: 'Missing Permissions', code: 50013 }, 403)),
    );
    await expect(bot.send('token', '1', { content: 'x' })).rejects.toThrow(
      /Missing Permissions.*permissions/,
    );
    const unauthorized = new DiscordBotHttp(() => Promise.resolve(answer({ message: '401' }, 401)));
    await expect(unauthorized.me('token')).rejects.toMatchObject({ name: 'ExternalAuthError' });
  });
});
