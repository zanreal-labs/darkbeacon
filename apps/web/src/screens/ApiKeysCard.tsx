'use client';

import { useState } from 'react';
import { ChevronDown, KeyRound, Plus } from 'lucide-react';
import type { ApiKeyDto } from '@darkbeacon/shared';
import { useApiKeys } from '../lib/api-keys';
import { useMaps } from '../lib/maps';
import { isInstanceAdmin, useMe } from '../lib/session';
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardFooter,
  CardHeader,
  EmptyState,
  ErrorState,
  SkeletonRows,
} from '../ui';
import { ApiDocsLink, KeyList, NewKeyDialog, shownToken, TokenDialog, type ShownToken } from './ApiKeyParts';
import settings from './settings.module.css';
import styles from './apiKeys.module.css';

/** What the hidden keys are, for the button that shows them. */
function inactiveWord(keys: readonly ApiKeyDto[]): string {
  const revoked = keys.some((k) => k.status === 'revoked');
  const expired = keys.some((k) => k.status === 'expired');
  return revoked && expired ? 'revoked and expired' : expired ? 'expired' : 'revoked';
}

/**
 * Personal access tokens on the account page: list, make, rotate and revoke. Only working keys
 * are listed; revoked and expired ones wait behind a button under the list.
 */
export function ApiKeysCard() {
  const me = useMe();
  const maps = useMaps();
  const keys = useApiKeys();
  const [creating, setCreating] = useState(false);
  const [shown, setShown] = useState<ShownToken | null>(null);
  const [showInactive, setShowInactive] = useState(false);
  const active = keys.data?.filter((k) => k.status === 'active') ?? [];
  const inactive = keys.data?.filter((k) => k.status !== 'active') ?? [];
  const any = active.length > 0;
  const newKey = (variant: 'primary' | 'secondary', size?: 'sm') => (
    <Button variant={variant} size={size} icon={<Plus />} onClick={() => setCreating(true)}>
      New key
    </Button>
  );

  return (
    <Card>
      <CardHeader
        title="API keys"
        description="Let scripts, bots and other tools use Darkbeacon as you. A key never does more than you can."
        actions={any && newKey('primary', 'sm')}
      />
      <CardBody flush>
        {keys.isPending ? (
          <SkeletonRows count={2} />
        ) : keys.isError ? (
          <ErrorState compact error={keys.error} onRetry={() => void keys.refetch()} />
        ) : (
          <>
            {any ? (
              <KeyList keys={active} scope="own" everyMap="all your maps" canRotate={() => true} />
            ) : (
              <EmptyState
                compact
                icon={<KeyRound />}
                title="No API keys"
                description="Make one for a script or a tool that reads or edits your maps."
                actions={newKey('primary')}
              />
            )}
            {inactive.length > 0 && (
              <div className={styles.inactive} data-open={showInactive || undefined}>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-expanded={showInactive}
                  trailingIcon={<ChevronDown className={styles.inactiveChevron} />}
                  onClick={() => setShowInactive(!showInactive)}
                >
                  {showInactive ? 'Hide' : 'Show'} {inactiveWord(inactive)}
                  <Badge>{inactive.length}</Badge>
                </Button>
                {showInactive && (
                  <div className={styles.inactiveList}>
                    <KeyList keys={inactive} scope="own" everyMap="all your maps" canRotate={() => false} />
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </CardBody>
      <CardFooter>
        <span className={settings.footerNote}>A token is shown once, when the key is made or rotated.</span>
        <ApiDocsLink />
      </CardFooter>
      <NewKeyDialog
        open={creating}
        onOpenChange={setCreating}
        kind="pat"
        maps={maps.data ?? []}
        isAdmin={isInstanceAdmin(me.data)}
        onCreated={(created) => setShown(shownToken(created))}
      />
      <TokenDialog shown={shown} onClose={() => setShown(null)} />
    </Card>
  );
}
