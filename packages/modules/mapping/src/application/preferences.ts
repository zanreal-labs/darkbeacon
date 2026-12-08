import { requireAccount, requireMapRole, type Actor, type Clock, type MapAccess } from '@darkbeacon/core';
import {
  normalizeSiteCheck,
  type MapPreferencesDto,
  type UpdateMapPreferencesRequest,
} from '@darkbeacon/shared';
import type { MapPreferences } from '../domain/map.js';
import type { MapPreferenceRepository } from '../ports/index.js';

export interface MapPreferencePorts {
  preferences: MapPreferenceRepository;
  access: MapAccess;
  clock: Clock;
}

const toDto = ({
  viewport,
  bookmarkTemplate,
  bookmarkOrder,
  homeSystemId,
  siteChecks,
  updatedAt,
}: MapPreferences): MapPreferencesDto => ({
  viewport,
  bookmarkTemplate,
  bookmarkOrder: bookmarkOrder ?? null,
  homeSystemId: homeSystemId ?? null,
  siteChecks: siteChecks ?? [],
  updatedAt,
});

const EMPTY: MapPreferencesDto = {
  viewport: null,
  bookmarkTemplate: null,
  bookmarkOrder: null,
  homeSystemId: null,
  siteChecks: [],
  updatedAt: 0,
};

/**
 * An account's own view of a map: where it last left the canvas, its bookmark label template, its
 * own `{n}` order, and its site checks with the home system they count from.
 * Any role that can see the map may keep one; it is private, so no events are published.
 */
export class MapPreferenceUseCases {
  constructor(private readonly ports: MapPreferencePorts) {}

  async get(actor: Actor | null, mapId: string): Promise<MapPreferencesDto> {
    const account = requireAccount(actor);
    await requireMapRole(this.ports.access, account, mapId, 'viewer');
    const stored = await this.ports.preferences.find(mapId, account.id);
    return stored ? toDto(stored) : EMPTY;
  }

  async update(
    actor: Actor | null,
    mapId: string,
    request: UpdateMapPreferencesRequest,
  ): Promise<MapPreferencesDto> {
    const account = requireAccount(actor);
    await requireMapRole(this.ports.access, account, mapId, 'viewer');
    const current = await this.ports.preferences.find(mapId, account.id);
    const next: MapPreferences = {
      mapId,
      accountId: account.id,
      viewport: request.viewport !== undefined ? request.viewport : (current?.viewport ?? null),
      bookmarkTemplate:
        request.bookmarkTemplate !== undefined
          ? request.bookmarkTemplate
          : (current?.bookmarkTemplate ?? null),
      bookmarkOrder:
        request.bookmarkOrder !== undefined ? request.bookmarkOrder : (current?.bookmarkOrder ?? null),
      homeSystemId:
        request.homeSystemId !== undefined ? request.homeSystemId : (current?.homeSystemId ?? null),
      siteChecks: request.siteChecks?.map(normalizeSiteCheck) ?? current?.siteChecks ?? [],
      updatedAt: this.ports.clock.now(),
    };
    await this.ports.preferences.save(next);
    return toDto(next);
  }
}
