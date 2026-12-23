'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  buildPath,
  CHAT_LINES_MAX,
  routes,
  type ChatLineDto,
  type SendAlertRequest,
} from '@darkbeacon/shared';
import { api } from '../../lib/api';
import { readStored, writeStored } from '../widgets/storage';
import { parsePing, type ChatPing } from './chatLogs';
import { canReadFolders, forgetFolder, mayRead, pickFolder, rememberedFolder } from './folder';
import { ChatLogReader } from './reader';

/** A ping written longer ago is not sent (the map was opened after it). */
const PING_WITHIN = 2 * 60_000;
const TITLE_MAX = 80;

export type ChatReaderStatus = 'unsupported' | 'off' | 'paused' | 'reading';

export interface ChatReaderState {
  status: ChatReaderStatus;
  /** Channels with a log of the last day, and the ones chosen for this map. */
  channels: readonly string[];
  chosen: readonly string[];
  choose(channels: string[]): void;
  /** Picks the folder, or asks again for the one picked before. */
  start(): Promise<void>;
  stop(): void;
}

const isNames = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');
const isSent = (v: unknown): v is Record<string, number> =>
  typeof v === 'object' && v !== null && Object.values(v).every((x) => typeof x === 'number');

/** The ping a line asks for, as the composer would send it. */
export function pingFrom(ping: ChatPing, author: string, isFc: boolean): SendAlertRequest {
  const long = ping.text.length > TITLE_MAX;
  return {
    title: long ? `${ping.text.slice(0, TITLE_MAX - 3).replace(/\s+\S*$/, '')}...` : ping.text,
    body: long ? ping.text : '',
    severity: ping.level === 'strategic' ? 'danger' : 'info',
    level: ping.level,
    ...(isFc ? { fields: { fc: author } } : {}),
  };
}

/**
 * Whether a ping line was handled before: the same message is in the log of every character of
 * mine in the channel, and is read again when the page reloads.
 */
export function firstTime(mapId: string, line: ChatLineDto): boolean {
  const key = `dbk-chat-pings:${mapId}`;
  const sent = Object.entries(readStored(key, isSent) ?? {}).filter(([, at]) => line.time - at < 10 * 60_000);
  const id = `${line.author}:${line.text}`;
  const before = sent.find(([k]) => k === id)?.[1];
  if (before !== undefined && Math.abs(line.time - before) < 30_000) return false;
  writeStored(key, { ...Object.fromEntries(sent), [id]: line.time });
  return true;
}

/**
 * Reads the EVE client's chat logs while the map is open (one tab of the browser does): lines of
 * the chosen channels go to the map, and `!ping` written by one of my characters, in any channel,
 * pings it. Nothing else leaves the computer.
 */
export function useChatReader({
  mapId,
  enabled,
  myNames,
  canPing,
  onPing,
}: {
  mapId: string;
  enabled: boolean;
  myNames: readonly string[];
  canPing: boolean;
  onPing(ping: ChatPing, author: string): void;
}): ChatReaderState {
  const chosenKey = `dbk-chat-channels:${mapId}`;
  const [chosen, setChosen] = useState<readonly string[]>(() =>
    typeof window === 'undefined' ? [] : (readStored(chosenKey, isNames) ?? []),
  );
  const [folder, setFolder] = useState<FileSystemDirectoryHandle | null>(null);
  /** Why no folder is read. */
  const [idle, setIdle] = useState<Exclude<ChatReaderStatus, 'reading'>>('off');
  const [channels, setChannels] = useState<readonly string[]>([]);

  // Read by the running loop, which does not restart when they change.
  const now = useRef({ chosen, myNames, canPing, onPing });
  useEffect(() => {
    now.current = { chosen, myNames, canPing, onPing };
  });

  // The folder of last time, when the browser still lets the page read it.
  useEffect(() => {
    let gone = false;
    void (async () => {
      if (!enabled) return;
      if (!canReadFolders()) return setIdle('unsupported');
      const before = await rememberedFolder();
      if (gone || !before) return;
      const allowed = await mayRead(before, false).catch(() => false);
      if (gone) return;
      if (allowed) setFolder(before);
      else setIdle('paused');
    })();
    return () => {
      gone = true;
    };
  }, [enabled]);

  useEffect(() => {
    if (!enabled || !folder) return;
    const stop = new AbortController();
    const reader = new ChatLogReader(folder);
    let busy = false;
    const round = async () => {
      if (busy) return;
      busy = true;
      try {
        const { chosen: mine, canPing: may } = now.current;
        const lines = await reader.read((channel) => may || mine.includes(channel));
        if (stop.signal.aborted) return;
        setChannels((old) => {
          const next = reader.channels();
          return next.join('\n') === old.join('\n') ? old : next;
        });
        for (const line of lines) {
          const ping = may && now.current.myNames.includes(line.author) ? parsePing(line.text) : null;
          if (ping && Date.now() - line.time < PING_WITHIN && firstTime(mapId, line))
            now.current.onPing(ping, line.author);
        }
        const said = lines.filter((l) => mine.includes(l.channel) && !l.text.startsWith('!'));
        for (let i = 0; i < said.length; i += CHAT_LINES_MAX)
          await api(buildPath(routes.intel.sendReports.path, { mapId }), {
            method: 'POST',
            json: { lines: said.slice(i, i + CHAT_LINES_MAX) },
          }).catch(() => undefined);
      } catch {
        // The permission ended (the browser takes it back after a while in the background).
        if (!stop.signal.aborted && !(await mayRead(folder, false).catch(() => false))) {
          setFolder(null);
          setIdle('paused');
        }
      } finally {
        busy = false;
      }
    };
    // One tab reads: the others wait for it to close.
    navigator.locks
      .request(`dbk-chat:${mapId}`, { signal: stop.signal }, async () => {
        const ticker = new Worker('/ticker.js');
        ticker.onmessage = () => void round();
        void round();
        await new Promise((resolve) => stop.signal.addEventListener('abort', resolve));
        ticker.terminate();
      })
      .catch(() => undefined);
    return () => stop.abort();
  }, [enabled, folder, mapId]);

  const choose = useCallback(
    (next: string[]) => {
      setChosen(next);
      writeStored(chosenKey, next);
    },
    [chosenKey],
  );
  const start = useCallback(async () => {
    const before = await rememberedFolder();
    if (before && (await mayRead(before, true).catch(() => false))) return setFolder(before);
    const picked = await pickFolder();
    if (picked) setFolder(picked);
  }, []);
  const stop = useCallback(() => {
    void forgetFolder();
    setFolder(null);
    setIdle('off');
  }, []);

  return { status: folder ? 'reading' : idle, channels, chosen, choose, start, stop };
}
