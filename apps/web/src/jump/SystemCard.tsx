'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Ban, Building2, Flag, MapPin, NotebookPen, Pin, PinOff, Star, X } from 'lucide-react';
import { inWormholeSpace, type TheraConnectionDto, type ThreatDto } from '@darkbeacon/shared';
import { structureKindText, structureLabel, useKnownStructures } from '../lib/known-structures';
import { AccessPrompt } from '../components/AccessPrompt';
import { Avatar, Button, IconButton, Textarea } from '../ui';
import { NOTE_MAX, useSystemMarks } from './marks';
import { hoursLeft, shipSizeLabel } from './holes';
import { THERA, TURNUR } from './travel';
import { formatLy } from './format';
import {
  distanceLy,
  hasStation,
  noCynoReason,
  securityColor,
  securityLabel,
  securityTextColor,
  type StarModel,
} from './model';
import { OwnerTag } from '../map/OwnerTag';
import { useStandings } from '../lib/intel';
import { ThreatFacts } from '../lib/threats';
import styles from './jump.module.css';

/** Stations and structures listed on the card; the rest are counted. */
const SHOWN_DOCKS = 8;

/** Holes listed on a hub's card by the pointer; the rest are counted. */
const SHOWN_HOLES = 6;

/** A pointer resting this long on a system looks its stations and structures up. */
const REST_MS = 400;

/**
 * A system under the pointer (a preview) or clicked (pinned, with its actions): name, security,
 * region, how far it is from the start and whether a jump can land there. Docked, it is a panel at
 * the map's right (the planner's mirror) with every station and structure; else a card by the
 * pointer listing the first few.
 */
export function SystemCard({
  model,
  system,
  at,
  pinned,
  origin,
  rangeLy,
  avoided,
  chainName,
  travel = false,
  docked = false,
  holes = [],
  threats = [],
  onClose,
  onOrigin,
  onDestination,
  onAvoid,
}: {
  model: StarModel;
  system: number;
  at: { x: number; y: number };
  pinned: boolean;
  origin: number | null;
  rangeLy: number;
  avoided: boolean;
  /** The viewer's chain reaches this system through a wormhole. */
  chainName: string | null;
  /** Planning a trip without a jump drive: no range, cynos or avoid list (those are the jump mode's). */
  travel?: boolean;
  /** A panel at the map's right, with the whole list, in place of a card by the pointer. */
  docked?: boolean;
  /**
   * EVE-Scout's holes coming out here, or (on Thera's and Turnur's cards) every hole of the hub.
   */
  holes?: readonly TheraConnectionDto[];
  /** Gate camps and battles going on here. */
  threats?: readonly ThreatDto[];
  onClose(): void;
  onOrigin(): void;
  onDestination(): void;
  onAvoid(): void;
}) {
  const security = model.security[system]!;
  const noCyno = travel ? null : noCynoReason(model, system);
  const distance = !travel && origin !== null && origin !== system ? distanceLy(model, origin, system) : null;
  // Where one can dock, once the card is pinned or the pointer rests (a passing one asks nothing).
  const [restedOn, setRestedOn] = useState<number | null>(null);
  useEffect(() => {
    if (pinned) return;
    const timer = setTimeout(() => setRestedOn(system), REST_MS);
    return () => clearTimeout(timer);
  }, [system, pinned]);
  const name = model.names[system]!;
  const asked = pinned || restedOn === system;
  const lookup = useKnownStructures([model.ids[system]!], asked);
  const known = lookup.bySystem.get(model.ids[system]!) ?? [];
  const standings = useStandings();
  const docks = docked ? known : known.slice(0, SHOWN_DOCKS);
  // My star and note on the system (kept with my preferences).
  const marks = useSystemMarks();
  const eveId = model.ids[system]!;
  const favourite = marks.isFavourite(eveId);
  const routePinned = marks.isRoutePinned(eveId);
  const hub = eveId === TURNUR || eveId === THERA;
  const shownHoles = docked || !hub ? holes : holes.slice(0, SHOWN_HOLES);
  const note = marks.note(eveId);
  // A note being written belongs to its system: another system's card starts without it.
  const [writing, setWriting] = useState<{ system: number; text: string } | null>(null);
  const draft = writing?.system === system ? writing.text : null;
  const setDraft = (text: string | null) => setWriting(text === null ? null : { system, text });
  const editing = pinned && draft !== null;
  // Kept on screen by its measured height (lists, notes and hints make it grow).
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const card = ref.current;
    if (card) card.style.setProperty('--card-height', `${card.offsetHeight + 8}px`);
  });
  return (
    <div
      ref={ref}
      className={docked ? styles.systemPanel : styles.card}
      data-pinned={pinned || undefined}
      role={pinned ? 'dialog' : 'tooltip'}
      aria-label={model.names[system]}
      // Next to the pointer, but never past the right or bottom edge (docked: the stylesheet's).
      style={
        docked
          ? undefined
          : {
              left: `max(8px, min(${at.x + 14}px, calc(100% - 376px)))`,
              top: `max(8px, min(${at.y + 14}px, calc(100% - var(--card-height, 200px))))`,
            }
      }
    >
      <div className={styles.cardHead}>
        <span
          className={styles.secPill}
          style={{ background: securityColor(security), color: securityTextColor(security) }}
        >
          {securityLabel(security)}
        </span>
        <strong className={styles.cardName}>{model.names[system]}</strong>
        {pinned ? (
          <IconButton
            size="sm"
            variant="ghost"
            label={favourite ? 'Remove from favourites' : 'Add to favourites'}
            icon={<Star />}
            aria-pressed={favourite}
            data-favourite={favourite || undefined}
            className={styles.cardStar}
            onClick={() => marks.toggleFavourite(eveId)}
          />
        ) : (
          favourite && <Star className={styles.cardStarMark} aria-label="Favourite" />
        )}
        {pinned && (
          <IconButton
            size="sm"
            variant="ghost"
            label="Close"
            icon={<X />}
            tooltip={false}
            onClick={onClose}
          />
        )}
      </div>
      <div className={styles.cardMeta}>
        {model.regionNames[model.regionOf[system]!]}
        {hasStation(model, system) && ', NPC station'}
      </div>
      <ThreatFacts threats={threats} />
      {distance !== null && (
        <div className={styles.cardLine}>
          {formatLy(distance)} from {model.names[origin!]}
          {noCyno === null && (
            <span data-tone={distance <= rangeLy ? 'ok' : 'far'}>
              {distance <= rangeLy ? ', in range' : ', out of range'}
            </span>
          )}
        </div>
      )}
      {chainName && <div className={styles.cardChain}>{chainName} has a wormhole here</div>}
      {holes.length > 0 && (
        <ul className={styles.cardHoles} aria-label={hub ? `${name} holes` : 'Thera and Turnur holes'}>
          {hub && (
            <li data-head>
              {holes.length} {holes.length === 1 ? 'hole' : 'holes'} listed by EVE-Scout
            </li>
          )}
          {shownHoles.map((h) => {
            // On the hub's card each hole is named by where it comes out, with the hub's signature.
            const facts = [
              hub ? h.hubSignature : h.signature,
              shipSizeLabel(h.maxShipSize),
              hoursLeft(h),
            ].filter(Boolean);
            return (
              <li key={h.id}>
                {hub ? (
                  <>
                    {inWormholeSpace(h.solarSystemId) ? (
                      <span className={styles.secPill} data-wh>
                        WH
                      </span>
                    ) : (
                      <span
                        className={styles.secPill}
                        style={{
                          background: securityColor(h.security),
                          color: securityTextColor(h.security),
                        }}
                      >
                        {securityLabel(h.security)}
                      </span>
                    )}
                    <span>
                      {h.name} <small>{h.regionName}</small>
                    </span>
                  </>
                ) : (
                  <em data-hub={h.hub}>{h.hub === 'thera' ? 'Thera' : 'Turnur'} hole</em>
                )}
                <small>{facts.join(', ')}</small>
              </li>
            );
          })}
          {shownHoles.length < holes.length && (
            <li data-more>+{holes.length - shownHoles.length} more, click for all</li>
          )}
        </ul>
      )}
      {editing ? (
        <form
          className={styles.cardNoteEdit}
          onSubmit={(e) => {
            e.preventDefault();
            marks.setNote(eveId, draft ?? '');
            setDraft(null);
          }}
        >
          <Textarea
            rows={3}
            autoFocus
            aria-label={`Note on ${name}`}
            maxLength={NOTE_MAX}
            value={draft ?? ''}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              // Escape leaves the note as it was (and the card stays open).
              if (e.key === 'Escape') {
                e.stopPropagation();
                setDraft(null);
              }
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) e.currentTarget.form?.requestSubmit();
            }}
          />
          <div className={styles.cardActions}>
            <Button size="sm" type="submit">
              Save note
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        note && <p className={styles.cardMyNote}>{note}</p>
      )}
      {noCyno && <div className={styles.cardWarn}>{noCyno}</div>}
      {docks.length > 0 && (
        <ul className={styles.cardDocks} aria-label="Stations and structures">
          {docks.map((d) => (
            <li key={d.id} title={d.name}>
              {d.typeId ? (
                <Avatar
                  src={`https://images.evetech.net/types/${d.typeId}/icon?size=32`}
                  name={d.typeName ?? d.name}
                  size={16}
                  shape="rounded"
                />
              ) : (
                <Building2 aria-hidden />
              )}
              {structureKindText(d) && <b className={styles.cardDockType}>{structureKindText(d)}</b>}
              <span>{structureLabel(d, name)}</span>
              <OwnerTag owner={d.owner} standings={standings} />
            </li>
          ))}
          {!docked && known.length > SHOWN_DOCKS && (
            <li data-more>+{known.length - SHOWN_DOCKS} more, click for all</li>
          )}
        </ul>
      )}
      {/* Said, not left blank: still asking, nothing there, or why private ones are missing. */}
      {asked && lookup.isLoading && <div className={styles.cardNote}>Looking up stations and structures</div>}
      {asked && !lookup.isLoading && known.length === 0 && (
        <div className={styles.cardNote}>No stations or structures known</div>
      )}
      {asked &&
        lookup.access === 'scope' &&
        // A card under the pointer cannot be clicked: the button comes with the pinned card.
        (pinned ? (
          <AccessPrompt extra="structures" className={styles.cardNote}>
            Your alliance&apos;s citadels need Citadels access.
          </AccessPrompt>
        ) : (
          <div className={styles.cardNote}>Your alliance&apos;s citadels need Citadels access</div>
        ))}
      {asked && lookup.access === 'unavailable' && (
        <div className={styles.cardNote}>EVE did not answer for structures you may use</div>
      )}
      {pinned && (
        <div className={styles.cardActions}>
          <Button size="sm" icon={<MapPin />} onClick={onOrigin}>
            Start here
          </Button>
          <Button size="sm" icon={<Flag />} onClick={onDestination}>
            Destination
          </Button>
          <Button
            size="sm"
            variant="ghost"
            icon={routePinned ? <PinOff /> : <Pin />}
            aria-pressed={routePinned}
            onClick={() => marks.togglePinnedRoute(eveId)}
          >
            {routePinned ? 'Unpin route' : 'Pin route'}
          </Button>
          {!editing && (
            <Button size="sm" variant="ghost" icon={<NotebookPen />} onClick={() => setDraft(note ?? '')}>
              {note ? 'Edit note' : 'Note'}
            </Button>
          )}
          {!travel && (
            <Button size="sm" variant="ghost" icon={<Ban />} onClick={onAvoid}>
              {avoided ? 'Stop avoiding' : 'Avoid'}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
