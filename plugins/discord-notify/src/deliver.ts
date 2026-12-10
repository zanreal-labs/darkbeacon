import type { DiscordBotPort, DiscordMentionSet } from '@darkbeacon/plugin-sdk';
import type { Embed } from './describe.js';
import type { Target } from './store.js';

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** How a post went; a posted message's id when Discord told it (webhooks, bots from SDK 1.6). */
export type SendResult =
  { ok: true; messageId?: string } | { ok: false; error: string; retryAfterMs?: number; permanent?: boolean };

/** How an edit went; `gone`: the message cannot be edited any more (deleted), post a new one. */
export type EditResult = SendResult | { ok: false; gone: true; error: string };

export interface Message {
  embeds: Embed[];
  /** Who the message mentions (the map's choice for the pings in it); null mentions nobody. */
  mention: DiscordMentionSet | null;
  /** Discord users to mention by name (the members whose route alert opened). */
  users?: readonly string[];
}

const SNOWFLAKE = /^\d{1,20}$/;

/**
 * Discord's Create Message / Execute Webhook body: embeds, and as `content` only the mentions
 * asked for, with `allowed_mentions` naming exactly those: `parse: ['everyone']` only for @here
 * or @everyone, the roles and users by id. Text in embeds never pings, and nothing in a ping's
 * own text reaches `content`, so a ping that says "@everyone" or `<@&role>` mentions nobody.
 */
export function messageBody(message: Message, username: string | null): Record<string, unknown> {
  const mention = message.mention;
  const users = [...new Set(message.users ?? [])].filter((id) => SNOWFLAKE.test(id)).slice(0, 100);
  const roles = [...new Set(mention?.roles ?? [])].filter((id) => SNOWFLAKE.test(id)).slice(0, 100);
  const everyone = mention?.here === true || mention?.everyone === true;
  const parts = [
    mention?.here ? '@here' : null,
    mention?.everyone ? '@everyone' : null,
    ...roles.map((id) => `<@&${id}>`),
    ...users.map((id) => `<@${id}>`),
  ].filter((part): part is string => part !== null);
  const content = parts.length > 0 ? parts.join(' ') : undefined;
  const allowed = {
    parse: everyone ? ['everyone'] : [],
    ...(roles.length > 0 ? { roles } : {}),
    ...(users.length > 0 ? { users } : {}),
  };
  return {
    ...(username ? { username } : {}),
    ...(content ? { content } : {}),
    embeds: message.embeds.slice(0, 10),
    allowed_mentions: allowed,
  };
}

/**
 * Posts to a channel webhook (`?wait=true`, so a refused message is an error) or as the
 * instance bot. https://docs.discord.com/developers/resources/webhook#execute-webhook
 */
export async function deliver(
  target: Target,
  message: Message,
  options: { fetch: Fetch; bot: DiscordBotPort; username: string },
): Promise<SendResult> {
  if (target.kind === 'channel') {
    try {
      const body = messageBody(message, null);
      // Paced per server as well as per channel where the host can (SDK 1.3).
      const id = options.bot.sendTo
        ? await options.bot.sendTo(target.guildId, target.channelId, body)
        : await options.bot.send(target.channelId, body);
      return typeof id === 'string' && id ? { ok: true, messageId: id } : { ok: true };
    } catch (error) {
      return botFailure(error);
    }
  }
  let response: Response;
  try {
    response = await options.fetch(`${target.url}?wait=true`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'user-agent': 'Darkbeacon' },
      body: JSON.stringify(messageBody(message, options.username)),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    return {
      ok: false,
      error: `Discord could not be reached: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
  if (response.ok) {
    const posted = (await response.json().catch(() => ({}))) as { id?: unknown };
    return typeof posted.id === 'string' && posted.id ? { ok: true, messageId: posted.id } : { ok: true };
  }
  return webhookFailure(response);
}

/**
 * Edits a message posted before: as the bot (SDK 1.6, `PATCH /channels/{channel}/messages/{id}`)
 * or through the webhook that posted it (`PATCH /webhooks/{id}/{token}/messages/{id}`). A message
 * Discord no longer has (deleted, 404), one it refuses to edit again so soon after an hour
 * (30046), or a host that cannot edit is `gone`: the caller posts a new one.
 * https://docs.discord.com/developers/resources/webhook#edit-webhook-message
 */
export async function editDelivered(
  target: Target,
  messageId: string,
  message: Message,
  options: { fetch: Fetch; bot: DiscordBotPort },
): Promise<EditResult> {
  const body = messageBody(message, null);
  if (target.kind === 'channel') {
    if (!options.bot.editMessage) return { ok: false, gone: true, error: 'This server cannot edit messages' };
    try {
      return (await options.bot.editMessage(target.guildId, target.channelId, messageId, body))
        ? { ok: true, messageId }
        : { ok: false, gone: true, error: 'The message is gone' };
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      if (/30046|older than 1 hour/i.test(text)) return { ok: false, gone: true, error: text };
      return botFailure(error);
    }
  }
  let response: Response;
  try {
    response = await options.fetch(`${target.url}/messages/${encodeURIComponent(messageId)}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', 'user-agent': 'Darkbeacon' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    return {
      ok: false,
      error: `Discord could not be reached: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
  if (response.ok) {
    await response.body?.cancel().catch(() => undefined);
    return { ok: true, messageId };
  }
  if (response.status === 404) {
    // The message is gone (or the webhook: posting anew then says so).
    await response.body?.cancel().catch(() => undefined);
    return { ok: false, gone: true, error: 'The message is gone' };
  }
  const refused = response.clone();
  const code = ((await refused.json().catch(() => ({}))) as { code?: number }).code;
  if (code === 30046)
    return { ok: false, gone: true, error: 'Discord takes no more edits of that message now' };
  return webhookFailure(response);
}

function botFailure(error: unknown): SendResult {
  const text = error instanceof Error ? error.message : String(error);
  const wait = /try again in (\d+) s/.exec(text);
  return wait ? { ok: false, error: text, retryAfterMs: Number(wait[1]) * 1000 } : { ok: false, error: text };
}

async function webhookFailure(response: Response): Promise<SendResult> {
  const body = (await response.json().catch(() => ({}))) as { message?: string; retry_after?: number };
  if (response.status === 429) {
    return {
      ok: false,
      error: 'Discord is rate limiting this webhook',
      retryAfterMs: Math.ceil((body.retry_after ?? 5) * 1000),
    };
  }
  if (response.status === 404) {
    return { ok: false, error: 'The webhook was deleted in Discord. Paste a new one.', permanent: true };
  }
  if (response.status === 401 || response.status === 403) {
    return {
      ok: false,
      error: `Discord refused the webhook: ${body.message ?? response.status}`,
      permanent: true,
    };
  }
  return {
    ok: false,
    error: `Discord answered ${response.status}${body.message ? `: ${body.message}` : ''}`,
  };
}

/** Name and channel of a webhook, from Discord (no secret needed beyond the URL). */
export async function webhookInfo(url: string, fetchFn: Fetch): Promise<{ name: string } | null> {
  try {
    const response = await fetchFn(url, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) return null;
    const body = (await response.json()) as { name?: string | null };
    return { name: body.name ?? 'Webhook' };
  } catch {
    return null;
  }
}
