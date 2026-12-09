/** The two ends of a route, as indexes into the star model. */
export interface Endpoints {
  origin: number | null;
  destination: number | null;
}

export type EndpointsAction =
  | { type: 'origin'; system: number | null }
  | { type: 'destination'; system: number | null }
  /** Both ends at once, as a reorder of the trip's points leaves them. */
  | { type: 'set'; origin: number | null; destination: number | null }
  | { type: 'clear' };

/**
 * Start and destination change together in one step, so a reorder is never seen half done. A system
 * picked for one end that is the other end leaves the other end empty (a route needs two systems).
 */
export function endpointsReducer(state: Endpoints, action: EndpointsAction): Endpoints {
  switch (action.type) {
    case 'origin':
      if (action.system === state.origin) return state;
      return {
        origin: action.system,
        destination: action.system !== null && action.system === state.destination ? null : state.destination,
      };
    case 'destination':
      if (action.system === state.destination) return state;
      return {
        origin: action.system !== null && action.system === state.origin ? null : state.origin,
        destination: action.system,
      };
    case 'set':
      return action.origin === state.origin && action.destination === state.destination
        ? state
        : { origin: action.origin, destination: action.destination };
    case 'clear':
      return state.origin === null && state.destination === null
        ? state
        : { origin: null, destination: null };
  }
}

/** The points of a trip: the start, the stops on the way (null: a picker still empty), the destination. */
export interface Trip {
  origin: number | null;
  stops: ReadonlyArray<number | null>;
  destination: number | null;
}

/**
 * The trip after any change (a point added, removed or moved): the last system in the list is
 * always the destination. A destination taken away (removed, or an empty picker moved below it)
 * passes to the last stop with a system; empty pickers after it go. A trip back to its start with
 * no stop left keeps only the start.
 */
export function settleTrip(trip: Trip): Trip {
  let stops = trip.stops;
  let destination = trip.destination;
  if (destination === null) {
    const last = stops.findLastIndex((s) => s !== null);
    destination = last < 0 ? null : stops[last]!;
    stops = last < 0 ? [] : stops.slice(0, last);
  }
  if (destination !== null && destination === trip.origin && stops.every((s) => s === null)) {
    destination = null;
    stops = [];
  }
  return stops === trip.stops && destination === trip.destination
    ? trip
    : { origin: trip.origin, stops, destination };
}
