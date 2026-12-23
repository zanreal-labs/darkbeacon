import { requireMapRole, type Actor, type Clock, type MapAccess } from '@darkbeacon/core';
import { ChatReportDto, REPORTS_FOR_MS, type ChatLineDto, type ChatReportsDto } from '@darkbeacon/shared';
import { SystemNames } from '../domain/chat.js';

const MINUTE = 60_000;
/** Older lines are the log's past, not news. */
const NEWS_FOR = 15 * MINUTE;
/** The same words of the same pilot within this are one message, read by several members. */
const SAME_WITHIN = 2 * MINUTE;
const PER_MAP = 200;

export interface ChatReportsDeps {
  access: MapAccess;
  clock: Clock;
  /** Every system, by its name. */
  systems(): Iterable<{ id: number; name: string }>;
  /** The systems of a map kept for everyone (Pochven), null for any other map. */
  openMapSystems(mapId: string): Promise<ReadonlySet<number> | null>;
  /** Hands a report to every process of the instance, this one included (`receive`). */
  announce(mapId: string, report: ChatReportDto): void;
}

/**
 * Reports read from in-game intel channels by the browsers of a map's members. Only messages that
 * name a system are kept, in memory and for an hour: chat is never written to the database.
 */
export class ChatReports {
  private names: SystemNames | null = null;
  private readonly byMap = new Map<string, ChatReportDto[]>();

  constructor(private readonly deps: ChatReportsDeps) {}

  /**
   * The map's reports of the last hour, newest first (viewer). Nobody reports to a map kept for
   * everyone: it shows each viewer what their own maps heard about its systems.
   */
  async list(actor: Actor | null, mapId: string): Promise<ChatReportsDto> {
    await requireMapRole(this.deps.access, actor, mapId, 'viewer');
    const systems = await this.deps.openMapSystems(mapId);
    if (!systems) return { reports: this.kept(mapId) };
    const heard = new Map<string, ChatReportDto>();
    for (const own of await this.deps.access.mapsFor(actor!))
      for (const report of this.kept(own.mapId))
        if (report.systems.some((s) => systems.has(s.id))) heard.set(report.id, report);
    return { reports: [...heard.values()].sort((a, b) => b.time - a.time) };
  }

  /** Lines a member's browser read (member). */
  async send(actor: Actor | null, mapId: string, lines: readonly ChatLineDto[]): Promise<void> {
    await requireMapRole(this.deps.access, actor, mapId, 'member');
    const now = this.deps.clock.now();
    this.names ??= new SystemNames(this.deps.systems());
    for (const line of lines) {
      if (now - line.time > NEWS_FOR) continue;
      const reading = this.names.read(line.text);
      if (!reading) continue;
      // A computer's clock may run ahead.
      const time = Math.min(line.time, now);
      const report: ChatReportDto = { ...line, ...reading, time, id: `${time}:${line.author}:${line.text}` };
      if (!this.known(mapId, report)) this.deps.announce(mapId, report);
    }
  }

  /** Keeps an announced report; false when this process has it already. */
  receive(mapId: string, report: ChatReportDto): boolean {
    if (this.known(mapId, report)) return false;
    this.byMap.set(mapId, [report, ...this.kept(mapId)].sort((a, b) => b.time - a.time).slice(0, PER_MAP));
    return true;
  }

  private known(mapId: string, report: ChatReportDto): boolean {
    return this.kept(mapId).some(
      (r) =>
        r.author === report.author && r.text === report.text && Math.abs(r.time - report.time) < SAME_WITHIN,
    );
  }

  private kept(mapId: string): ChatReportDto[] {
    const since = this.deps.clock.now() - REPORTS_FOR_MS;
    const reports = (this.byMap.get(mapId) ?? []).filter((r) => r.time > since);
    if (reports.length > 0) this.byMap.set(mapId, reports);
    else this.byMap.delete(mapId);
    return reports;
  }
}

/** Reads a signal's payload as an announced report; null when it is not one. */
export function asChatReport(payload: unknown): { mapId: string; report: ChatReportDto } | null {
  const p = payload as { mapId?: unknown; report?: unknown } | null;
  const report = ChatReportDto.safeParse(p?.report);
  return typeof p?.mapId === 'string' && report.success ? { mapId: p.mapId, report: report.data } : null;
}
