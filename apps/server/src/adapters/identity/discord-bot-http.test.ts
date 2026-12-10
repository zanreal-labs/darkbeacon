import { describe, expect, it } from 'vitest';
import { DiscordBotHttp } from './discord-bot-http.js';
import { DiscordPacer } from './discord-pacer.js';
import { FakeNetwork } from './fake-network.js';

const TOKEN = 'b'.repeat(40);

describe('DiscordBotHttp messages', () => {
  it('posts a message and tells its id, edits it, and says when it is gone', async () => {
    const network = new FakeNetwork();
    network.botTokens.add(TOKEN);
    network.botChannels.set('500', [{ id: '601', name: 'routes', type: 0, position: 0 }]);
    const api = new DiscordBotHttp(
      network.fetch,
      async () => undefined,
      new DiscordPacer(() => 0),
      () => 0,
    );

    const id = await api.send(TOKEN, '601', { embeds: [{ title: 'Way home to J100001' }] }, '500');
    expect(id).toMatch(/^m-\d+$/);
    expect(await api.edit(TOKEN, '601', id, { embeds: [{ title: 'Edited' }] }, '500')).toBe(true);
    expect(network.discordMessages).toEqual([
      { id, to: '601', body: { embeds: [{ title: 'Edited' }] }, edits: 1 },
    ]);
    // Deleted in Discord (or never there): false, so the caller posts a new one.
    expect(await api.edit(TOKEN, '601', 'm-999', { embeds: [] }, '500')).toBe(false);
  });
});
