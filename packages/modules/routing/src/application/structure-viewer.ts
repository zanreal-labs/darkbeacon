import type { PilotDirectory, SearchGroup, StructureViewer } from '../ports/index.js';

/** A viewer with the group each of its characters searches for. */
export interface AccountStructureViewer extends StructureViewer {
  characters: Array<{ id: number; name: string }>;
  groupOf(characterId: number): SearchGroup;
}

/**
 * Who an account is to structure searches: its characters, and the corporations and alliances
 * they are in (as identity last read them), so it reads what its alliance (else corporation)
 * found, and each of its characters searches for its own group.
 */
export async function structureViewer(
  pilots: Pick<PilotDirectory, 'charactersOf' | 'affiliation'>,
  accountId: string,
): Promise<AccountStructureViewer> {
  const characters = await pilots.charactersOf(accountId);
  const groups = new Map<number, SearchGroup>();
  await Promise.all(
    characters.map(async (c) => {
      const a = await pilots.affiliation(c.id).catch(() => null);
      groups.set(c.id, { corporationId: a?.corporationId ?? null, allianceId: a?.allianceId ?? null });
    }),
  );
  const ids = (pick: (g: SearchGroup) => number | null) => [
    ...new Set([...groups.values()].flatMap((g) => (pick(g) === null ? [] : [pick(g)!]))),
  ];
  return {
    characters,
    characterIds: characters.map((c) => c.id),
    corporationIds: ids((g) => g.corporationId),
    allianceIds: ids((g) => g.allianceId),
    groupOf: (id) => groups.get(id) ?? { corporationId: null, allianceId: null },
  };
}

/** The viewer a group's searches are shared with: its alliance, else its corporation. */
export function groupViewer(group: SearchGroup): StructureViewer {
  return group.allianceId !== null
    ? { characterIds: [], corporationIds: [], allianceIds: [group.allianceId] }
    : {
        characterIds: [],
        corporationIds: group.corporationId === null ? [] : [group.corporationId],
        allianceIds: [],
      };
}
