'use client';

import type { ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { Bookmark, Flame, History, MessageSquareText, ScanSearch } from 'lucide-react';
import { useMapSettings } from '../lib/useMapSettings';
import { openMapTool } from '../map/tools';
import { Tooltip } from '../ui';
import styles from './AppShell.module.css';

export interface MapToolEntry {
  label: string;
  icon: ReactNode;
  open(): void;
}

/** What the main menu offers on a map, besides the pages; nothing elsewhere. */
export function useMapTools(): readonly MapToolEntry[] {
  const onMap = /^\/m\/[^/]+\/?$/.test(usePathname());
  const settings = useMapSettings();
  if (!onMap) return [];
  return [
    { label: 'Intel channels', icon: <MessageSquareText />, open: () => openMapTool('intel-channels') },
    { label: 'Evictions', icon: <Flame />, open: () => openMapTool('evictions') },
    { label: 'Site alerts', icon: <ScanSearch />, open: () => openMapTool('site-checks') },
    { label: 'Bookmark labels', icon: <Bookmark />, open: () => openMapTool('bookmark-labels') },
    { label: 'History', icon: <History />, open: () => settings.show('history') },
  ];
}

/** The map's tools in the rail, under the pages. */
export function MapToolsRail() {
  const tools = useMapTools();
  if (tools.length === 0) return null;
  return (
    <div className={styles.railTools} role="group" aria-label="This map">
      {tools.map((t) => (
        <Tooltip key={t.label} content={t.label} side="right">
          <button
            type="button"
            className={styles.railLink}
            aria-label={t.label}
            aria-haspopup="dialog"
            onClick={t.open}
          >
            {t.icon}
          </button>
        </Tooltip>
      ))}
    </div>
  );
}
