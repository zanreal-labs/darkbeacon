import { parseStream, type DomainEvent } from '@darkbeacon/core';
import type { MappingPorts } from '@darkbeacon/mapping';
import type { Inbox } from '@darkbeacon/notifications';
import { isEventOfType, pingPlace, siteAlertOf, type SignatureDto } from '@darkbeacon/shared';

/**
 * The map's site alerts (`MapSettings.siteAlerts`, set by its admins): a site whose name has one
 * of them in it, scanned on the map (added, or named by a later scan), tells everyone on the map
 * once, in the bell and through Discord's Site alerts. The same signature named again, or scanned
 * again, says nothing new.
 */
export async function tellSiteAlert(
  event: DomainEvent,
  deps: { ports: Pick<MappingPorts, 'maps' | 'systems' | 'connections' | 'universe'>; inbox: Inbox },
): Promise<void> {
  if (!isEventOfType(event, 'signature.added') && !isEventOfType(event, 'signature.updated')) return;
  const stream = parseStream(event.stream);
  if (stream?.kind !== 'map') return;
  const signature = event.data as SignatureDto;
  const map = await deps.ports.maps.findById(stream.id);
  if (!map || map.deletedAt) return;
  const alert = siteAlertOf(signature, map.settings.siteAlerts);
  if (!alert) return;
  const [systems, connections] = await Promise.all([
    deps.ports.systems.list(map.id),
    deps.ports.connections.list(map.id),
  ]);
  const place = pingPlace(signature.solarSystemId, {
    systems,
    connections,
    systemLabels: map.systemLabels,
    nameOf: (id) => deps.ports.universe.getSystem(id)?.name,
  });
  const by = signature.updatedBy ?? signature.createdBy ?? null;
  await deps.inbox.raiseOnce(
    {
      mapId: map.id,
      kind: 'site',
      severity: 'info',
      title: signature.name ?? alert,
      body: `${signature.eveId} in ${place}`,
      url: null,
      author: by?.name ?? null,
      solarSystemId: signature.solarSystemId,
      data: { signatureId: signature.id, alert },
    },
    (earlier) => earlier.data?.signatureId === signature.id,
  );
}
