import type { ConnectionDto, SignatureDto } from '@darkbeacon/shared';

/** A bubbled hole, as the connection it sits on tells about it. */
export interface BubbledHole {
  signatureId: string;
  eveId: string;
  /** The system the hole leads to (the other end of the connection). */
  leadsTo: number;
}

export type BubbledEnds = { source: BubbledHole[]; target: BubbledHole[] };

export interface BubbleSpots {
  /** Bubbled holes by connection, at the end of the system they were scanned in. */
  onEdges: Map<string, BubbledEnds>;
  /** Systems with a bubbled signature that is not linked to a connection of theirs: the node marker. */
  atNodes: Set<number>;
}

/**
 * Where each bubbled signature is drawn. One that is linked to a connection touching its system
 * goes to that connection's end at the system (the ring on the edge), so with several edges
 * leaving one node the ring sits on the hole's own; anything else keeps the marker on the node.
 */
export function bubbleSpots(
  signatures: Iterable<SignatureDto>,
  connections: ReadonlyMap<string, ConnectionDto>,
): BubbleSpots {
  const onEdges = new Map<string, BubbledEnds>();
  const atNodes = new Set<number>();
  for (const s of signatures) {
    if (!s.bubbled) continue;
    const c = s.connectionId ? connections.get(s.connectionId) : undefined;
    if (!c || (c.source !== s.solarSystemId && c.target !== s.solarSystemId)) {
      atNodes.add(s.solarSystemId);
      continue;
    }
    const end = c.source === s.solarSystemId ? 'source' : 'target';
    const ends = onEdges.get(c.id) ?? { source: [], target: [] };
    ends[end].push({
      signatureId: s.id,
      eveId: s.eveId,
      leadsTo: end === 'source' ? c.target : c.source,
    });
    onEdges.set(c.id, ends);
  }
  return { onEdges, atNodes };
}
