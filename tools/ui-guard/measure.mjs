// Runs in the page (page.evaluate): finds what sticks out of its card or container, and sideways
// scrolling. Self-contained (no imports, no outside names): Playwright sends its source to the page.
//
// Returns [{ kind, what, where, by }]:
// - page-scroll: the page (or the shell's <main>) scrolls sideways.
// - scope-scroll: the screen's own root (dialog, widget, page) is wider than itself.
// - sticks-out: an element reaches past the edge of the nearest box around it (card, row, chip,
//   dialog, menu, widget, anything with a border, a background or its own overflow).
// - spills: a box's own content is wider than the box and shows outside it.
// - clipped: a box cuts its content off without an ellipsis.
// - input-size / input-font: a text input, select, combobox or textarea smaller than the map's
//   search field (`standard`, measured on the map at the same width): no local shrinking.
// - internal-id: an ESI scope, an event name or a UUID in the visible text.
export function measure({ scope: scopeSelector, standard }) {
  const doc = globalThis.document;
  const win = globalThis.window;
  const TOL = 1.5;
  const out = [];

  const readable = (el) => {
    if (!el || el.nodeType !== 1) return '';
    const tag = el.tagName.toLowerCase();
    const role = el.getAttribute('role');
    const cls = [...el.classList]
      // CSS module classes keep their local name only ("Card-module__x1Y2__title" -> "title").
      .map((c) => /__([A-Za-z][A-Za-z0-9-]*)$/.exec(c)?.[1] ?? (/^[a-z][\w-]*$/.test(c) ? c : ''))
      .filter((c) => c && !c.startsWith('react-flow'))
      .slice(0, 2)
      .join('.');
    const name = (el.getAttribute('aria-label') || el.getAttribute('data-widget') || el.innerText || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 48);
    return `${tag}${role ? `[${role}]` : ''}${cls ? `.${cls}` : ''}${name ? ` "${name}"` : ''}`;
  };

  const vw = win.innerWidth;
  const root = doc.documentElement;
  if (root.scrollWidth > vw + TOL) {
    out.push({ kind: 'page-scroll', what: 'html', where: 'window', by: Math.round(root.scrollWidth - vw) });
  }
  const main = doc.getElementById('main');
  if (main && main.scrollWidth > main.clientWidth + TOL) {
    out.push({
      kind: 'page-scroll',
      what: 'main#main',
      where: 'window',
      by: main.scrollWidth - main.clientWidth,
    });
  }

  const scope = scopeSelector ? doc.querySelector(scopeSelector) : doc.body;
  if (!scope) return [{ kind: 'missing', what: scopeSelector, where: '', by: 0 }];
  if (scope !== doc.body && scope.scrollWidth > scope.clientWidth + TOL) {
    out.push({
      kind: 'scope-scroll',
      what: readable(scope),
      where: scopeSelector,
      by: scope.scrollWidth - scope.clientWidth,
    });
  }

  const style = (el) => win.getComputedStyle(el);
  const isScroller = (cs) => cs.overflowX === 'auto' || cs.overflowX === 'scroll';
  const clips = (cs) => cs.overflowX === 'hidden' || cs.overflowX === 'clip';
  const hasPaint = (cs) => {
    const border = parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth) > 0;
    const bg = cs.backgroundColor;
    const filled = bg && bg !== 'transparent' && !/rgba\([^)]*,\s*0\)$/.test(bg);
    return border || filled || cs.backgroundImage !== 'none';
  };
  // A sideways scroller on purpose (a tab strip, a table's wrapper). A vertical scroller is not one:
  // CSS turns its overflow-x into auto too, and content wider than it is a defect.
  const sideScroller = (el, cs) =>
    (isScroller(cs) && !(cs.overflowY === 'auto' || cs.overflowY === 'scroll')) ||
    (isScroller(cs) && el.querySelector(':scope > table') !== null) ||
    el.getAttribute('role') === 'tablist';
  const BOX_ROLES = /^(dialog|alertdialog|menu|listbox|tooltip|tabpanel|region|complementary)$/;
  const isBox = (el, cs) =>
    el === scope ||
    BOX_ROLES.test(el.getAttribute('role') ?? '') ||
    el.hasAttribute('data-widget') ||
    /^(SECTION|ARTICLE|ASIDE|LI|DIALOG)$/.test(el.tagName) ||
    hasPaint(cs) ||
    clips(cs) ||
    isScroller(cs);
  const skip = (el) =>
    el.closest(
      '.react-flow__viewport, .react-flow__minimap, svg, [data-vaul-handle], [data-ui-guard-ignore]',
    ) || el.matches('svg, path, canvas, img[aria-hidden="true"]');

  const found = new Map();
  for (const el of scope.querySelectorAll('*')) {
    if (skip(el)) continue;
    const cs = style(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.display === 'contents') continue;
    if (parseFloat(cs.opacity) === 0) continue;
    const r = el.getBoundingClientRect();
    if (r.width <= 1 || r.height <= 1) continue; // screen-reader-only text

    // Its own content wider than it.
    if (cs.display !== 'inline' && el.scrollWidth > el.clientWidth + TOL && el.clientWidth > 0) {
      const textChild = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      if (cs.overflowX === 'visible' && hasPaint(cs)) {
        found.set(el, { kind: 'spills', what: readable(el), where: '', by: el.scrollWidth - el.clientWidth });
      } else if (
        clips(cs) &&
        cs.textOverflow !== 'ellipsis' &&
        textChild &&
        el.scrollWidth > el.clientWidth + 2
      ) {
        found.set(el, {
          kind: 'clipped',
          what: readable(el),
          where: '',
          by: el.scrollWidth - el.clientWidth,
        });
      }
    }

    if (el === scope || cs.position === 'fixed' || cs.position === 'absolute') continue;
    // The nearest box around it; an intentional scroller on the way means it may run on.
    let box = el.parentElement;
    let scrolled = false;
    while (box && box !== scope && !isBox(box, style(box))) box = box.parentElement;
    for (let p = el.parentElement; p && p !== box?.parentElement; p = p.parentElement) {
      if (sideScroller(p, style(p))) scrolled = true;
    }
    if (!box || scrolled || box === doc.body || box === root) continue;
    const b = box.getBoundingClientRect();
    const by = Math.max(r.right - b.right, b.left - r.left);
    if (by > TOL) found.set(el, { kind: 'sticks-out', what: readable(el), where: readable(box), by });
  }
  // Form controls at the standard size: the box drawn around the control (its own border, or the
  // shared component's wrapper) as tall as the map search field, its text as large.
  if (standard) {
    const CONTROLS =
      'input:not([type="checkbox"],[type="radio"],[type="range"],[type="hidden"],[type="color"],[type="file"]),' +
      'select, textarea, [role="combobox"]';
    for (const el of scope.querySelectorAll(CONTROLS)) {
      if (skip(el) || el.closest('[data-ui-guard-standard]')) continue;
      const cs = style(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      let box = el;
      for (let i = 0; i < 3 && box && !hasPaint(style(box)); i++) box = box.parentElement;
      if (!box || !hasPaint(style(box))) box = el;
      const h = box.getBoundingClientRect().height;
      if (h <= 1) continue;
      if (el.tagName !== 'TEXTAREA' && h < standard.height - TOL) {
        found.set(el, { kind: 'input-size', what: readable(el), where: '', by: standard.height - h });
      } else if (parseFloat(cs.fontSize) < standard.fontSize - 0.5) {
        found.set(el, {
          kind: 'input-font',
          what: readable(el),
          where: '',
          by: standard.fontSize - parseFloat(cs.fontSize),
        });
      }
    }
  }
  // Internal identifiers in visible text: ESI scopes, event names, UUIDs.
  const INTERNAL = [
    /\besi-[a-z]+\.[a-z_]+\.v\d+\b/g,
    /\b[a-z]+(?:_[a-z]+)*\.(?:\*|changed|created|deleted|updated|[a-z]+(?:_[a-z]+)+)(?![\w.])/g,
    /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
  ];
  const visible = scope.innerText ?? '';
  for (const re of INTERNAL) {
    for (const m of new Set(visible.match(re) ?? [])) {
      out.push({ kind: 'internal-id', what: `"${m}"`, where: '', by: 0 });
    }
  }
  // Only the outermost offender of a chain (a row sticking out takes its text with it).
  for (const [el, v] of found) {
    let p = el.parentElement;
    while (p && !found.has(p)) p = p.parentElement;
    if (p && found.get(p).kind === v.kind) continue;
    out.push({ ...v, by: Math.round(v.by) });
  }
  return out;
}
