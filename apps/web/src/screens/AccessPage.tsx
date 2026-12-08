'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, Check, KeyRound, ShieldOff } from 'lucide-react';
import type { CharacterDto, OptionalEveScope } from '@darkbeacon/shared';
import {
  accessHref,
  authorizeExtras,
  authorizeHref,
  enabledFeatures,
  OPTIONAL_FEATURES,
  parseAdd,
  preselect,
  REQUIRED_FEATURES,
  revokeLoses,
} from '../lib/access';
import { useMe, useProviders } from '../lib/session';
import { usePageView } from '../lib/useTelemetry';
import {
  Badge,
  Button,
  Callout,
  Card,
  CardBody,
  CardFooter,
  CardHeader,
  CharacterAvatar,
  Checkbox,
  ConfirmDialog,
  EmptyState,
  Page,
  PageHeader,
  Select,
  Stack,
} from '../ui';
import styles from './AccessPage.module.css';

/**
 * A character's Access: everything its EVE sign-in can do for Darkbeacon, by feature, with what
 * it already allows. Ticking features and one button sign it in again once with all of them and
 * everything it had, so nothing granted is lost. Revoking stands apart at the bottom, behind a
 * confirmation that names what stops working. A feature that needs access links here with itself
 * ticked (`?add=`); `?next=` lists other characters to give the same selection, one sign-in each.
 */
export function AccessPage() {
  usePageView('characters');
  const router = useRouter();
  const params = useSearchParams();
  const me = useMe();
  const providers = useProviders();
  const characters = useMemo(() => me.data?.characters ?? [], [me.data]);
  const requested = Number(params.get('character'));
  const character =
    characters.find((c) => c.id === requested) ??
    characters.find((c) => c.id === me.data?.account.mainCharacterId) ??
    characters[0];
  const next = (params.get('next') ?? '')
    .split(',')
    .map(Number)
    .filter((id) => characters.some((c) => c.id === id) && id !== character?.id);

  if (!character)
    return (
      <Page width={760}>
        <PageHeader title="Access" />
        <EmptyState
          icon={<KeyRound />}
          title="No characters yet"
          description="Link an EVE character first; its access is set here afterwards."
          actions={
            <Button asChild variant="primary">
              <a href={authorizeHref('/characters', [])}>Link EVE character</a>
            </Button>
          }
        />
      </Page>
    );

  return (
    <Page width={760}>
      <PageHeader
        title="Access"
        description="What Darkbeacon may read or do for a character in EVE. One sign-in grants everything ticked."
        actions={
          <Button asChild variant="ghost" icon={<ArrowLeft />}>
            <Link href="/characters">Characters</Link>
          </Button>
        }
      />
      {params.get('auth_error') && (
        <Callout tone="danger" title="EVE did not grant it">
          {params.get('auth_error')} If EVE refused the sign-in, this server&apos;s EVE application may not
          allow one of the ticked features: tick fewer and try again.
        </Callout>
      )}
      <CharacterAccess
        key={`${character.id}:${params.get('add') ?? ''}`}
        character={character}
        characters={characters}
        add={parseAdd(params.get('add'))}
        next={next}
        eve={providers.data?.eve ?? true}
        onCharacter={(id) => router.replace(accessHref(id, parseAdd(params.get('add')), next))}
      />
    </Page>
  );
}

function CharacterAccess({
  character,
  characters,
  add,
  next,
  eve,
  onCharacter,
}: {
  character: CharacterDto;
  characters: readonly CharacterDto[];
  add: OptionalEveScope[];
  next: number[];
  eve: boolean;
  onCharacter(id: number): void;
}) {
  const granted = useMemo(() => character.extras ?? [], [character.extras]);
  const enabled = enabledFeatures(character);
  const [picked, setPicked] = useState(() => preselect(granted, add));
  const [others, setOthers] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const toAdd = OPTIONAL_FEATURES.filter((f) => picked.has(f.extra) && !granted.includes(f.extra));
  const allPicked = OPTIONAL_FEATURES.every((f) => picked.has(f.extra));
  const extras = authorizeExtras(picked, granted);
  const rest = characters.filter((c) => c.id !== character.id).map((c) => c.id);
  // After this sign-in the page comes back for the next character, with the same features ticked.
  const queue = others ? [...new Set([...next, ...rest])] : next;
  const returnTo =
    queue.length > 0 ? accessHref(queue[0]!, extras, queue.slice(1)) : accessHref(character.id);
  const expired = !character.tokenValid;
  const loses = revokeLoses(granted);

  const toggle = (extra: OptionalEveScope, on: boolean) =>
    setPicked((current) => {
      const nextSet = new Set(current);
      if (on) nextSet.add(extra);
      else nextSet.delete(extra);
      return nextSet;
    });

  return (
    <Stack>
      {characters.length > 1 && (
        <div className={styles.picker}>
          <CharacterAvatar id={character.id} name={character.name} size={40} />
          <Select
            aria-label="Character"
            value={String(character.id)}
            options={characters.map((c) => ({ value: String(c.id), label: c.name }))}
            onValueChange={(v) => onCharacter(Number(v))}
          />
        </div>
      )}
      {next.length > 0 && (
        <Callout
          tone="accent"
          title={`Next: ${characters.find((c) => c.id === next[0])?.name ?? 'another character'}`}
        >
          The same features are ticked for it. Sign in as that character in EVE when asked.
        </Callout>
      )}
      {expired && (
        <Callout tone="danger" title="Sign-in expired">
          Nothing below works until {character.name} signs in again.
        </Callout>
      )}

      <Card>
        <CardHeader
          title="Optional access"
          description="Ticked features are asked for in one EVE sign-in, with everything already granted."
          actions={
            <Checkbox
              checked={allPicked}
              label="Select all"
              onCheckedChange={(on) =>
                setPicked(on ? new Set(OPTIONAL_FEATURES.map((f) => f.extra)) : new Set(granted))
              }
            />
          }
        />
        <CardBody flush>
          <ul className={styles.features}>
            {OPTIONAL_FEATURES.map((f) => {
              const has = granted.includes(f.extra);
              return (
                <li key={f.id} className={styles.feature} data-granted={has || undefined}>
                  <Checkbox
                    checked={picked.has(f.extra)}
                    disabled={has}
                    label={f.title}
                    description={f.description}
                    onCheckedChange={(on) => toggle(f.extra, on === true)}
                  />
                  <span className={styles.scopes}>{f.scopes.join(' ')}</span>
                  {has && (
                    <span className={styles.state}>
                      <Badge tone="success" icon={<Check />}>
                        Granted
                      </Badge>
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </CardBody>
        <CardFooter>
          {rest.length > 0 && (
            <Checkbox
              className={styles.others}
              checked={others}
              onCheckedChange={(on) => setOthers(on === true)}
              label={`Then the same for my other ${rest.length === 1 ? 'character' : `${rest.length} characters`}`}
            />
          )}
          <Button asChild={eve} variant="primary" icon={<KeyRound />} disabled={!eve}>
            {eve ? (
              <a href={authorizeHref(returnTo, extras)}>
                {toAdd.length > 0
                  ? `Grant ${toAdd.length === 1 ? toAdd[0]!.title.toLowerCase() : `${toAdd.length} features`} in EVE`
                  : 'Sign in again in EVE'}
              </a>
            ) : (
              'EVE sign-in is off on this instance'
            )}
          </Button>
        </CardFooter>
      </Card>

      <Card>
        <CardHeader
          title="Always asked for"
          description="Every link asks for these; a character linked before one was added gets it with its next sign-in."
        />
        <CardBody flush>
          <ul className={styles.features}>
            {REQUIRED_FEATURES.map((f) => (
              <li key={f.id} className={styles.feature} data-granted={enabled.has(f.id) || undefined}>
                <span className={styles.required}>
                  <span className={styles.title}>{f.title}</span>
                  <span className={styles.description}>{f.description}</span>
                </span>
                <span className={styles.scopes}>{f.scopes.join(' ')}</span>
                <span className={styles.state}>
                  {enabled.has(f.id) ? (
                    <Badge tone="success" icon={<Check />}>
                      Granted
                    </Badge>
                  ) : (
                    <Badge tone="warning">Missing</Badge>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </CardBody>
      </Card>

      {granted.length > 0 && eve && (
        <section className={styles.danger} aria-label="Revoke access">
          <div>
            <h2>Revoke optional access</h2>
            <p>Signs {character.name} in again with only what every link asks for.</p>
          </div>
          <Button variant="danger" icon={<ShieldOff />} onClick={() => setRevoking(true)}>
            Revoke optional access…
          </Button>
          <ConfirmDialog
            open={revoking}
            onOpenChange={setRevoking}
            title={`Revoke optional access for ${character.name}?`}
            description={
              <>
                These stop working: {loses.map((f) => f.title).join(', ')}. You can grant them again on this
                page.
              </>
            }
            confirmLabel="Revoke in EVE"
            tone="danger"
            onConfirm={() => {
              window.location.assign(authorizeHref(accessHref(character.id), []));
            }}
          />
        </section>
      )}
    </Stack>
  );
}
