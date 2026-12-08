'use client';

import { Copy, ExternalLink } from 'lucide-react';
import type { UniverseSystemDto } from '@darkbeacon/shared';
import type { MenuItem } from '../../components/ContextMenu';
import { dotlanUrl, type DotlanTarget } from '../canvas/prefs';
import { isWormholeSpace } from '../widgets/SystemDetails';

export interface LinksMenuContext {
  /** The system as the universe knows it; without it only the name can be copied. */
  info: UniverseSystemDto | undefined;
  /**
   * The name shown on the map (custom name or the real one), for "Copy name". The real name has
   * its own item in the system's menu ("Copy system name"), so this one is offered only when the
   * map shows another name, or when the universe does not know the system.
   */
  name: string;
  dotlan: DotlanTarget;
  onCopyName(): void;
}

const open = (url: string) => () => void window.open(url, '_blank', 'noopener,noreferrer');

/**
 * Links ▸ of a system's menu (Wanderer's fast system actions): zKillboard, Dotlan (where the
 * viewer's setting sends it), Anoikis for wormholes, and copying the name the map shows when it is
 * not the real one.
 */
export function linksMenu(ctx: LinksMenuContext): MenuItem[] {
  const { info } = ctx;
  const wormhole = isWormholeSpace(info);
  const items: MenuItem[] = [];
  if (info) {
    items.push(
      { kind: 'action', label: 'zKillboard', onSelect: open(`https://zkillboard.com/system/${info.id}/`) },
      {
        kind: 'action',
        label: 'Dotlan',
        onSelect: open(dotlanUrl(ctx.dotlan, { name: info.name, regionName: info.regionName, wormhole })),
      },
    );
    if (wormhole)
      items.push({
        kind: 'action',
        label: 'Anoikis',
        onSelect: open(`https://anoik.is/systems/${encodeURIComponent(info.name)}`),
      });
  }
  if (!info || ctx.name !== info.name) {
    if (info) items.push({ kind: 'separator' });
    items.push({ kind: 'action', label: 'Copy name', icon: <Copy />, onSelect: ctx.onCopyName });
  }
  return [{ kind: 'submenu', label: 'Links', icon: <ExternalLink />, items }];
}
