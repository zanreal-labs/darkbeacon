'use client';

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Building2, ExternalLink, MoreHorizontal, Radio } from 'lucide-react';
import { buildPath, routes, type CharacterDto, type CharacterPresenceDto } from '@darkbeacon/shared';
import { api, ApiError } from '../../lib/api';
import { characterLinks, shipIconUrl, useEveEntities, useShipTypes } from '../../lib/characters';
import { usePreference } from '../../lib/preferences';
import {
  CharacterAvatar,
  cx,
  IconButton,
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  MenuTrigger,
  Tooltip,
  useToast,
} from '../../ui';
import { seedCharacters } from '../mapState';
import type { MapStore } from '../useMapStore';
import styles from './widgets.module.css';

/**
 * Tracked characters of the map over REST, merged into the stream's: new ones only reach the
 * stream with the next snapshot, so this polls while the sidebar is open.
 */
export function usePresence(mapId: string, store: Pick<MapStore, 'seed'>) {
  const presence = useQuery({
    queryKey: ['presence', mapId],
    queryFn: () => api<CharacterPresenceDto[]>(buildPath(routes.tracking.characters.path, { mapId })),
    refetchInterval: 30_000,
  });
  const { seed } = store;
  useEffect(() => {
    if (presence.data) seed((s) => seedCharacters(s, presence.data));
  }, [presence.data, seed]);
  return presence;
}

/** Wanderer's Local widget options, kept with my preferences. */
export interface LocalOptions {
  showOffline: boolean;
  /** The ship's own name instead of its type. */
  showShipName: boolean;
}

export const LOCAL_DEFAULTS: LocalOptions = { showOffline: false, showShipName: false };

const isLocalOptions = (v: unknown): v is LocalOptions =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export function useLocalOptions() {
  return usePreference<LocalOptions>('local', LOCAL_DEFAULTS, isLocalOptions);
}

/**
 * The Local section's one menu: which of my characters this map tracks (members), and how the
 * list shows pilots.
 */
export function LocalMenu({
  mapId,
  myCharacters,
  tracked,
  canTrack,
  onChanged,
}: {
  mapId: string;
  myCharacters: CharacterDto[];
  tracked: ReadonlySet<number>;
  canTrack: boolean;
  onChanged(): Promise<unknown>;
}) {
  const toast = useToast();
  const [pending, setPending] = useState<number | null>(null);
  const [options, setOptions] = useLocalOptions();
  const setTracking = async (characterId: number, on: boolean) => {
    setPending(characterId);
    try {
      await api(buildPath(routes.tracking.set.path, { mapId }), {
        method: 'PUT',
        json: { characterId, tracked: on },
      });
      await onChanged();
    } catch (e) {
      toast({
        title: 'Tracking did not change',
        description: e instanceof ApiError ? e.message : 'Network error',
        tone: 'danger',
      });
    } finally {
      setPending(null);
    }
  };
  const keepOpen = (e: Event) => e.preventDefault();
  return (
    <Menu>
      <MenuTrigger asChild>
        <IconButton size="sm" label="Local: tracking and options" tooltipSide="left" icon={<Radio />} />
      </MenuTrigger>
      <MenuContent>
        {canTrack && myCharacters.length > 0 && (
          <>
            <MenuLabel>Track on this map</MenuLabel>
            {myCharacters.map((c) => (
              <MenuCheckboxItem
                key={c.id}
                checked={tracked.has(c.id)}
                disabled={(!c.tokenValid && !tracked.has(c.id)) || pending === c.id}
                onCheckedChange={(on) => void setTracking(c.id, on === true)}
                onSelect={keepOpen}
              >
                {c.tokenValid ? c.name : `${c.name} (sign-in expired)`}
              </MenuCheckboxItem>
            ))}
            <MenuSeparator />
          </>
        )}
        <MenuLabel>Show</MenuLabel>
        <MenuCheckboxItem
          checked={options.showOffline}
          onCheckedChange={(on) => setOptions({ showOffline: on === true })}
          onSelect={keepOpen}
        >
          Offline pilots
        </MenuCheckboxItem>
        <MenuCheckboxItem
          checked={options.showShipName}
          onCheckedChange={(on) => setOptions({ showShipName: on === true })}
          onSelect={keepOpen}
        >
          Ship names instead of types
        </MenuCheckboxItem>
      </MenuContent>
    </Menu>
  );
}

/** The viewer's standing towards a pilot: the character's own, else its corporation's, else its alliance's. */
export function pilotStanding(
  pilot: Pick<CharacterPresenceDto, 'characterId' | 'corporationId' | 'allianceId'>,
  standings: ReadonlyMap<number, number>,
): number | undefined {
  for (const id of [pilot.characterId, pilot.corporationId, pilot.allianceId])
    if (id != null && standings.has(id)) return standings.get(id);
  return undefined;
}

const openOutside = (url: string) => window.open(url, '_blank', 'noopener,noreferrer');

/** Pilots in Local: online ones, or everyone with "Offline pilots" on. */
export function localPilots(
  here: readonly CharacterPresenceDto[],
  showOffline: boolean,
): CharacterPresenceDto[] {
  return showOffline ? [...here] : here.filter((c) => c.online);
}

/**
 * Tracked characters in the selected system, one `PilotRow` each as in Wanderer: portrait, name,
 * the alliance's ticker (else the corporation's), the ship's type (or name) muted and its icon.
 * Mine first, then online, then offline (shown only on request).
 */
export function LocalSection({
  here,
  mine,
  expired = new Set(),
}: {
  here: CharacterPresenceDto[];
  mine: ReadonlySet<number>;
  /** My characters whose sign-in expired: their place here is stale. */
  expired?: ReadonlySet<number>;
}) {
  const [options] = useLocalOptions();
  const groups = useEveEntities(here.flatMap((c) => [c.corporationId, c.allianceId]));
  const ships = useShipTypes(here.map((c) => c.shipTypeId));
  const shown = localPilots(here, options.showOffline);
  if (shown.length === 0) return <p className={styles.empty}>Nobody here</p>;
  const sorted = shown.sort(
    (a, b) =>
      Number(mine.has(b.characterId)) - Number(mine.has(a.characterId)) ||
      Number(b.online) - Number(a.online) ||
      a.name.localeCompare(b.name),
  );
  return (
    <ul className={styles.pilots}>
      {sorted.map((c) => {
        const group = c.allianceId
          ? groups.byId.get(c.allianceId)
          : c.corporationId
            ? groups.byId.get(c.corporationId)
            : undefined;
        const type = c.shipTypeId !== null ? ships.get(c.shipTypeId)?.name : undefined;
        const ship = (options.showShipName ? (c.shipName ?? type) : (type ?? c.shipName)) ?? 'Ship unknown';
        return (
          <PilotRow
            key={c.characterId}
            pilot={c}
            group={group}
            ship={ship}
            shipType={type}
            mine={mine.has(c.characterId)}
            stale={expired.has(c.characterId)}
          />
        );
      })}
    </ul>
  );
}

/**
 * Where a pilot is ("Whatever Bay Forward Operating Staging (Home)"): the system's name gives way
 * first, cut and then dropped when the row is narrow, its label in brackets stays; the whole place
 * in the tooltip. The pilot's name never gives way to it.
 */
function PilotPlace({ where }: { where: string }) {
  const [, name, label] = /^(.*?)\s*(\([^()]*\))?$/.exec(where) ?? [where, where, undefined];
  return (
    <Tooltip content={where}>
      <span className={styles.pilotPlace} tabIndex={0}>
        {name && <span className={styles.pilotPlaceName}>{name}</span>}
        {label && <span className={styles.pilotPlaceLabel}>{label}</span>}
      </span>
    </Tooltip>
  );
}

/**
 * One pilot on one line, the same row in Local and in On the map: portrait, name, the alliance's
 * ticker (else the corporation's) muted, then what the list says of them (the ship's type or name
 * in Local, the place in On the map), a mark when docked, the ship's icon with its type on hover,
 * and the links. With `onSelect` the name is a button (On the map: centre the map on the pilot).
 */
export function PilotRow({
  pilot: c,
  group,
  ship,
  shipType,
  where,
  mine = false,
  stale = false,
  onSelect,
}: {
  pilot: CharacterPresenceDto;
  /** The alliance (else the corporation): its ticker on the line, its name on hover. */
  group?: { name?: string | null; ticker?: string | null } | undefined;
  /** What the line says of the ship: its type or its own name. */
  ship: string;
  /** The ship's type, for its icon. */
  shipType?: string | undefined;
  /** Where the pilot is ("Whatever Bay (Home)"), said instead of the ship. */
  where?: string | undefined;
  mine?: boolean;
  /** One of my characters whose sign-in expired: its place is stale. */
  stale?: boolean;
  onSelect?: (() => void) | undefined;
}) {
  const links = characterLinks(c.characterId);
  const said = where ?? (c.online ? ship : undefined);
  const text = (
    <>
      <span className={styles.pilotName}>
        {c.name}
        {mine && <span className="sr-only"> (you)</span>}
      </span>
      {group?.ticker && (
        <Tooltip content={group.name ?? group.ticker}>
          <span className={styles.pilotGroup}>[{group.ticker}]</span>
        </Tooltip>
      )}
    </>
  );
  return (
    <li className={styles.pilot} data-mine={mine || undefined} data-online={c.online}>
      <CharacterAvatar id={c.characterId} name={c.name} size={18} />
      {onSelect ? (
        <button type="button" className={cx(styles.pilotText, styles.pilotSelect)} onClick={onSelect}>
          {text}
        </button>
      ) : (
        <span className={styles.pilotText}>{text}</span>
      )}
      {stale ? (
        <span className="error">Sign-in expired</span>
      ) : (
        <span className={styles.pilotShip}>
          {where !== undefined ? (
            <PilotPlace where={where} />
          ) : (
            said && <span className={styles.pilotShipName}>{said}</span>
          )}
          {c.online && c.docked && (
            <Tooltip content="Docked">
              <span className={styles.pilotDocked} tabIndex={0}>
                <Building2 role="img" aria-label="Docked" />
              </span>
            </Tooltip>
          )}
          {c.online && c.shipTypeId !== null && (
            <Tooltip content={shipType ?? ship}>
              <img
                src={shipIconUrl(c.shipTypeId)}
                alt={shipType ?? ship}
                width={18}
                height={18}
                tabIndex={0}
              />
            </Tooltip>
          )}
        </span>
      )}
      <Menu>
        <MenuTrigger asChild>
          <IconButton
            size="sm"
            variant="ghost"
            className={styles.pilotMore}
            label={`Links for ${c.name}`}
            tooltip={false}
            icon={<MoreHorizontal />}
          />
        </MenuTrigger>
        <MenuContent align="end">
          <MenuItem icon={<ExternalLink />} onSelect={() => openOutside(links.zkill)}>
            zKillboard
          </MenuItem>
          <MenuItem icon={<ExternalLink />} onSelect={() => openOutside(links.evewho)}>
            EveWho
          </MenuItem>
        </MenuContent>
      </Menu>
    </li>
  );
}
