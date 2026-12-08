import { Controller, Get, Inject, Param, Query, Res, ServiceUnavailableException } from '@nestjs/common';
import { requireAccount, type Actor } from '@darkbeacon/core';
import {
  AccountService,
  DiscordBotService,
  EsiUnavailableError,
  EveDirectoryService,
} from '@darkbeacon/identity';
import type { FastifyReply } from 'fastify';
import {
  EveEntitiesQuery,
  EveSearchQuery,
  nestPath,
  Slug,
  routes,
  type DiscordChannelDto,
  type DiscordGuildDto,
  type DiscordRoleDto,
  type EveEntityDto,
  type EveSearchResultDto,
} from '@darkbeacon/shared';
import { z } from 'zod';
import { CurrentActor } from '../../platform/actor.js';
import { ZodPipe } from '../../platform/http.js';
import { PickerAccess } from './picker-access.js';

const Snowflake = z.string().regex(/^\d{1,20}$/);

/** ESI being unavailable is a 503 the pickers show as "try again", not a server error. */
async function esi<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (error instanceof EsiUnavailableError) throw new ServiceUnavailableException(error.message);
    throw error;
  }
}

/** Names for pickers: EVE characters, corporations and alliances (ESI). */
@Controller()
export class EveDirectoryController {
  constructor(@Inject(EveDirectoryService) private readonly directory: EveDirectoryService) {}

  @Get(nestPath(routes.eve.search.path))
  search(
    @CurrentActor() actor: Actor | null,
    @Query(new ZodPipe(EveSearchQuery)) query: EveSearchQuery,
  ): Promise<EveSearchResultDto> {
    return esi(this.directory.search(actor, query.category, query.q));
  }

  @Get(nestPath(routes.eve.entities.path))
  entities(
    @CurrentActor() actor: Actor | null,
    @Query(new ZodPipe(EveEntitiesQuery)) query: EveEntitiesQuery,
  ): Promise<EveEntityDto[]> {
    requireAccount(actor);
    return esi(this.directory.entities(query.ids));
  }
}

/**
 * Discord servers, roles and channels the instance bot sees (map and instance admins). The bot is
 * public, so it sits in servers of unrelated people: instance admins (who run the bot) see all of
 * them, everyone else only the servers their own Discord user is a member of, and there only the
 * channels they can see.
 */
@Controller()
export class DiscordDirectoryController {
  constructor(
    @Inject(DiscordBotService) private readonly bot: DiscordBotService,
    @Inject(PickerAccess) private readonly pickers: PickerAccess,
    @Inject(AccountService) private readonly accounts: AccountService,
  ) {}

  @Get(nestPath(routes.discord.guilds.path))
  async guilds(@CurrentActor() actor: Actor | null): Promise<DiscordGuildDto[]> {
    await this.pickers.require(actor);
    const viewer = await this.viewer(actor);
    if (viewer === 'all') return this.bot.guilds();
    return viewer ? this.bot.memberGuilds(viewer) : [];
  }

  @Get(nestPath(routes.discord.roles.path))
  async roles(
    @CurrentActor() actor: Actor | null,
    @Param('guildId', new ZodPipe(Snowflake)) guildId: string,
  ): Promise<DiscordRoleDto[]> {
    await this.pickers.require(actor);
    const viewer = await this.viewer(actor);
    if (viewer !== 'all' && !(viewer && (await this.bot.isMember(guildId, viewer)))) return [];
    return this.bot.roles(guildId);
  }

  @Get(nestPath(routes.discord.channels.path))
  async channels(
    @CurrentActor() actor: Actor | null,
    @Param('guildId', new ZodPipe(Snowflake)) guildId: string,
  ): Promise<DiscordChannelDto[]> {
    await this.pickers.require(actor);
    const viewer = await this.viewer(actor);
    if (viewer === 'all') return this.bot.channels(guildId);
    return viewer ? this.bot.visibleChannels(guildId, viewer) : [];
  }

  /**
   * Back from adding the bot to a server: on to the map's Discord settings with that server
   * picked. Nothing is bound here; binding checks the person's permissions on the server.
   */
  @Get(nestPath(routes.discord.installed.path))
  async installed(
    @Query('state') state: unknown,
    @Query('guild_id') guildId: unknown,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const slug = Slug.safeParse(state);
    let location = '/';
    if (slug.success) {
      const query = new URLSearchParams({ settings: 'discord' });
      const guild = Snowflake.safeParse(guildId);
      if (guild.success) query.set('guild', guild.data);
      location = `/m/${encodeURIComponent(slug.data)}?${query}`;
    }
    await reply.code(302).header('location', location).send();
  }

  /** Whose servers the caller sees: every one (instance admins), their Discord user's, or none. */
  private async viewer(actor: Actor | null): Promise<'all' | string | null> {
    const account = requireAccount(actor);
    if (account.instanceRole === 'owner' || account.instanceRole === 'admin') return 'all';
    return (await this.accounts.find(account.id))?.discordId ?? null;
  }
}
