import type { Clock } from '@darkbeacon/core';
import type { AccountRepository } from '../ports/account-repository.js';
import type { CharacterRepository } from '../ports/character-repository.js';
import type { DiscordMessage } from '../ports/discord-bot.js';

/** Embed colour of the bot's posts (`color-accent`, as the map notifications use). */
export const WELCOME_COLOR = 0x4fb3bf;

export interface DiscordWelcomeDeps {
  accounts: AccountRepository;
  characters: CharacterRepository;
  /** The instance bot; `configured` false sends nothing. */
  bot: {
    configured(): Promise<boolean>;
    sendDirect(userId: string, message: DiscordMessage): Promise<void>;
  };
  /** The instance setting `discordWelcomeDm` (off by default). */
  policy: { discordWelcomeDm(): Promise<boolean> };
  clock: Clock;
  /** The instance's public URL, without a trailing slash. */
  publicUrl: string;
  /** Says once why a welcome could not be delivered. */
  log?: (message: string) => void;
}

/** The welcome DM: who the Discord user is linked to, what the link gives, the Account page. */
export function welcomeMessage(input: { characterName: string; accountUrl: string }): DiscordMessage {
  return {
    embeds: [
      {
        title: 'Welcome to Darkbeacon',
        url: input.accountUrl,
        description:
          `Your Discord is now linked to ${input.characterName} on Darkbeacon.\n` +
          `Pings can mention you, and maps can post to servers you manage. ` +
          `Manage the link on your [Account page](${input.accountUrl}).`,
        color: WELCOME_COLOR,
      },
    ],
    allowed_mentions: { parse: [] },
  };
}

/**
 * The bot's welcome DM after someone connects Discord for the first time. Sent once per account:
 * the marker is set before sending, so unlinking and linking again sends nothing, and a DM that
 * cannot be delivered (DMs closed, no server shared with the bot) is logged and never retried.
 * Never throws: the link stands whatever happens here.
 */
export class DiscordWelcome {
  constructor(private readonly deps: DiscordWelcomeDeps) {}

  /** True when the welcome went out now. */
  async linked(accountId: string): Promise<boolean> {
    try {
      if (!(await this.deps.policy.discordWelcomeDm())) return false;
      if (!(await this.deps.bot.configured())) return false;
      const account = await this.deps.accounts.findById(accountId);
      if (!account?.discordId) return false;
      if (!(await this.deps.accounts.claimDiscordWelcome(accountId, this.deps.clock.now()))) return false;
      const main = account.mainCharacterId
        ? await this.deps.characters.findById(account.mainCharacterId)
        : null;
      const message = welcomeMessage({
        characterName: main?.accountId === accountId ? main.name : account.name,
        accountUrl: `${this.deps.publicUrl}/account`,
      });
      await this.deps.bot.sendDirect(account.discordId, message);
      return true;
    } catch (error) {
      this.deps.log?.(
        `Discord welcome DM for account ${accountId} not delivered: ${error instanceof Error ? error.message : String(error)}`,
      );
      return false;
    }
  }
}
