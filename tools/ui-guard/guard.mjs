// UI guard: opens the main screens of a running demo instance at 390 and 1440 px wide and fails on
// sideways scrolling, anything sticking out of its card or container, and (with axe-core) text
// under 4.5:1 contrast. See tools/ui-guard/README.md and .claude/skills/darkbeacon-ui/SKILL.md.
//
//   BASE=http://127.0.0.1:3001 node tools/ui-guard/guard.mjs
//
// BASE must run with DEMO_MODE=true (the demo account owns "Demo chain" and is an instance owner).
// Findings already on main are in baseline.json; only new ones fail. OUT=<dir> saves a screenshot
// of every screen with a new finding.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { measure } from './measure.mjs';

const BASE = process.env.BASE ?? 'http://127.0.0.1:3001';
const MAP = process.env.MAP ?? 'demo-chain';
const OUT = process.env.OUT || undefined;
const ONLY = process.env.ONLY ? new RegExp(process.env.ONLY) : null;
const SCHEMES = (process.env.SCHEMES ?? 'dark').split(',');
const SIZES = { phone: { width: 390, height: 844 }, desktop: { width: 1440, height: 900 } };
const SIZE_NAMES = (process.env.SIZES ?? 'phone,desktop').split(',');
const BASELINE = process.env.UI_GUARD_BASELINE_FILE ?? join(import.meta.dirname, 'baseline.json');
const WRITE = process.env.UI_GUARD_BASELINE === 'write';

const requireFrom = createRequire(import.meta.url);
let axeSource = null;
if (process.env.CONTRAST !== '0') {
  try {
    axeSource = readFileSync(requireFrom.resolve('axe-core/axe.min.js'), 'utf8');
  } catch {
    console.warn('axe-core is not installed: contrast is not checked (npm i axe-core)');
  }
}

const settle = (page, ms = 400) => page.waitForTimeout(ms);
const slug = (s) =>
  s
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

/** Numbers in names and colours change with the demo data's age; keys keep them out. */
const stable = (s) => s.replace(/\d+(\.\d+)?/g, '#');

/** key -> message, for every finding of this run. */
const findings = new Map();
const failures = [];
const checked = [];

async function open(page, url) {
  await page.goto(url);
  await page.waitForLoadState('networkidle');
}

async function waitForMap(page) {
  await page.waitForSelector('.react-flow__node', { timeout: 30_000 });
  await page.waitForFunction(() => {
    const t = globalThis.document.querySelector('.react-flow__viewport')?.style.transform ?? '';
    return t !== '' && t !== 'translate(0px, 0px) scale(1)';
  });
  await settle(page, 700);
}

async function contrast(page, scope) {
  if (!axeSource) return [];
  if (!(await page.evaluate(() => 'axe' in globalThis))) await page.addScriptTag({ content: axeSource });
  return page.evaluate(async (sel) => {
    const context = sel ? { include: [[sel]] } : globalThis.document;
    const result = await globalThis.axe.run(context, {
      runOnly: { type: 'rule', values: ['color-contrast'] },
      resultTypes: ['violations'],
    });
    return result.violations.flatMap((v) =>
      v.nodes.map((n) => {
        const el = globalThis.document.querySelector(n.target[0]);
        const text = (el?.innerText || el?.getAttribute('aria-label') || n.html)
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 48);
        const d = n.any[0]?.data ?? {};
        return { text, fg: d.fgColor, bg: d.bgColor, ratio: d.contrastRatio, need: d.expectedContrastRatio };
      }),
    );
  }, scope);
}

/** Measures one screen: `scope` is the selector of its root (a dialog, a widget, the page). */
async function check(page, ctx, screen, scope = null) {
  const id = `${screen}@${ctx.width}-${ctx.scheme}`;
  if (ONLY && !ONLY.test(screen)) return;
  checked.push(id);
  const before = findings.size;
  for (const f of await page.evaluate(measure, { scope, standard: ctx.standard ?? null })) {
    const key = `${id} ${f.kind} ${stable(f.what)}${f.where ? ` in ${stable(f.where)}` : ''}`;
    findings.set(key, `${key} (by ${f.by}px)`);
  }
  for (const c of await contrast(page, scope)) {
    const key = `${id} contrast "${stable(c.text)}" ${c.fg} on ${c.bg}`;
    findings.set(key, `${key} (${c.ratio}:1, needs ${c.need})`);
  }
  if (OUT && findings.size > before) {
    mkdirSync(OUT, { recursive: true });
    await page.screenshot({ path: join(OUT, `${slug(screen)}--${ctx.width}-${ctx.scheme}.png`) });
  }
}

async function scene(name, fn) {
  if (ONLY && !ONLY.test(name)) return;
  try {
    await fn();
  } catch (error) {
    failures.push(`${name}: ${error.message.split('\n')[0]}`);
    console.error('  !', name, error.message.split('\n')[0]);
  }
}

async function tabs(page, scope) {
  const list = page.locator(`${scope} [role="tablist"]`).first().locator('[role="tab"]');
  await list.first().waitFor({ timeout: 30_000 });
  return list;
}

async function eachTab(page, ctx, scope, prefix) {
  const list = await tabs(page, scope);
  const count = await list.count();
  for (let i = 0; i < count; i++) {
    const tab = list.nth(i);
    const label = (await tab.innerText()).trim() || `tab-${i + 1}`;
    await tab.click();
    // The tab is selected, its panel is the one shown and what it loads has arrived.
    await tab.and(page.locator('[aria-selected="true"]')).waitFor();
    const panel = await tab.getAttribute('aria-controls');
    if (panel) await page.locator(`[id="${panel}"]`).waitFor({ state: 'visible' });
    await page.waitForLoadState('networkidle');
    await settle(page, 1200);
    await check(page, ctx, `${prefix}-${slug(label)}`, scope);
  }
}

async function edgeMiddle(page) {
  const edge = page.locator('.react-flow__edge').first();
  await edge.waitFor({ timeout: 15_000 });
  return edge
    .locator('path')
    .last()
    .evaluate((el) => {
      const p = el.getPointAtLength(el.getTotalLength() / 2);
      const m = el.getScreenCTM();
      return { x: p.x * m.a + m.e, y: p.y * m.d + m.f };
    });
}

async function run() {
  const browser = await chromium.launch();
  for (const scheme of SCHEMES) {
    for (const size of SIZE_NAMES) {
      const viewport = SIZES[size];
      const phone = size === 'phone';
      const ctx = { width: viewport.width, scheme };
      console.log(`${viewport.width}px ${scheme}`);
      const context = await browser.newContext({
        viewport,
        colorScheme: scheme,
        reducedMotion: 'reduce',
        deviceScaleFactor: 1,
        isMobile: phone,
        hasTouch: phone,
      });
      // The install hint would cover the bottom of every phone screen.
      await context.addInitScript(() => {
        try {
          globalThis.localStorage.setItem('dbk-install-hint', String(Date.now()));
        } catch {
          // Storage may be off; the hint then shows and is measured like the rest.
        }
      });
      // Signs in as the demo account (a browser would through the sign-in page).
      await context.request.post(`${BASE}/api/auth/demo`).catch(() => {});
      const page = await context.newPage();
      page.setDefaultTimeout(60_000);

      // The standard size of every form control: the map's search field at this width.
      await scene('standard', async () => {
        await open(page, `${BASE}/m/${MAP}`);
        await waitForMap(page);
        ctx.standard = await page
          .locator('input[aria-label="Search systems to add"], input[aria-label="Find a system on the map"]')
          .first()
          .evaluate((el) => {
            el.setAttribute('data-ui-guard-standard', '');
            return {
              height: el.getBoundingClientRect().height,
              fontSize: parseFloat(globalThis.getComputedStyle(el).fontSize),
            };
          });
        console.log(`  standard control: ${ctx.standard.height}px high, ${ctx.standard.fontSize}px text`);
      });

      await scene('map', async () => {
        await check(page, ctx, 'map');
      });

      await scene('widgets', async () => {
        // Every widget on (the demo account's layout), then the home system selected.
        await page.getByRole('button', { name: /^Widgets/ }).click();
        await page.getByRole('menu').waitFor();
        await settle(page);
        await check(page, ctx, 'widgets-menu', '[role="menu"]');
        for (let i = 0; i < 30; i++) {
          const off = page.locator('[role="menuitemcheckbox"][aria-checked="false"]:not([data-disabled])');
          if (!(await off.count())) break;
          await off.first().click();
          await settle(page, 200);
        }
        await page.keyboard.press('Escape');
        const home = page.locator('.react-flow__node', { hasText: /J014348|Home/ }).first();
        await home.click();
        await settle(page, 800);
        const shownIds = () =>
          page
            .locator('[data-widget]')
            .evaluateAll((els) => [
              ...new Set(
                els
                  .filter((el) => el.getBoundingClientRect().height > 0)
                  .map((el) => el.getAttribute('data-widget')),
              ),
            ]);
        if (phone) {
          // Phones: a dock of widget buttons, one widget at a time in the sheet above it.
          const dock = page.getByRole('list', { name: 'Widgets' });
          await dock.waitFor();
          await check(page, ctx, 'widget-dock', 'ul[aria-label="Widgets"]');
          // Past five widgets the last button is More, a menu with the rest.
          const buttons = dock.locator('button:not([aria-haspopup])');
          const more = dock.getByRole('button', { name: 'More' });
          const checkShown = async () => {
            await settle(page, 900);
            for (const id of await shownIds())
              await check(page, ctx, `widget-${id}`, `[data-widget="${id}"]`);
          };
          const count = await buttons.count();
          for (let i = 0; i < count; i++) {
            await buttons.nth(i).click();
            await checkShown();
            await buttons.nth(i).click();
            await settle(page, 500);
          }
          if (await more.count()) {
            await more.click();
            await check(page, ctx, 'widget-more', '[role="menu"]');
            const rest = await page.getByRole('menuitem').count();
            await page.keyboard.press('Escape');
            for (let i = 0; i < rest; i++) {
              await more.click();
              await page.getByRole('menuitem').nth(i).click();
              await checkShown();
              await page.keyboard.press('Escape');
              await settle(page, 500);
            }
          }
          if (!count) throw new Error('no widget in the dock');
        } else {
          const ids = await shownIds();
          if (!ids.length) throw new Error('no widget on the map');
          for (const id of ids) await check(page, ctx, `widget-${id}`, `[data-widget="${id}"]`);
        }
        await page.keyboard.press('Escape');
      });

      await scene('roll-planner', async () => {
        await open(page, `${BASE}/m/${MAP}`);
        await waitForMap(page);
        const point = await edgeMiddle(page);
        await page.mouse.click(point.x, point.y, { button: 'right' });
        await page.getByRole('menuitem', { name: /^Plan a roll/ }).click();
        await page.getByRole('dialog').waitFor();
        await settle(page, 700);
        await check(page, ctx, 'roll-planner', '[role="dialog"]');
        await page.keyboard.press('Escape');
      });

      await scene('ping-composer', async () => {
        await open(page, `${BASE}/m/${MAP}`);
        await waitForMap(page);
        // Never a preset: one tap on a preset sends the ping.
        await page
          .getByRole('button', { name: /^(Ping|Alert the map)$/ })
          .first()
          .click();
        const dialog = page.getByRole('dialog');
        await dialog.waitFor();
        await settle(page, 700);
        await check(page, ctx, 'ping-composer', '[role="dialog"]');
        const edit = dialog.getByRole('button', { name: /^Edit before sending/ });
        if (await edit.count()) {
          await edit.first().click();
          await settle(page, 700);
          await check(page, ctx, 'ping-composer-review', '[role="dialog"]');
        }
        await page.keyboard.press('Escape');
      });

      await scene('map-settings', async () => {
        await open(page, `${BASE}/m/${MAP}?settings=general`);
        await eachTab(page, ctx, '[role="dialog"]', 'map-settings');
      });

      await scene('account', async () => {
        await open(page, `${BASE}/account`);
        await page.getByRole('heading', { level: 1 }).first().waitFor();
        await settle(page, 700);
        await check(page, ctx, 'account', '#main');
      });

      await scene('admin', async () => {
        await open(page, `${BASE}/admin`);
        await eachTab(page, ctx, '#main', 'admin');
      });

      await context.close();
    }
  }
  await browser.close();

  const baseline = existsSync(BASELINE)
    ? new Set(JSON.parse(readFileSync(BASELINE, 'utf8')).findings)
    : new Set();
  const fresh = [...findings.keys()].filter((k) => !baseline.has(k)).sort();
  const gone = [...baseline].filter((k) => !findings.has(k) && checked.some((id) => k.startsWith(`${id} `)));

  console.log(`\n${checked.length} screens checked, ${findings.size} findings, ${fresh.length} new`);
  if (gone.length)
    console.log(`Fixed since the baseline (delete from baseline.json):\n- ${gone.join('\n- ')}`);
  if (WRITE) {
    const keep = [...baseline].filter((k) => !checked.some((id) => k.startsWith(`${id} `)));
    const doc = {
      _comment:
        'BASELINE of the UI guard: findings that were on main when the guard arrived. Only new findings fail. Fix, never add: an entry added to get a change through is a review failure.',
      findings: [...new Set([...keep, ...findings.keys()])].sort(),
    };
    writeFileSync(BASELINE, `${JSON.stringify(doc, null, 2)}\n`);
    console.log(`Wrote ${doc.findings.length} findings to ${BASELINE}`);
  } else if (fresh.length) {
    console.error(`\nNew UI findings:\n- ${fresh.map((k) => findings.get(k)).join('\n- ')}`);
    process.exitCode = 1;
  }
  if (failures.length) {
    console.error(`\n${failures.length} screen(s) could not be opened:\n- ${failures.join('\n- ')}`);
    process.exitCode = 1;
  }
}

await run();
