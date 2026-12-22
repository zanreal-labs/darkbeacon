/*
 * What a message in an intel channel says: which systems it names, and whether they are clear.
 * EVE's chat has no structure, so this reads the way pilots write: a system's full name, or the
 * start of a null-sec one ("1DQ" for 1DQ1-A) when only one system starts with it.
 */

/** Systems named like a word people write in chat: "Exit" and "Access" say nothing about a place. */
const WORDS = new Set(['access', 'bar', 'cat', 'col', 'exit', 'half', 'ham', 'mod', 'pain', 'rand', 'van']);
/** Ships and amounts that look like the start of a system's code. */
const NOT_A_CODE = /^(t3[cd]|\d+(k|m|b|x|j|h|s|min|mn|ly|km|au|kk|bil|mil))$/i;
const CLEAR = /\b(clr|clear|cleared)\b/i;
/** Most systems one message is read for. */
const SYSTEMS_MAX = 3;

export interface ChatReading {
  systems: Array<{ id: number; name: string }>;
  clear: boolean;
}

export class SystemNames {
  private readonly byName = new Map<string, { id: number; name: string }>();
  /** The null-sec codes ("1DQ1-A"), sorted, to look one up by its start. */
  private readonly codes: Array<{ key: string; id: number; name: string }> = [];

  constructor(systems: Iterable<{ id: number; name: string }>) {
    for (const { id, name } of systems) {
      const key = name.toLowerCase();
      this.byName.set(key, { id, name });
      if (name.includes('-')) this.codes.push({ key, id, name });
    }
  }

  private find(words: readonly string[]): { id: number; name: string } | null {
    const text = words.join(' ');
    const key = text.toLowerCase();
    const exact = this.byName.get(key);
    if (exact) {
      // A name made of letters is written with a capital: "hare" and "Exit" are only words.
      const isCode = /[\d-]/.test(key);
      return isCode || (/^\p{Lu}/u.test(text) && !WORDS.has(key)) ? exact : null;
    }
    if (words.length > 1 || key.length < 3 || !/\d/.test(key) || !/[a-z]/.test(key) || NOT_A_CODE.test(key))
      return null;
    const starting = this.codes.filter((c) => c.key.startsWith(key));
    return starting.length === 1 ? { id: starting[0]!.id, name: starting[0]!.name } : null;
  }

  /** Reads a message; null when it reports nothing: no system, a question, a command. */
  read(message: string): ChatReading | null {
    if (message.startsWith('!') || message.includes('?')) return null;
    const words = message
      .split(/\s+/)
      .map((w) => w.replace(/^[^\p{L}\d]+|[^\p{L}\d]+$/gu, ''))
      .filter(Boolean);
    const systems: ChatReading['systems'] = [];
    for (let i = 0; i < words.length && systems.length < SYSTEMS_MAX;) {
      let taken = 1;
      for (const length of [3, 2, 1]) {
        if (i + length > words.length) continue;
        const system = this.find(words.slice(i, i + length));
        if (!system) continue;
        // "on the Vard gate" is in the system before it, not in Vard.
        const isGate = /^(gate|gates|g)$/i.test(words[i + length] ?? '') && systems.length > 0;
        if (!isGate && !systems.some((s) => s.id === system.id)) systems.push(system);
        taken = length;
        break;
      }
      i += taken;
    }
    return systems.length > 0 ? { systems, clear: CLEAR.test(message) } : null;
  }
}
