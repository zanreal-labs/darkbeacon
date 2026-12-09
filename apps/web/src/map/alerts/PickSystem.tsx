'use client';

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { UniverseSystemDto } from '@darkbeacon/shared';
import { Crosshair } from 'lucide-react';
import { Button } from '../../ui';
import { AddSystemSearch, type OnMapEntry } from '../AddSystemSearch';
import type { AlertSystem } from './AlertComposer';
import styles from './alerts.module.css';

export interface PickHandlers {
  onPick(system: AlertSystem): void;
  onCancel(): void;
}

const NODE = '.react-flow__node';

/**
 * Picking a ping's system with a click on the map: while it lasts a slim bar under the top bar
 * says so with Cancel, a system under the pointer or finger is outlined, and a click or tap on one
 * picks it. Panning and zooming the map still work; nothing else on it does (no selecting, no
 * dragging, no context menu). The bar also searches, with the top bar's search (`entries` are the
 * map's systems as it finds them): a result picks that system, on the map or not, and never adds
 * it. Escape or Cancel gives up. `attach` is the map page's ref.
 */
export function usePickSystem(
  systems: readonly AlertSystem[],
  entries: readonly OnMapEntry[] = [],
): {
  start(handlers: PickHandlers): void;
  picking: boolean;
  attach(page: HTMLDivElement | null): void;
  bar: ReactNode;
} {
  const [handlers, setHandlers] = useState<PickHandlers | null>(null);
  const [page, attach] = useState<HTMLDivElement | null>(null);
  const start = useCallback((next: PickHandlers) => setHandlers(next), []);
  const cancel = () => {
    setHandlers(null);
    handlers?.onCancel();
  };
  const choose = (system: AlertSystem) => {
    setHandlers(null);
    handlers?.onPick(system);
  };
  const onMap = useMemo(() => new Set(systems.map((s) => s.solarSystemId)), [systems]);
  // A system off the map goes by its real name.
  const found = (system: UniverseSystemDto) =>
    choose(
      systems.find((s) => s.solarSystemId === system.id) ?? {
        solarSystemId: system.id,
        label: system.name,
        name: system.name,
      },
    );

  useEffect(() => {
    if (!handlers || !page) return;
    const inCanvas = (e: Event) => e.target instanceof Element && !!e.target.closest('.react-flow');
    const onNode = (e: Event) => (e.target instanceof Element ? e.target.closest(NODE) : null);
    // A press on a system starts no drag and no selection; on the empty map it still pans.
    const press = (e: Event) => {
      if (onNode(e)) e.stopPropagation();
    };
    const click = (e: MouseEvent) => {
      if (!inCanvas(e)) return;
      e.stopPropagation();
      e.preventDefault();
      const node = onNode(e);
      const system = node && systems.find((s) => String(s.solarSystemId) === node.getAttribute('data-id'));
      if (!system) return;
      setHandlers(null);
      handlers.onPick(system);
    };
    const swallow = (e: Event) => {
      if (!inCanvas(e)) return;
      e.stopPropagation();
      e.preventDefault();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      e.preventDefault();
      setHandlers(null);
      handlers.onCancel();
    };
    const presses = ['pointerdown', 'mousedown', 'touchstart'] as const;
    for (const type of presses) page.addEventListener(type, press, true);
    page.addEventListener('click', click, true);
    page.addEventListener('dblclick', swallow, true);
    page.addEventListener('contextmenu', swallow, true);
    window.addEventListener('keydown', key, true);
    return () => {
      for (const type of presses) page.removeEventListener(type, press, true);
      page.removeEventListener('click', click, true);
      page.removeEventListener('dblclick', swallow, true);
      page.removeEventListener('contextmenu', swallow, true);
      window.removeEventListener('keydown', key, true);
    };
  }, [handlers, page, systems]);

  const bar = handlers ? (
    <div className={styles.pickBar} role="group" aria-label="Pick the ping's system">
      <Crosshair aria-hidden />
      <span role="status">Click a system on the map</span>
      <AddSystemSearch
        compact
        className={styles.pickSearch}
        label="Search for a system to ping"
        placeholder="or search"
        onMap={onMap}
        entries={entries}
        onPick={found}
        onFind={(id) => {
          const system = systems.find((s) => s.solarSystemId === id);
          if (system) choose(system);
        }}
      />
      <Button size="sm" variant="ghost" onClick={cancel}>
        Cancel
      </Button>
    </div>
  ) : null;
  return { start, picking: handlers !== null, attach, bar };
}
