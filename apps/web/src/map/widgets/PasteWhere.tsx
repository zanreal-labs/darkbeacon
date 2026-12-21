'use client';

import { useCallback, useRef, useState, type ReactNode } from 'react';
import { Button, Dialog, DialogContent } from '../../ui';

/** A system a paste may go to, by the place name the map shows. */
export interface PasteChoice {
  solarSystemId: number;
  label: string;
}

/**
 * Where a paste may go while nothing is selected: home (what the widgets show) or a system one of
 * the viewer's characters is in now. Null when there is nothing to ask (a system is selected, or
 * nobody of the viewer's is away from home).
 */
export interface PasteChoices {
  home: PasteChoice;
  here: readonly PasteChoice[];
}

/**
 * Asks where a paste goes while home is shown only because nothing is selected and the viewer is
 * elsewhere: "Paste into which system?" with home and the systems the viewer is in. `ask` settles
 * with the system picked, `undefined` when there is nothing to ask, or `null` when closed.
 */
export function usePasteWhere(
  choices: PasteChoices | null,
  onPicked?: (solarSystemId: number) => void,
): { ask(): Promise<number | null | undefined>; dialog: ReactNode } {
  const [open, setOpen] = useState<PasteChoices | null>(null);
  const settle = useRef<((to: number | null) => void) | null>(null);
  const ask = useCallback(() => {
    if (!choices || choices.here.length === 0) return Promise.resolve(undefined);
    settle.current?.(null);
    setOpen(choices);
    return new Promise<number | null>((resolve) => {
      settle.current = resolve;
    });
  }, [choices]);
  const pick = (to: number | null) => {
    settle.current?.(to);
    settle.current = null;
    setOpen(null);
    if (to !== null) onPicked?.(to);
  };
  const dialog = (
    <Dialog open={open !== null} onOpenChange={(next) => !next && pick(null)}>
      {open && (
        <DialogContent
          title="Paste into which system?"
          width={420}
          footer={
            <>
              <Button variant="secondary" onClick={() => pick(open.home.solarSystemId)}>
                {open.home.label}
              </Button>
              {open.here.map((s, i) => (
                <Button
                  key={s.solarSystemId}
                  variant={i === 0 ? 'primary' : 'secondary'}
                  autoFocus={i === 0}
                  onClick={() => pick(s.solarSystemId)}
                >
                  {s.label}
                </Button>
              ))}
            </>
          }
        />
      )}
    </Dialog>
  );
  return { ask, dialog };
}
