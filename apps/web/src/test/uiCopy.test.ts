// Copy rules for every string the web app can show (.claude/skills/darkbeacon-ui/SKILL.md, "Copy").
//
// Reads the JSX text and string literals of apps/web/src and fails on:
// - `middle-dot`: "·" or "•" used as a separator. Put the parts in their own elements, or a sentence.
// - `trailing-ellipsis`: a label or placeholder ending in "…" or "...". Progress words stay
//   ("Saving…", "Loading map…").
// - `paren-shortcut`: a shortcut in parentheses, "(A)", "(Ctrl+K)". Show it as <Kbd>A</Kbd>.
// - `paren-aside`: an aside in parentheses in a label, "System (follows each computer)". Use the hint.
//   A place after its name stays: "{} (Home)", "{} (WH1 > WH2)" (`pingPlace`, packages/shared).
// - `native-title`: a native `title=` on an element in apps/web/src/map. The map uses its own
//   tooltips (`Tooltip`, `mapPopups`), one popup at a time.
//
// Violations that were on main when the guard arrived are listed in ui-copy.baseline.json. The guard
// fails on any new one, and on a baseline entry that no longer happens (delete it, or run
// `UI_COPY_BASELINE=prune pnpm vitest run apps/web/src/test/uiCopy.test.ts`, which only removes).
// Never add entries to the baseline to get a change through: fix the copy.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// Tests run from the repository root (see vitest.config.ts).
const ROOT = process.cwd();
const SRC = join(ROOT, 'apps/web/src');
const BASELINE = join(SRC, 'test/ui-copy.baseline.json');

export type Rule = 'middle-dot' | 'trailing-ellipsis' | 'paren-shortcut' | 'paren-aside' | 'native-title';
export interface Violation {
  file: string;
  line: number;
  rule: Rule;
  text: string;
}

/** Attributes whose strings are never shown as copy. */
const CODE_ATTRIBUTES =
  /^(className|href|src|srcSet|key|id|type|role|rel|target|d|viewBox|fill|stroke|style|htmlFor|name|method|action|accept|autoComplete|inputMode|pattern|as|lang|dir|form|value|defaultValue|data-[\w-]+|aria-(controls|describedby|labelledby|owns|current|live|haspopup|hidden|expanded|selected|checked|pressed))$/;
const CODE_CALLS = /^(console\.\w+|cx|clsx|RegExp|new RegExp|require|import|fetch|cssVar)$/;
const PROGRESS = /^\W*[A-Za-z]+ing\b/;
/** Units after a label are not asides: "Price (ISK)", "Cargo (m³)". */
const UNIT = /^(t|kg|m³|ISK|min|s|h|ly|km|AU|%|ms|MB|GB)$/;
/** A CSS media query, never shown: "(max-width: 760px)". */
const MEDIA = /^\((?:max-|min-)?[a-z-]+:\s*[^)]+\)(\s*(and|,)\s*\(.*)?$/;
/** Source code inside a string (the service worker script). */
const CODE = /\b(const|let|function|return|use strict)\b.*[;{]/;
/** A label: short, not a sentence. Asides in sentences (hints, changelog) are not guarded. */
const isLabel = (text: string) =>
  text.split(/\s+/).length <= 8 && !/[.!?:]$/.test(text.trim()) && !/[.!?]\s/.test(text);
const SHORTCUT =
  /^(?:[A-Z0-9]|Ctrl|Cmd|Shift|Alt|Option|Esc|Enter|Space|Tab|Del|Backspace|F\d+)(?:\s*[+-]\s*\S+)*$/;
// The brief's `\(([A-Z]|Ctrl|Cmd)[^)]*\)`, widened to any words in parentheses after a space (an
// aside starts lowercase too); "system(s)" and "(3)" stay.
const PAREN = /(?<=\s|^)\(([^()]*[A-Za-z][^()]*)\)/g;

/** Every .ts/.tsx file the app ships (no tests, no test helpers). */
export function sourceFiles(dir = SRC): string[] {
  return (readdirSync(dir, { recursive: true }) as string[])
    .map((f) => f.split(sep).join('/'))
    .filter(
      (f) =>
        /\.tsx?$/.test(f) && !/\.(test|spec|test-support)\.tsx?$|\.d\.ts$/.test(f) && !f.startsWith('test/'),
    )
    .map((f) => join(dir, f))
    .sort();
}

function calleeName(call: ts.CallExpression | ts.NewExpression): string {
  const text = call.expression.getText();
  return ts.isNewExpression(call) ? `new ${text}` : text;
}

/** Whether a literal sits where its text is code, not copy. */
function isCode(node: ts.Node): boolean {
  const parent = node.parent;
  if (!parent) return false;
  if (
    ts.isImportDeclaration(parent) ||
    ts.isExportDeclaration(parent) ||
    ts.isExternalModuleReference(parent) ||
    ts.isLiteralTypeNode(parent) ||
    ts.isElementAccessExpression(parent) ||
    (ts.isPropertyAssignment(parent) && parent.name === node) ||
    ts.isCaseClause(parent) ||
    (ts.isBinaryExpression(parent) && /^(===|!==|==|!=|in)$/.test(parent.operatorToken.getText()))
  ) {
    return true;
  }
  if (ts.isJsxAttribute(parent) || (ts.isJsxExpression(parent) && ts.isJsxAttribute(parent.parent))) {
    const attr = ts.isJsxAttribute(parent) ? parent : (parent.parent as ts.JsxAttribute);
    return CODE_ATTRIBUTES.test(attr.name.getText());
  }
  for (let n: ts.Node | undefined = parent; n && !ts.isSourceFile(n); n = n.parent) {
    if ((ts.isCallExpression(n) || ts.isNewExpression(n)) && CODE_CALLS.test(calleeName(n))) return true;
    if (ts.isJsxAttribute(n)) return CODE_ATTRIBUTES.test(n.name.getText());
    if (ts.isBlock(n) || ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n)) break;
  }
  return false;
}

/** The copy rules one piece of text breaks. `{}` stands for an interpolated value. */
export function check(text: string): { rule: Rule; detail: string }[] {
  const found: { rule: Rule; detail: string }[] = [];
  if (MEDIA.test(text.trim()) || CODE.test(text)) return found;
  if (/(^|\s|\{\})[·•](\s|\{\}|$)/.test(text)) found.push({ rule: 'middle-dot', detail: text });
  const trimmed = text.trim();
  const ellipsis = /(…|\.\.\.)$/.exec(trimmed);
  if (ellipsis) {
    const words = trimmed.slice(0, -ellipsis[0].length).replace(/\{\}/g, '').trim();
    // A bare "…" appended to a value is truncation, and progress words keep theirs.
    if (words !== '' && !PROGRESS.test(trimmed.split(/[.!?]\s+/).at(-1) ?? ''))
      found.push({ rule: 'trailing-ellipsis', detail: text });
  }
  for (const m of text.matchAll(PAREN)) {
    const inner = m[0].slice(1, -1).trim();
    if (UNIT.test(inner)) continue;
    // A place: the name (a value) and in parentheses where it is ("X (Home)", "J123 (WH1 > WH2)").
    if (text.slice(0, m.index).endsWith('{} ') && (inner === 'Home' || /^WH\d/.test(inner))) continue;
    if (SHORTCUT.test(inner)) found.push({ rule: 'paren-shortcut', detail: text });
    else if (isLabel(text)) found.push({ rule: 'paren-aside', detail: text });
  }
  return found;
}

export function scan(file: string): Violation[] {
  const source = readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(
    file,
    source,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const rel = relative(ROOT, file).split(sep).join('/');
  const out: Violation[] = [];
  const report = (node: ts.Node, text: string) => {
    const clean = text.replace(/\s+/g, ' ').trim();
    if (!clean) return;
    for (const { rule } of check(clean)) {
      out.push({
        file: rel,
        line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
        rule,
        text: clean,
      });
    }
  };
  const inMap = rel.startsWith('apps/web/src/map/');
  const visit = (node: ts.Node) => {
    if (
      inMap &&
      ts.isJsxAttribute(node) &&
      node.name.getText(sf) === 'title' &&
      /^[a-z]/.test((node.parent.parent as ts.JsxOpeningLikeElement).tagName.getText(sf))
    ) {
      const tag = (node.parent.parent as ts.JsxOpeningLikeElement).tagName.getText(sf);
      out.push({
        file: rel,
        line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
        rule: 'native-title',
        text: `<${tag} ${node.getText(sf).replace(/\s+/g, ' ').slice(0, 80)}>`,
      });
    }
    if (ts.isJsxText(node)) {
      report(node, node.getText(sf));
    } else if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && !isCode(node)) {
      report(node, node.text);
    } else if (ts.isTemplateExpression(node)) {
      if (!isCode(node)) {
        report(node, node.head.text + node.templateSpans.map((s) => `{}${s.literal.text}`).join(''));
      }
      node.templateSpans.forEach((s) => visit(s.expression));
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

type Baseline = Record<string, number>;
const keyOf = (v: Violation) => `${v.file} | ${v.rule} | ${v.text}`;

function counts(violations: Violation[]): Baseline {
  const c: Baseline = {};
  for (const v of violations) c[keyOf(v)] = (c[keyOf(v)] ?? 0) + 1;
  return c;
}

function readBaseline(): Baseline {
  try {
    return (JSON.parse(readFileSync(BASELINE, 'utf8')) as { violations: Baseline }).violations;
  } catch {
    return {};
  }
}

describe('UI copy', () => {
  it('rules catch what they should and nothing else', () => {
    expect(check('Map · 3 systems').map((f) => f.rule)).toEqual(['middle-dot']);
    expect(check('Edit…').map((f) => f.rule)).toEqual(['trailing-ellipsis']);
    expect(check('Search systems...').map((f) => f.rule)).toEqual(['trailing-ellipsis']);
    expect(check('Saving…')).toEqual([]);
    expect(check('Loading map…')).toEqual([]);
    expect(check('{}…')).toEqual([]);
    expect(check('Alert the map (A)').map((f) => f.rule)).toEqual(['paren-shortcut']);
    expect(check('Open search (Ctrl+K)').map((f) => f.rule)).toEqual(['paren-shortcut']);
    expect(check('System (follows each computer)').map((f) => f.rule)).toEqual(['paren-aside']);
    expect(check('Jumps (last hour)').map((f) => f.rule)).toEqual(['paren-aside']);
    expect(check('Pilot(s) on the map (3)')).toEqual([]);
    expect(check('Price (ISK)')).toEqual([]);
    expect(check('(max-width: 760px)')).toEqual([]);
    expect(check('It was updated ({} updates). Reloading…')).toEqual([]);
    expect(check('Type its signature (not K162) to see what is left.')).toEqual([]);
    expect(check('Admin · Darkbeacon').map((f) => f.rule)).toEqual(['middle-dot']);
    expect(check('Hostiles in {system}')).toEqual([]);
    expect(check('{} (Home)')).toEqual([]);
    expect(check('{} (WH1 > WH2)')).toEqual([]);
    expect(check('Whatever Bay (Home)').map((f) => f.rule)).toEqual(['paren-aside']);
  });

  it('adds no new dot separator, trailing ellipsis, parenthesised shortcut or aside, or native title on the map', () => {
    const violations = sourceFiles().flatMap(scan);
    const now = counts(violations);
    const baseline = readBaseline();

    const added = violations.filter((v, i, all) => {
      const before = all.slice(0, i).filter((w) => keyOf(w) === keyOf(v)).length;
      return before >= (baseline[keyOf(v)] ?? 0);
    });
    const fixed = Object.keys(baseline).filter((k) => (now[k] ?? 0) < baseline[k]!);

    if (process.env.UI_COPY_BASELINE === 'prune' && fixed.length) {
      const pruned: Baseline = {};
      for (const [k, n] of Object.entries(baseline)) if (now[k]) pruned[k] = Math.min(n, now[k]);
      const doc = JSON.parse(readFileSync(BASELINE, 'utf8')) as Record<string, unknown>;
      writeFileSync(BASELINE, `${JSON.stringify({ ...doc, violations: pruned }, null, 2)}\n`);
    }

    expect(
      added.map((v) => `${v.file}:${v.line} ${v.rule}: "${v.text}"`),
      'New copy violations (see .claude/skills/darkbeacon-ui/SKILL.md, "Copy"); fix the copy',
    ).toEqual([]);
    if (process.env.UI_COPY_BASELINE !== 'prune') {
      expect(
        fixed,
        'Fixed, so delete from apps/web/src/test/ui-copy.baseline.json (or UI_COPY_BASELINE=prune)',
      ).toEqual([]);
    }
  });
});
