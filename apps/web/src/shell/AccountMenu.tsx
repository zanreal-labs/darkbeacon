'use client';

import { useRouter } from 'next/navigation';
import { KeyRound, LogOut, Palette, Plus, Settings, Sparkles, UsersRound } from 'lucide-react';
import type { MeDto } from '@darkbeacon/shared';
import { accessHref, activeCharacter, lockedFeatures } from '../lib/access';
import { accountImage } from '../lib/account';
import { charactersNeedingAttention, relinkHref } from '../lib/scope-health';
import { useLogout, useMe, useProviders } from '../lib/session';
import {
  Avatar,
  Badge,
  CharacterAvatar,
  Menu,
  MenuButton,
  MenuContent,
  MenuGroup,
  MenuItem,
  MenuSeparator,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
  MenuTrigger,
} from '../ui';
import { SupportMenuItems } from './HelpMenu';
import { ThemeRadioItems } from './ThemeMenu';
import styles from './AppShell.module.css';

export const ROLE_LABEL = { owner: 'Owner', admin: 'Admin', user: 'Member' } as const;

/** Links a character (again) through EVE SSO; see `relinkHref`, which also keeps extras. */
export function eveLinkHref(returnTo = '/characters'): string {
  return relinkHref(returnTo);
}

/**
 * Avatar button with the account, its EVE characters behind one Characters row (a submenu; on a
 * phone it opens over the menu, with a back row) and sign out. `me` is the server's copy.
 */
export function AccountMenu({ me: rendered }: { me: MeDto }) {
  const router = useRouter();
  const logout = useLogout();
  const providers = useProviders();
  const me = useMe().data ?? rendered;
  const { account, characters } = me;
  const main = characters.find((c) => c.id === account.mainCharacterId);
  // What the active character's EVE access could still unlock, on its Access page.
  const active = activeCharacter(me);
  const locked = active && providers.data?.eve ? lockedFeatures(active) : [];
  // Characters whose sign-in needs linking again: the Characters row says so before it opens.
  const attention = charactersNeedingAttention(me);
  const relink = attention.length > 0 && (
    <Badge tone={attention.some((a) => a.expired) ? 'danger' : 'warning'}>Re-link</Badge>
  );

  const characterRows = (
    <>
      <MenuGroup>
        {characters.length === 0 && <div className={styles.menuNote}>No characters linked yet.</div>}
        {characters.map((c) => (
          <MenuItem
            key={c.id}
            icon={<CharacterAvatar id={c.id} name={c.name} size={20} />}
            onSelect={() => router.push('/characters')}
          >
            <span className={styles.menuCharacter}>
              {c.name}
              {c.id === main?.id && <Badge tone="accent">Main</Badge>}
              {!c.tokenValid && <Badge tone="danger">Re-link</Badge>}
              {c.tokenValid && (c.missingScopes?.length ?? 0) > 0 && <Badge tone="warning">Re-link</Badge>}
            </span>
          </MenuItem>
        ))}
        {active && locked.length > 0 && (
          <MenuItem icon={<KeyRound />} onSelect={() => router.push(accessHref(active.id))}>
            <span className={styles.menuCharacter}>
              Unlock more features
              <Badge tone="accent">{locked.length}</Badge>
            </span>
          </MenuItem>
        )}
      </MenuGroup>
      {providers.data?.eve && (
        <>
          <MenuSeparator />
          <MenuButton icon={<Plus />} href={eveLinkHref()}>
            Link character
          </MenuButton>
        </>
      )}
    </>
  );
  const charactersLabel = (
    <span className={styles.menuCharacter}>
      Characters
      {relink}
    </span>
  );
  const count = characters.length > 0 ? characters.length : undefined;

  return (
    <Menu>
      <MenuTrigger className={styles.accountTrigger} aria-label={`Account: ${account.name}`}>
        <Avatar src={accountImage(me)} name={account.name} size={28} />
      </MenuTrigger>
      <MenuContent className={styles.accountMenu}>
        <div className={styles.accountHeader}>
          <Avatar src={accountImage(me)} name={account.name} size={36} />
          <div className={styles.accountHeading}>
            <strong>{account.name}</strong>
            <span className="muted">{ROLE_LABEL[account.instanceRole]}</span>
          </div>
        </div>
        <MenuSeparator />
        <MenuSub>
          <MenuSubTrigger icon={<UsersRound />} trailing={count}>
            {charactersLabel}
          </MenuSubTrigger>
          <MenuSubContent className={styles.charactersMenu} inPlaceOnPhone="Characters">
            {characterRows}
          </MenuSubContent>
        </MenuSub>
        <MenuSeparator />
        <MenuItem icon={<Settings />} onSelect={() => router.push('/account')}>
          Account settings
        </MenuItem>
        <MenuSub>
          <MenuSubTrigger icon={<Palette />} className={styles.phoneOnly}>
            Theme
          </MenuSubTrigger>
          <MenuSubContent inPlaceOnPhone="Theme">
            <ThemeRadioItems />
          </MenuSubContent>
        </MenuSub>
        <MenuItem icon={<Sparkles />} onSelect={() => router.push('/changelog')}>
          What&apos;s new
        </MenuItem>
        <SupportMenuItems />
        <MenuItem
          icon={<LogOut />}
          onSelect={() => logout.mutate(undefined, { onSuccess: () => router.replace('/login') })}
        >
          Sign out
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}
