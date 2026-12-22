import { z } from 'zod';
import { EveId, Timestamp } from './common.js';

// Intel from in-game chat: a member's browser reads the EVE client's chat logs of the channels they
// chose, and the messages that name a system are shown to the map. Kept in memory for an hour.

/** How long a report is listed, and how long its system wears the Intel tag. */
export const REPORTS_FOR_MS = 60 * 60_000;
export const REPORT_FRESH_MS = 15 * 60_000;
export const CHAT_LINES_MAX = 50;

export const ChatLineDto = z.object({
  channel: z.string().trim().min(1).max(100),
  /** The character who wrote it. */
  author: z.string().trim().min(1).max(50),
  text: z.string().trim().min(1).max(300),
  time: Timestamp,
});
export type ChatLineDto = z.infer<typeof ChatLineDto>;

/** POST /api/maps/:mapId/intel/reports (member+): lines of the chosen channels, oldest first. */
export const SendChatLinesRequest = z.object({ lines: z.array(ChatLineDto).min(1).max(CHAT_LINES_MAX) });
export type SendChatLinesRequest = z.infer<typeof SendChatLinesRequest>;

/** A message naming one system or more; `clear` says nobody is there any more. */
export const ChatReportDto = ChatLineDto.extend({
  id: z.string(),
  systems: z.array(z.object({ id: EveId, name: z.string() })),
  clear: z.boolean(),
});
export type ChatReportDto = z.infer<typeof ChatReportDto>;

/** GET /api/maps/:mapId/intel/reports: the last hour's, newest first. */
export const ChatReportsDto = z.object({ reports: z.array(ChatReportDto) });
export type ChatReportsDto = z.infer<typeof ChatReportsDto>;

/** The fresh reports of each system, newest first; a clear ends the ones before it. */
export function freshReports(reports: readonly ChatReportDto[], now: number): Map<number, ChatReportDto[]> {
  const found = new Map<number, ChatReportDto[]>();
  const cleared = new Set<number>();
  for (const report of [...reports].sort((a, b) => b.time - a.time)) {
    if (now - report.time > REPORT_FRESH_MS) break;
    for (const { id } of report.systems) {
      if (cleared.has(id)) continue;
      if (report.clear) cleared.add(id);
      else found.set(id, [...(found.get(id) ?? []), report]);
    }
  }
  return found;
}
