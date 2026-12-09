'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { ArrowLeft, Check, KeyRound } from 'lucide-react';
import type { CharacterDto } from '@darkbeacon/shared';
import { GrantAccessButton } from '../components/AccessPrompt';
import { grantHref, needsAccess, UNLOCKS_LINE } from '../lib/access';
import { startGrant } from '../lib/grant';
import { useMe, useProviders } from '../lib/session';
import { usePageView } from '../lib/useTelemetry';
import {
  Button,
  Callout,
  Card,
  CardBody,
  CharacterAvatar,
  EmptyState,
  IconButton,
  Page,
  Row,
  Rows,
  Stack,
} from '../ui';
import styles from './AccessPage.module.css';

/**
 * `/characters/access`: every character, each with "All access" or Grant access (EVE's sign-in at
 * once, asking for every optional access and what it has). With two or more lacking, Grant access
 * to all signs them in one after the other. `?character=` shows one character the same way.
 */
export function AccessPage() {
  usePageView('characters');
  const params = useSearchParams();
  const me = useMe();
  const eve = useProviders().data?.eve ?? true;
  const all = me.data?.characters ?? [];
  const one = all.find((c) => c.id === Number(params.get('character')));
  const characters = one ? [one] : all;
  const lacking = all.filter(needsAccess);

  return (
    <Page width={640}>
      <header className={styles.head}>
        <IconButton asChild label="Characters" icon={<ArrowLeft />} size="sm">
          <Link href="/characters" />
        </IconButton>
        <h1 className={styles.title}>{one ? one.name : 'Access'}</h1>
      </header>
      <Stack>
        {params.get('auth_error') && (
          <Callout tone="danger" title="EVE did not grant it">
            {params.get('auth_error')}
          </Callout>
        )}
        {!one && eve && lacking.length >= 2 && (
          <div>
            <Button
              variant="primary"
              icon={<KeyRound />}
              onClick={() => startGrant(lacking.map((c) => c.id))}
            >
              Grant access to all
            </Button>
          </div>
        )}
        {characters.length === 0 ? (
          <EmptyState
            icon={<KeyRound />}
            title="No characters yet"
            description="Link an EVE character first."
            actions={
              <Button asChild variant="primary">
                <a href={grantHref('/characters')}>Link EVE character</a>
              </Button>
            }
          />
        ) : (
          <Card>
            <CardBody flush>
              <Rows aria-label="Characters">
                {characters.map((c) => (
                  <CharacterAccessRow
                    key={c.id}
                    character={c}
                    eve={eve}
                    primary={!!one || lacking.length === 1}
                  />
                ))}
              </Rows>
            </CardBody>
          </Card>
        )}
        <p className={styles.unlocks}>{UNLOCKS_LINE}.</p>
      </Stack>
    </Page>
  );
}

function CharacterAccessRow({
  character: c,
  eve,
  primary,
}: {
  character: CharacterDto;
  eve: boolean;
  primary: boolean;
}) {
  return (
    <Row
      leading={<CharacterAvatar id={c.id} name={c.name} size={32} />}
      title={<span>{c.name}</span>}
      meta={!c.tokenValid ? <span className="error">Sign-in expired</span> : undefined}
      actions={
        needsAccess(c) ? (
          eve && <GrantAccessButton characterIds={[c.id]} variant={primary ? 'primary' : 'secondary'} />
        ) : (
          <span className={styles.all}>
            <Check aria-hidden />
            All access
          </span>
        )
      }
    />
  );
}
