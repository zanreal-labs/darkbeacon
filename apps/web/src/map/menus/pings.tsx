'use client';

import { Megaphone, X } from 'lucide-react';
import type { MapPingDto } from '@darkbeacon/shared';
import type { MenuItem } from '../../components/ContextMenu';

export interface PingMenuContext {
  solarSystemId: number;
  /** May change the map (a rally kept from before is cancelled by whoever may). */
  canEdit: boolean;
  /** May ping the map (every member unless its admins chose otherwise; its FCs whatever their role). */
  canPing: boolean;
  /** Opens the map's alert composer with this system chosen. */
  onPing(): void;
  /** A rally the API or a Wanderer import still keeps on this system (rallies left the screen). */
  rally?: MapPingDto | undefined;
  onCancelRally?(pingId: string): void;
}

/**
 * Pinging from a system's menu: "Ping about this system" opens the alert composer with it chosen
 * (a preset that needs a system, or a message of one's own). A rally kept from before pings
 * replaced rallies can still be cancelled on its system, which it otherwise keeps on the map.
 */
export function pingMenuItems(ctx: PingMenuContext): MenuItem[] {
  const items: MenuItem[] = ctx.canPing
    ? [{ kind: 'action', label: 'Ping about this system…', icon: <Megaphone />, onSelect: ctx.onPing }]
    : [];
  const rally = ctx.rally;
  if (ctx.canEdit && rally && rally.solarSystemId === ctx.solarSystemId && ctx.onCancelRally)
    items.push({
      kind: 'action',
      label: 'Cancel the old rally',
      icon: <X />,
      onSelect: () => ctx.onCancelRally!(rally.id),
    });
  return items;
}
