import type { ChatLineDto } from '@darkbeacon/shared';
import { LogTail, parseLogName, type ChatLine, type LogName } from './chatLogs';

const MINUTE = 60_000;
/** The folder is listed again this often: a channel joined or a client started since. */
const LIST_EVERY = 15_000;
/** A session goes on for a day at most: EVE's daily downtime ends it. */
const SESSION = 25 * 60 * MINUTE;
/** Lines older than this when first read are history. */
const NEWS_FOR = 10 * MINUTE;

interface Log extends LogName {
  handle: FileSystemFileHandle;
  tail: LogTail;
}

/** Follows the chat logs of today's sessions in the Chatlogs folder; `read` gives what is new. */
export class ChatLogReader {
  private readonly logs = new Map<string, Log>();
  private listedAt = -Infinity;

  constructor(
    private readonly folder: FileSystemDirectoryHandle,
    private readonly now: () => number = Date.now,
  ) {}

  /** The channels open in the last day, by name. */
  channels(): string[] {
    return [...new Set([...this.logs.values()].map((l) => l.channel))].sort((a, b) => a.localeCompare(b));
  }

  /** New lines of the channels wanted. Throws when the folder may not be read any more. */
  async read(wanted: (channel: string) => boolean): Promise<ChatLineDto[]> {
    if (this.now() - this.listedAt >= LIST_EVERY) await this.list();
    const lines: ChatLineDto[] = [];
    for (const log of this.logs.values()) {
      if (!wanted(log.channel)) continue;
      // The client was writing just then: the next round reads it.
      const added = await log.handle.getFile().then(
        (file) => log.tail.read(file),
        (): ChatLine[] => [],
      );
      for (const line of added)
        if (this.now() - line.time < NEWS_FOR) lines.push({ ...line, channel: log.channel });
    }
    return lines.sort((a, b) => a.time - b.time);
  }

  private async list(): Promise<void> {
    const newest = new Map<string, Log>();
    for await (const handle of this.folder.values()) {
      if (handle.kind !== 'file') continue;
      const name = parseLogName(handle.name);
      if (!name || this.now() - name.startedAt > SESSION) continue;
      const key = `${name.channel}:${name.character}`;
      const other = newest.get(key);
      if (other && other.startedAt >= name.startedAt) continue;
      const known = this.logs.get(key);
      newest.set(key, known?.startedAt === name.startedAt ? known : { ...name, handle, tail: new LogTail() });
    }
    this.logs.clear();
    for (const [key, log] of newest) this.logs.set(key, log);
    this.listedAt = this.now();
  }
}
