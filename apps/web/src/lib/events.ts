/** The events a webhook or a plugin listens to, as a person reads them (never `system.*`). */
export const EVENT_GROUPS = [
  { value: 'system.*', label: 'Systems', hint: 'Added, changed, removed' },
  { value: 'connection.*', label: 'Connections', hint: 'Added, changed, removed, passages' },
  { value: 'signature.*', label: 'Signatures', hint: 'Added, changed, removed' },
  { value: 'character.*', label: 'Characters', hint: 'Jumps, ships, online' },
  { value: 'system_labels.changed', label: 'Labels', hint: 'The list of labels changed' },
  { value: 'labels.changed', label: 'Tags', hint: 'The list of tags changed' },
  { value: 'map.*', label: 'Map', hint: 'Settings changed' },
  { value: 'access.*', label: 'Access', hint: 'Rules and roles' },
  { value: 'ping.*', label: 'Pings', hint: 'Created and removed' },
  { value: 'kill.*', label: 'Kills', hint: 'Ships and pods destroyed in the chain' },
] as const;

/** Events only plugins listen to (a webhook cannot pick them). */
const PLUGIN_EVENTS: Record<string, string> = {
  'routes.*': 'Routes',
  'notification.*': 'Notifications',
};

/** One event or group of events in words: "system.*" -> "Systems". */
export function eventLabel(event: string): string {
  if (event === '*') return 'All events';
  const known = EVENT_GROUPS.find((g) => g.value === event)?.label ?? PLUGIN_EVENTS[event];
  if (known) return known;
  const words = event.replace(/[._*]+/g, ' ').trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : 'All events';
}

/** A list of events in words; "*" alone is "All events". */
export function eventsLabel(events: readonly string[]): string[] {
  if (events.includes('*')) return ['All events'];
  return events.map(eventLabel);
}
