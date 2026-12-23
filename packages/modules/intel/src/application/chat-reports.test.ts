import { expect, it } from 'vitest';
import type { Actor, MapAccess } from '@darkbeacon/core';
import { freshReports, type ChatReportDto } from '@darkbeacon/shared';
import { ChatReports, type ChatReportsDeps } from './chat-reports.js';

const MIN = 60_000;
const NOW = 100 * 60 * MIN;
const bob = { kind: 'account', id: 'bob' } as unknown as Actor;

function setup(role: string, over: Partial<ChatReportsDeps> = {}) {
  const clock = { at: NOW, now: () => clock.at };
  const reports: ChatReports = new ChatReports({
    access: { roleOf: async () => role } as unknown as MapAccess,
    clock,
    systems: () => [
      { id: 1, name: 'Amamake' },
      { id: 2, name: 'Tama' },
    ],
    openMapSystems: async () => null,
    announce: (mapId, report) => void reports.receive(mapId, report),
    ...over,
  });
  return { reports, clock };
}
const line = (text: string, ago = 0, author = 'Scout') => ({
  channel: 'Intel',
  author,
  text,
  time: NOW - ago * MIN,
});

it('keeps what names a system for an hour, once however many read it, per map', async () => {
  const { reports, clock } = setup('member');
  await reports.send(bob, 'm1', [
    line('hello'),
    line('Tama clear', 3),
    line('Amamake 3 reds'),
    line('Amamake old news', 20),
  ]);
  await reports.send(bob, 'm1', [{ ...line('Amamake 3 reds'), time: NOW + 5_000 }]);
  const { reports: kept } = await reports.list(bob, 'm1');
  expect(kept.map((r) => r.text)).toEqual(['Amamake 3 reds', 'Tama clear']);
  expect(kept[0]!.systems).toEqual([{ id: 1, name: 'Amamake' }]);
  expect((await reports.list(bob, 'm2')).reports).toEqual([]);
  clock.at += 61 * MIN;
  expect((await reports.list(bob, 'm1')).reports).toEqual([]);
});

it("shows on a map kept for everyone what the viewer's own maps heard about its systems", async () => {
  const { reports } = setup('member', {
    access: {
      roleOf: async () => 'member',
      mapsFor: async (actor: Actor) => (actor.id === 'bob' ? [{ mapId: 'm1' }, { mapId: 'open' }] : []),
    } as unknown as MapAccess,
    openMapSystems: async (mapId) => (mapId === 'open' ? new Set([1]) : null),
  });
  await reports.send(bob, 'm1', [line('Amamake 3 reds'), line('Tama 2 reds')]);
  await reports.send(bob, 'm2', [line('Amamake camped', 1)]);
  expect((await reports.list(bob, 'open')).reports.map((r) => r.text)).toEqual(['Amamake 3 reds']);
  const eve = { kind: 'account', id: 'eve' } as unknown as Actor;
  expect((await reports.list(eve, 'open')).reports).toEqual([]);
});

it('takes lines from members only', async () => {
  const { reports } = setup('viewer');
  await expect(reports.send(bob, 'm1', [line('Amamake')])).rejects.toThrow();
  expect((await reports.list(bob, 'm1')).reports).toEqual([]);
});

it('a clear ends the fresh reports before it, not the ones after', () => {
  const report = (text: string, ago: number, clear = false): ChatReportDto => ({
    ...line(text, ago),
    id: text,
    systems: [{ id: 1, name: 'Amamake' }],
    clear,
  });
  const said = [report('new', 1), report('clr', 2, true), report('old', 3)];
  expect(
    freshReports(said, NOW)
      .get(1)
      ?.map((r) => r.text),
  ).toEqual(['new']);
  expect(freshReports(said.slice(1), NOW).size).toBe(0);
  expect(freshReports([report('stale', 16)], NOW).size).toBe(0);
});
