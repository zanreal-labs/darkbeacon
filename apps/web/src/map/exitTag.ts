import { DEFAULT_TAGS, type ConnectionDto, type LabelDto } from '@darkbeacon/shared';

/** Known space (high, low, null, Pochven): the SDE's 30xxxxxx systems. */
const isKnownSpace = (id: number) => id >= 30_000_000 && id < 31_000_000;
/** Wormhole space (J-space, Thera, the C13s, Drifter holes): the SDE's 31xxxxxx systems. */
const isWormholeSpace = (id: number) => id >= 31_000_000 && id < 32_000_000;

/**
 * The known-space systems a wormhole connection on the map leads into from wormhole space: the
 * exits. A system is one only while such a connection is on the map.
 */
export function exitSystems(connections: Iterable<ConnectionDto>): Set<number> {
  const exits = new Set<number>();
  for (const c of connections) {
    if (c.type !== 'wormhole') continue;
    if (isKnownSpace(c.source) && isWormholeSpace(c.target)) exits.add(c.source);
    else if (isKnownSpace(c.target) && isWormholeSpace(c.source)) exits.add(c.target);
  }
  return exits;
}

const DEFAULT_EXIT = DEFAULT_TAGS.find((t) => t.id === 'exit')!;

/** The map's Exit tag (by its id, else its name), or the default one when the map has none. */
export function exitTagOf(tags: readonly LabelDto[]): LabelDto {
  return (
    tags.find((t) => t.id === DEFAULT_EXIT.id) ??
    tags.find((t) => t.name.trim().toLowerCase() === 'exit') ??
    DEFAULT_EXIT
  );
}

/** A system's Tags with Exit added (last) when it is an exit and does not carry it already. */
export function withExit(own: readonly LabelDto[], exit: boolean, tags: readonly LabelDto[]): LabelDto[] {
  if (!exit) return [...own];
  const tag = exitTagOf(tags);
  return own.some((t) => t.id === tag.id) ? [...own] : [...own, tag];
}
