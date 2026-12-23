import type { ChatLineDto } from '@darkbeacon/shared';

/*
 * The EVE client's chat logs (Documents/EVE/logs/Chatlogs): one UTF-16 file per channel, character
 * and session, `Intel_20261222_140000_2112345678.txt`, with lines like
 * `[ 2026.12.22 14:01:02 ] Asha Naskingar > Amamake 3 reds`, in EVE time (UTC).
 */

export interface LogName {
  channel: string;
  /** The character the client was signed in with; empty in logs of old clients. */
  character: string;
  /** When the session began. */
  startedAt: number;
}

export function parseLogName(name: string): LogName | null {
  const m = /^(.+)_(\d{4})(\d\d)(\d\d)_(\d\d)(\d\d)(\d\d)(?:_(\d+))?\.txt$/.exec(name);
  if (!m) return null;
  const [, channel, y, mo, d, h, mi, s, character] = m;
  return {
    channel: channel!,
    character: character ?? '',
    startedAt: Date.UTC(+y!, +mo! - 1, +d!, +h!, +mi!, +s!),
  };
}

export type ChatLine = Omit<ChatLineDto, 'channel'>;

const LINE = /^\uFEFF?\[ (\d{4})\.(\d\d)\.(\d\d) (\d\d):(\d\d):(\d\d) \] (.+?) > (.*)$/;
/** The client's own messages (a system change in Local, the channel's MOTD). */
const CLIENT = new Set(['EVE System', 'EVE-System']);

export function parseLines(text: string): ChatLine[] {
  return text.split(/\r?\n/).flatMap((line) => {
    const m = LINE.exec(line);
    if (!m) return [];
    const [, y, mo, d, h, mi, s, author, said] = m;
    const words = said!.trim().slice(0, 300);
    if (!words || CLIENT.has(author!)) return [];
    return [
      { time: Date.UTC(+y!, +mo! - 1, +d!, +h!, +mi!, +s!), author: author!.slice(0, 50), text: words },
    ];
  });
}

/** How much of a log's end is read when it is first opened. */
const TAIL = 32 * 1024;

/** Reads what was added to a log since the last call, whole lines only. */
export class LogTail {
  private at: number | null = null;

  async read(file: Blob): Promise<ChatLine[]> {
    // Two bytes a character: always from an even byte.
    this.at ??= Math.max(0, file.size - TAIL) & ~1;
    // Windows tells a file's new size only after someone opened it, so one that seems unchanged is read too.
    const bytes = new Uint8Array(
      await file.slice(Math.min(this.at, Math.max(0, file.size - 2))).arrayBuffer(),
    );
    if (file.size <= this.at) return [];
    const text = new TextDecoder('utf-16le').decode(bytes.subarray(0, bytes.length & ~1));
    const end = text.lastIndexOf('\n') + 1;
    this.at += end === 0 ? 0 : leadingBom(bytes) + end * 2;
    return parseLines(text.slice(0, end));
  }
}

/** The decoder drops a leading byte order mark, which still takes two bytes of the file. */
const leadingBom = (bytes: Uint8Array) => (bytes[0] === 0xff && bytes[1] === 0xfe ? 2 : 0);

export interface ChatPing {
  level: 'peacetime' | 'strategic';
  text: string;
}

/** A ping written in game: "!ping Form up in Amamake", "!strategic Home is under attack". */
export function parsePing(text: string): ChatPing | null {
  const m = /^!(ping|strategic)\s+(.+)$/i.exec(text);
  return m ? { level: m[1]!.toLowerCase() === 'ping' ? 'peacetime' : 'strategic', text: m[2]!.trim() } : null;
}
