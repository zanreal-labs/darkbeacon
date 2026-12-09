'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { MapDto, TrackingProblemDto } from '@darkbeacon/shared';
import { useMapTrackingSettings, useMyTracking, useShipTypes } from '../../lib/characters';
import type { MapPermissions } from '../../lib/roles';
import { useMe } from '../../lib/session';
import { useUniverseSystems } from '../../lib/universe';
import { Button, Dialog, DialogContent } from '../../ui';
import type { MapState } from '../mapState';
import { CharacterBar, OnTheMapButton, ownOnMap } from './CharacterBar';
import { useFollowCharacter } from './useFollow';

/** Opens "Characters on this map" (the avatar menu's item) on the map open now. */
export const MAP_CHARACTERS_EVENT = 'dbk:map-characters';

/**
 * Everything about characters the map view mounts: "Characters on this map" (my characters and,
 * for members, everyone tracked here), opened from the avatar menu since the top bar keeps only the
 * map's own controls, and follow mode, which selects and centres the followed character's system
 * whenever it jumps. Tracking itself is in the map's settings (`openTracking`).
 */
export function useMapCharacters({
  map,
  can,
  state,
  select,
  openTracking,
  buttonClassName,
}: {
  map: MapDto;
  can: MapPermissions;
  state: Pick<MapState, 'characters'> & Partial<Pick<MapState, 'systems'>>;
  select(solarSystemId: number): void;
  openTracking(): void;
  /** The top bar's button style, for "On the map". */
  buttonClassName?: string;
}): { panel: ReactNode; onMap: ReactNode } {
  const me = useMe();
  const signedIn = !!me.data;
  const { settings, loaded: settingsLoaded } = useMapTrackingSettings(map.id, { enabled: signedIn });
  const myCharacters = useMemo(() => me.data?.characters ?? [], [me.data]);
  const accountMain = me.data?.account.mainCharacterId ?? null;
  const main = settings.mainCharacterId ?? accountMain;
  // What stops tracking from reading where my characters are (the top bar's mark).
  const tracking = useMyTracking({ enabled: signedIn });
  const problems = useMemo(() => {
    const out = new Map<number, TrackingProblemDto>();
    for (const c of tracking.data?.characters ?? []) if (c.problem) out.set(c.characterId, c.problem);
    return out;
  }, [tracking.data]);

  const presence = state.characters;
  const systemIds = useMemo(
    () => [
      ...new Set([...presence.values()].flatMap((c) => (c.solarSystemId === null ? [] : [c.solarSystemId]))),
    ],
    [presence],
  );
  const universe = useUniverseSystems(systemIds);
  const ships = useShipTypes([...presence.values()].map((c) => c.shipTypeId));
  const shipName = (typeId: number) => ships.get(typeId)?.name;

  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener(MAP_CHARACTERS_EVENT, onOpen);
    return () => window.removeEventListener(MAP_CHARACTERS_EVENT, onOpen);
  }, []);

  const systems = state.systems;
  useFollowCharacter(presence, settings.followCharacterId, select, {
    loaded: settingsLoaded,
    onMap: (id) => systems?.has(id) ?? false,
  });

  if (!signedIn) return { panel: null, onMap: null };
  const own = ownOnMap(myCharacters, presence, main, settings.followCharacterId, problems);
  return {
    // Everyone tracked here, for members, in the top bar (the avatar menu keeps the full dialog).
    onMap: can.edit ? (
      <OnTheMapButton
        mapId={map.id}
        characters={presence}
        universe={universe}
        shipName={shipName}
        onCenter={select}
        className={buttonClassName}
      />
    ) : null,
    panel: (
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          title="Characters on this map"
          width={440}
          footer={
            <Button
              variant="ghost"
              onClick={() => {
                setOpen(false);
                openTracking();
              }}
            >
              Tracking settings
            </Button>
          }
        >
          <CharacterBar
            mapId={map.id}
            own={own}
            hasCharacters={myCharacters.length > 0 || can.edit}
            characters={presence}
            universe={universe}
            shipName={shipName}
            canSeeAll={can.edit}
            onCenter={(id) => {
              setOpen(false);
              select(id);
            }}
            onOpenTracking={() => {
              setOpen(false);
              openTracking();
            }}
            inline
          />
        </DialogContent>
      </Dialog>
    ),
  };
}
