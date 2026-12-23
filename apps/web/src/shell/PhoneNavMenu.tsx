'use client';

import { useRouter } from 'next/navigation';
import { BookOpen, Map as MapIcon, Menu as MenuIcon, Settings, Shield, UsersRound } from 'lucide-react';
import type { MeDto } from '@darkbeacon/shared';
import { useCachedData } from '../lib/maps';
import { isInstanceAdmin, meKey } from '../lib/session-keys';
import { openWormholeReference } from '../reference/open';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '../ui';
import { JumpIcon } from './JumpIcon';
import { useMapSettingsEntry } from './MapSettingsButton';
import { useMapTools } from './MapTools';
import styles from './AppShell.module.css';

/**
 * The rail on phones: a menu button at the left of the top bar with everything the rail has (the
 * map, the planner, characters, wormhole types, the open map's tools, map settings, admin), on every page, the map too
 * (where the tab bar gives way to the map).
 */
export function PhoneNavMenu() {
  const router = useRouter();
  const settings = useMapSettingsEntry();
  const tools = useMapTools();
  const me = useCachedData<MeDto | null>(meKey);
  return (
    <Menu>
      <MenuTrigger className={styles.phoneNav} aria-label="Menu">
        <MenuIcon />
      </MenuTrigger>
      <MenuContent align="start" className={styles.phoneNavMenu}>
        <MenuItem icon={<MapIcon />} onSelect={() => router.push('/')}>
          Map
        </MenuItem>
        <MenuItem icon={<JumpIcon />} onSelect={() => router.push('/jump')}>
          Planner
        </MenuItem>
        <MenuItem icon={<UsersRound />} onSelect={() => router.push('/characters')}>
          Characters
        </MenuItem>
        <MenuItem icon={<BookOpen />} onSelect={() => openWormholeReference()}>
          Wormhole types
        </MenuItem>
        {tools.length > 0 && <MenuSeparator />}
        {tools.map((t) => (
          <MenuItem key={t.label} icon={t.icon} onSelect={t.open}>
            {t.label}
          </MenuItem>
        ))}
        <MenuSeparator />
        <MenuItem
          icon={<Settings />}
          onSelect={() => (settings.kind === 'open' ? settings.show() : router.push(settings.href))}
        >
          Map settings
        </MenuItem>
        {isInstanceAdmin(me) && (
          <MenuItem icon={<Shield />} onSelect={() => router.push('/admin')}>
            Admin
          </MenuItem>
        )}
      </MenuContent>
    </Menu>
  );
}
