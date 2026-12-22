// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { LogTail, parseLines, parseLogName, parsePing } from './chatLogs';
import { ChatLogReader } from './reader';
import { firstTime, pingFrom } from './useChatReader';

const utf16 = (text: string) => new Uint8Array(Buffer.from(text, 'utf16le'));
/** A log file as the client leaves it; jsdom's Blob cannot be read, so the two calls used are given. */
const file = (bytes: Uint8Array): Blob =>
  ({
    size: bytes.length,
    slice: (from: number) => ({ arrayBuffer: async () => bytes.slice(from).buffer }),
  }) as unknown as Blob;
const HEADER = '\uFEFF\r\n  Channel Name:    Intel\r\n  Listener:        Asha\r\n';
const said = (time: string, author: string, text: string) =>
  `\uFEFF[ 2026.12.22 ${time} ] ${author} > ${text}\r\n`;

describe('chat logs', () => {
  it('reads a log name, with or without the character', () => {
    expect(parseLogName('My_Intel_20261222_140000_2112345678.txt')).toEqual({
      channel: 'My_Intel',
      character: '2112345678',
      startedAt: Date.UTC(2026, 11, 22, 14),
    });
    expect(parseLogName('Local_20261222_140000.txt')?.character).toBe('');
    expect(parseLogName('notes.txt')).toBeNull();
  });

  it('reads what pilots wrote and leaves out the client', () => {
    expect(
      parseLines(
        HEADER + said('14:01:02', 'EVE System', 'Channel changed') + said('14:01:03', 'Asha N', 'a > b'),
      ),
    ).toEqual([{ time: Date.UTC(2026, 11, 22, 14, 1, 3), author: 'Asha N', text: 'a > b' }]);
  });

  it('gives each line once, whole, as the file grows', async () => {
    const tail = new LogTail();
    const one = HEADER + said('14:01:02', 'Asha', 'Amamake 3 reds');
    const two = said('14:01:05', 'Bo', 'Żółw in Tama');
    const texts = async (text: string) => (await tail.read(file(utf16(text)))).map((l) => l.text);
    expect(await texts(one)).toEqual(['Amamake 3 reds']);
    expect(await texts(one)).toEqual([]);
    expect(await texts(one + two.slice(0, 30))).toEqual([]);
    expect(await texts(one + two)).toEqual(['Żółw in Tama']);
    expect(await texts(one + two + said('14:01:09', 'Bo', 'clr'))).toEqual(['clr']);
  });

  it('follows the newest session of each channel and character', async () => {
    const now = Date.UTC(2026, 11, 22, 14, 2);
    const files = new Map<string, string>([
      ['Intel_20261222_100000_1.txt', said('10:01:00', 'Asha', 'old session')],
      [
        'Intel_20261222_140000_1.txt',
        said('14:01:00', 'Asha', 'Tama') + said('13:01:00', 'Asha', 'an hour ago'),
      ],
      ['Corp_20261222_140000_1.txt', said('14:01:30', 'Asha', 'private')],
      ['Intel_20261201_140000_1.txt', said('14:01:00', 'Asha', 'weeks ago')],
    ]);
    const folder = {
      async *values() {
        for (const [name, text] of files)
          yield { kind: 'file', name, getFile: async () => file(utf16(text)) };
      },
    } as unknown as FileSystemDirectoryHandle;
    const reader = new ChatLogReader(folder, () => now);
    const lines = await reader.read((channel) => channel === 'Intel');
    expect(lines.map((l) => [l.channel, l.text])).toEqual([['Intel', 'Tama']]);
    expect(reader.channels()).toEqual(['Corp', 'Intel']);
  });
});

describe('pings from chat', () => {
  beforeEach(() => localStorage.clear());

  it('reads the two commands', () => {
    expect(parsePing('!ping Form up in Amamake')).toEqual({ level: 'peacetime', text: 'Form up in Amamake' });
    expect(parsePing('!Strategic Home is under attack')?.level).toBe('strategic');
    expect(parsePing('!pinging')).toBeNull();
    expect(parsePing('say !ping x')).toBeNull();
  });

  it('puts a long message whole in the body and names an FC', () => {
    const long = pingFrom({ level: 'peacetime', text: 'word '.repeat(30).trim() }, 'Asha', true);
    expect(long.title.length).toBeLessThanOrEqual(80);
    expect(long.body).toBe('word '.repeat(30).trim());
    expect(long.fields).toEqual({ fc: 'Asha' });
    expect(pingFrom({ level: 'strategic', text: 'Go' }, 'Asha', false)).toEqual({
      title: 'Go',
      body: '',
      severity: 'danger',
      level: 'strategic',
    });
  });

  it('sends a message once, however many logs hold it, and again when written again', () => {
    const ping = { channel: 'Fleet', author: 'Asha', text: '!ping Go', time: 1_000_000 };
    expect(firstTime('m1', ping)).toBe(true);
    expect(firstTime('m1', { ...ping, time: 1_002_000 })).toBe(false);
    expect(firstTime('m1', { ...ping, time: 1_060_000 })).toBe(true);
    expect(firstTime('m2', ping)).toBe(true);
  });
});
