'use client';

import { useEffect, useState } from 'react';

/** The dialogs of the open map that the main menu opens (the menu sits outside the map's page). */
export type MapTool = 'intel-channels' | 'evictions' | 'site-checks' | 'bookmark-labels';

const eventOf = (tool: MapTool) => `dbk:open-${tool}`;

export function openMapTool(tool: MapTool): void {
  window.dispatchEvent(new CustomEvent(eventOf(tool)));
}

/** Whether the tool's dialog is open; `openMapTool` opens it. */
export function useMapTool(tool: MapTool): [boolean, (open: boolean) => void] {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(eventOf(tool), show);
    return () => window.removeEventListener(eventOf(tool), show);
  }, [tool]);
  return [open, setOpen];
}
