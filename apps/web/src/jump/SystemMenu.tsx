'use client';

import { ContextMenu, type MenuItem } from '../components/ContextMenu';
import { useOnlineCharacterIds } from '../lib/characters';
import { useMe } from '../lib/session';
import { stationsMenu, waypointMenu } from '../map/menus/routes';
import { useStations } from '../map/routes/api';
import { useToast } from '../ui';

/** The planner shows no map's presence: tracking's own answer says who is online. */
const NO_PRESENCE: ReadonlyMap<number, { characterId: number; online: boolean }> = new Map();

/**
 * The right-click menu of a system on the star map: the in-game route to it or to one of its
 * stations, for one of my characters or all, with the items the map's own menus have.
 */
export function SystemMenu({
  system,
  x,
  y,
  onClose,
}: {
  system: { solarSystemId: number; name: string };
  x: number;
  y: number;
  onClose(): void;
}) {
  const toast = useToast();
  const me = useMe();
  const characters = me.data?.characters;
  const online = useOnlineCharacterIds(NO_PRESENCE);
  const stations = useStations(system.solarSystemId).data;
  const items: MenuItem[] = [
    ...waypointMenu(characters, system, toast, online),
    ...stationsMenu(characters, system, stations, toast, online),
  ];
  if (items.length === 0) items.push({ kind: 'label', label: 'No character may have a route set' });
  return <ContextMenu x={x} y={y} title={system.name} items={items} onClose={onClose} />;
}
