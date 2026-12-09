'use client';

import { useEffect } from 'react';

/*
 * Where a fit pasted on the map goes: the fit field of a dialog open now (the roll planner, Log a
 * jump). The map's one paste handler hands it over; with none open there is nowhere for it.
 */
let target: ((text: string) => void) | null = null;

/** A fit field takes pasted fits while it is on screen. `fill` must be stable (a state setter). */
export function useFitPasteTarget(fill: (text: string) => void): void {
  useEffect(() => {
    target = fill;
    return () => {
      if (target === fill) target = null;
    };
  }, [fill]);
}

/** The fit field open now, if any. */
export const fitPasteTarget = () => target;
