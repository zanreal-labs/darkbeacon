import type { Clock } from '@darkbeacon/core';
import { UPWELL_TYPE_NAMES } from '../domain/structures.js';
import type { StructureNotice, StructureNoticePart } from './structure-alerts.js';
import type { CorporationStructure } from './structure-status.js';
import type { ScopedCharacters } from '../ports/index.js';

/** The ESI scope of `GET /characters/{character_id}/notifications` (opt-in extra `notifications`). */
export const CHARACTER_NOTIFICATIONS_SCOPE = 'esi-characters.read_notifications.v1';

/** ESI caches a character's notifications for 10 minutes: read each character about that often. */
export const NOTIFICATIONS_EVERY_MS = 10 * 60_000;
/** How often the server looks for characters due a read. */
export const STRUCTURE_ATTACKS_CHECK_MS = 60_000;
/** Older notifications are history, not news (a first read, a character linked late). */
export const ATTACK_NEWS_MS = 2 * 60 * 60_000;

/** One in-game notification as ESI lists it. */
export interface EveNotification {
  notificationId: number;
  type: string;
  /** When EVE sent it, epoch ms. */
  timestamp: number;
  /** EVE's YAML body. */
  text: string;
}

/** `GET /characters/{id}/notifications`; throws when EVE does not answer or refuses. */
export interface CharacterNotificationReader {
  notifications(characterId: number): Promise<EveNotification[]>;
}

/** Which attack notifications were told already (several characters get the same one). */
export interface ToldAttacks {
  has(key: string): Promise<boolean>;
  add(key: string, at: number): Promise<void>;
  /** Drops what was told before this. */
  prune(before: number): Promise<void>;
}

export interface StructureAttacksDeps {
  characters: ScopedCharacters;
  reader: CharacterNotificationReader;
  told: ToldAttacks;
  /** The structure as its corporation was last read from EVE, when it was. */
  structure(structureId: number, solarSystemId: number): Promise<CorporationStructure | null>;
  /** The maps the structure is noted on (by name and owner when read, else by system and owner). */
  notedOn(structure: {
    structureId: number;
    solarSystemId: number;
    read: CorporationStructure | null;
    characterId: number;
  }): Promise<string[]>;
  systemName(solarSystemId: number): string | null;
  raise(notice: StructureNotice): Promise<unknown>;
  clock: Clock;
}

type AttackKind =
  'StructureUnderAttack' | 'StructureLostShields' | 'StructureLostArmor' | 'StructureDestroyed';

const TITLE: Record<AttackKind, string> = {
  StructureUnderAttack: 'Under attack',
  StructureLostShields: 'Shields down: armor timer',
  StructureLostArmor: 'Armor down: hull timer',
  StructureDestroyed: 'Destroyed',
};

const isAttack = (type: string): type is AttackKind => type in TITLE;

/**
 * The top-level `key: value` pairs of EVE's YAML notification body (anchors like `&id001` dropped;
 * lists and nested maps are skipped, nothing here needs them).
 */
export function notificationFields(text: string): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const match = /^([A-Za-z]\w*):\s*(?:&\w+\s+)?(.*)$/.exec(line);
    if (match && match[2] !== '') fields[match[1]!] = match[2]!.replace(/^'(.*)'$/, '$1').trim();
  }
  return fields;
}

const num = (value: string | undefined): number | null => {
  if (value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

const eveTime = (at: number) => `${new Date(at).toISOString().slice(0, 16).replace('T', ' ')} ET`;
/** EVE writes durations in 100-nanosecond ticks. */
const TICKS_PER_MS = 10_000;

/**
 * Tells the maps a structure is noted on when EVE says it is attacked: under attack (with what is
 * left of shield, armor and hull, and who shoots), shields or armor lost (with when the timer
 * ends) and destroyed. EVE sends these to the corporation's characters with the roles for it at
 * once; read from their notifications (opt-in extra `notifications`) about every 10 minutes,
 * which is as often as ESI refreshes them. Each event once, however many characters got it.
 */
export class StructureAttacks {
  constructor(private readonly deps: StructureAttacksDeps) {}

  private readonly readAt = new Map<number, number>();

  /** Reads the characters that are due; how many notifications went out. */
  async run(): Promise<{ read: number; sent: number; failed: number }> {
    const now = this.deps.clock.now();
    const ids = await this.deps.characters.withScopes([CHARACTER_NOTIFICATIONS_SCOPE]);
    const result = { read: 0, sent: 0, failed: 0 };
    for (const characterId of ids) {
      const at = this.readAt.get(characterId);
      if (at !== undefined && now - at < NOTIFICATIONS_EVERY_MS) continue;
      this.readAt.set(characterId, now);
      let list: EveNotification[];
      try {
        list = await this.deps.reader.notifications(characterId);
      } catch {
        result.failed++;
        continue;
      }
      result.read++;
      for (const n of list) {
        if (!isAttack(n.type) || now - n.timestamp > ATTACK_NEWS_MS) continue;
        result.sent += await this.tell(n, n.type, characterId);
      }
    }
    await this.deps.told.prune(now - 2 * ATTACK_NEWS_MS);
    return result;
  }

  private async tell(n: EveNotification, kind: AttackKind, characterId: number): Promise<number> {
    const fields = notificationFields(n.text);
    const structureId = num(fields.structureID);
    const solarSystemId = num(fields.solarsystemID);
    if (structureId === null || solarSystemId === null) return 0;
    const key = `${kind}:${structureId}:${n.timestamp}`;
    if (await this.deps.told.has(key)) return 0;
    await this.deps.told.add(key, this.deps.clock.now());

    const read = await this.deps.structure(structureId, solarSystemId);
    const maps = await this.deps.notedOn({ structureId, solarSystemId, read, characterId });
    if (maps.length === 0) return 0;
    const system = this.deps.systemName(solarSystemId) ?? `System ${solarSystemId}`;
    const typeId = num(fields.structureTypeID);
    const label = read
      ? read.name.startsWith(`${system} - `)
        ? read.name.slice(system.length + 3)
        : read.name
      : ((typeId !== null ? UPWELL_TYPE_NAMES.get(typeId) : undefined) ?? `Structure ${structureId}`);
    const detail = this.detail(kind, fields, n.timestamp);
    const part: StructureNoticePart = {
      solarSystemId,
      structure: label,
      trouble: TITLE[kind],
      detail: detail.charAt(0).toUpperCase() + detail.slice(1),
      typeId: read?.typeId ?? typeId,
      perHour: null,
      ...this.when(kind, fields, n.timestamp),
      was: null,
      severity: 'danger',
    };
    const data = { ...part, structures: [part] };
    for (const mapId of maps)
      await this.deps.raise({
        mapId,
        kind: 'structure',
        severity: 'danger',
        title: `${label}: ${TITLE[kind]}`,
        body: `${system}: ${detail}`,
        url: null,
        author: null,
        data,
      });
    return maps.length;
  }

  /** The moment the notice is about, for a message that shows times live (Discord). */
  private when(kind: AttackKind, f: Record<string, string>, at: number): { at: number; lead: string } {
    if (kind === 'StructureUnderAttack') return { at, lead: 'Attacked' };
    if (kind === 'StructureDestroyed') return { at, lead: 'Destroyed' };
    const left = num(f.timeLeft);
    const lead = kind === 'StructureLostShields' ? 'Armor timer ends' : 'Hull timer ends';
    return left === null
      ? { at, lead: kind === 'StructureLostShields' ? 'Shields lost' : 'Armor lost' }
      : { at: at + left / TICKS_PER_MS, lead };
  }

  /** "shield 45%, armor 100%, hull 100%, by Corp [Alliance]", "armor timer ends ...". */
  private detail(kind: AttackKind, f: Record<string, string>, at: number): string {
    if (kind === 'StructureUnderAttack') {
      const pct = (v: string | undefined) => {
        const n = num(v);
        return n === null ? '?' : `${Math.round(n)}%`;
      };
      const who = [f.corpName, f.allianceName ? `[${f.allianceName}]` : null].filter(Boolean).join(' ');
      return (
        `shield ${pct(f.shieldPercentage)}, armor ${pct(f.armorPercentage)}, hull ${pct(f.hullPercentage)}` +
        (who ? `, by ${who}` : '')
      );
    }
    if (kind === 'StructureDestroyed') return `destroyed at ${eveTime(at)}`;
    const left = num(f.timeLeft);
    const timer = kind === 'StructureLostShields' ? 'armor timer' : 'hull timer';
    return left === null ? timer : `${timer} ends ${eveTime(at + left / TICKS_PER_MS)}`;
  }
}
