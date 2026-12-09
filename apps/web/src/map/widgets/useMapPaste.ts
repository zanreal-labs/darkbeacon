'use client';

import { useEffect, useEffectEvent } from 'react';
import { routes, type ShipTypeDto } from '@darkbeacon/shared';
import { api } from '../../lib/api';
import { useToast } from '../../ui';
import { openAlertComposer } from '../alerts/api';
import { readCopiedSystems } from '../clipboard/systems';
import { fitPasteTarget } from '../connection/fitPasteTarget';
import { classifyPaste, dscanRows, shipSummary, structureLines } from './pasteKind';

const editable = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

/** The ships of a d-scan in a few words ("3 Sabre, 2 Loki"), or '' when it shows none. */
export async function dscanShips(text: string): Promise<string> {
  const ids = [...new Set(dscanRows(text).map((r) => r.typeId))];
  if (ids.length === 0) return '';
  const ships = await api<ShipTypeDto[]>(
    `${routes.universe.shipTypes.path}?${new URLSearchParams({ ids: ids.slice(0, 1000).join(',') })}`,
  );
  return shipSummary(text, new Map(ships.map((s) => [s.id, s.name])));
}

/**
 * Ctrl+V on the map, never into a field someone is typing in, goes where the clipboard belongs
 * (`classifyPaste`): probe scanner rows to the system's signatures, a structure's timer and the
 * d-scan's Upwell structures to its structures, the d-scan's ships to the ping composer ("3 Sabre,
 * 2 Loki", about the system), a fit to the fit field of a dialog open now. Anything else says
 * "Nothing to paste". The map's own copied systems are left to their handler.
 */
export function useMapPaste({
  enabled,
  solarSystemId,
  signatures,
  structures,
}: {
  enabled: boolean;
  solarSystemId: number;
  signatures: { submit(text: string): Promise<void> };
  structures: { submit(text: string): Promise<void> };
}): void {
  const toast = useToast();
  const nothing = () => toast({ title: 'Nothing to paste', tone: 'info' });
  const onPaste = useEffectEvent((e: ClipboardEvent) => {
    // Not into a field someone types in; the signatures' paste field (phones) is the map's.
    const field = e.target instanceof HTMLElement && e.target.closest('[data-map-paste]');
    if (e.defaultPrevented || (editable(e.target) && !field)) return;
    const text = e.clipboardData?.getData('text/plain') ?? '';
    if (readCopiedSystems(text)) return;
    e.preventDefault();
    switch (classifyPaste(text)) {
      case 'fit': {
        const fill = fitPasteTarget();
        if (fill) fill(text.trim());
        else nothing();
        return;
      }
      case 'signatures':
        void signatures.submit(text);
        return;
      case 'structures':
        void structures.submit(text);
        return;
      case 'dscan': {
        const kept = structureLines(text);
        if (kept) void structures.submit(kept);
        void dscanShips(text).then(
          (summary) => {
            if (summary) openAlertComposer({ solarSystemId, message: { title: summary } });
            else if (!kept) nothing();
          },
          () => {
            if (!kept) nothing();
          },
        );
        return;
      }
      default:
        nothing();
    }
  });
  useEffect(() => {
    if (!enabled) return;
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, [enabled]);
}
