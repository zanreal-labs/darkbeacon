---
name: darkbeacon-ui
description: Darkbeacon's UI rules as yes/no checks (simplicity, one component per job, cards, buttons, copy, places, popups, sheets, toasts, settings scopes, overflow, contrast, forms) plus the guards that enforce them and the checklist before reporting. Load before changing anything under apps/web, and before saying a UI change is done.
---

# Darkbeacon UI rules

Every rule is a yes/no check. `docs/design.md` has the reasoning; where they disagree, ask.

## 0. The owner's three rules

> "wszystko robimy najprościej jak to tylko możliwe, bo im bardziej komplikujesz UI tym mniej się to przydaje"

- Fewest elements, fewest words, least information first. No extra options, shortcuts, badges,
  explanations or metadata nobody asked for. When unsure, leave it out.
- No walls of text, no checkbox lists: one clear action ("Grant access to all") beats a set of
  options, unless the owner asked for the choice.
- Never internal identifiers on screen: no ESI scope strings, event names (`system.*`), ids, UUIDs.

> "wszystko musi być proste w obsłudze, jeśli się da to robimy to onboardingowo"

- A setup is a guided flow where possible: one question per step, a clear step title, smart
  defaults preselected, one primary action. An empty state starts that flow inline (`EmptyState`).

> "wykorzystajmy ile się da z materiałów dostarczanych przez CCP"

- EVE things show CCP's images: portraits, corporation and alliance logos, ship renders and type
  icons from `images.evetech.net` (helpers in `ui/Avatar.tsx`, never a URL built in a screen); game
  UI icons from the Image Export Collection, shipped locally. Every image has a `size` param, a 2x
  `srcSet` and a text fallback (`Avatar` initials or the name).

## 1. Scope of a change

- Change only what was asked. Anything else you notice goes in the report, not in the diff.
- The owner's message and screenshots win over this file. An example they send is the specification:
  list what is on it, build that, and compare point by point before reporting.
- A reported defect is a class: fix every instance in apps/web in the same change (grep for it).
- Never add a line to a guard baseline to get a change through. Baselines only shrink.

## 2. One component per job (apps/web/src/ui, from `../ui`, never radix-ui directly)

| Job | The one component |
| --- | --- |
| Card | `Card` › `CardHeader` › `CardBody` (`flush` + `Rows`/`Row` for lists) › `CardFooter`; `Disclosure` |
| Action | `Button` (`primary`/`secondary`/`ghost`/`danger`), `IconButton` |
| Page | `Page` + `PageHeader` + `Stack` |
| Window | A sheet, never a centred modal (the owner, 2026-12-23): `DialogContent`, `DialogSheet` (wide: map settings), `DialogPanel`, `ConfirmDialog`. From the right edge on wide screens, from the bottom on phones |
| Phone sheet | `Drawer` / `PanelDrawer` (Vaul, `ui/Drawer.tsx`) with `SheetHeader`/`SheetBody`/`SheetFooter`; `usePhone()` |
| Dropdown | `Menu` + `MenuItem`/`MenuCheckboxItem`; map right-click `components/ContextMenu` |
| Toast, notification | `toast()` / `showPing` (Sonner, `ui/Toast.tsx`); nothing hand-rolled |
| Tooltip | `Tooltip` (`shortcut` prop), `IconButton` `label`; on the map through `mapPopups` |
| Pilot in a list | `PilotRow` (`map/widgets/LocalSection.tsx`) |
| Shortcut | `Kbd` / `KbdGroup` (`ui/Badge.tsx`) |
| Form control | `Field` around `Input`, `Textarea`, `Select`, `SearchPicker`, `MultiCombobox`, `Switch`, `Checkbox`, `ChoiceGroup` |
| Status | `Badge`, `StatusDot`, `Callout`, `EmptyState`, `Skeleton` |
| A place | `pingPlace` (`packages/shared/src/ping-place.ts`) |

- No second implementation, no local card/button/chip/sheet/toast styles in a screen's CSS. A
  missing feature goes into the primitive once. Copy the neighbouring screen's structure 1:1.

## 3. Cards and layout

- Cards on a page share one anatomy: header (title, one line, optional action) › body › optional
  footer (actions only). If one sibling has a header icon or a footer, they all do, or none.
- One surface per card; at most one primary button per card and per dialog.
- Settings and actions above long lists (history, audit, kills, sessions); a list over ~10 rows
  gets "Show more". Nobody scrolls through history to reach a switch.
- Back is one button at the top left, before the title, once per screen.

## 4. Nothing leaves its box (guarded at 390 and 1440)

- No sideways page scroll. No element past its card, row, chip, dialog, menu or widget edge.
  Long names and chip rows wrap (`min-width: 0`, `flex-wrap`, `overflow-wrap: anywhere`) or
  truncate with a CSS ellipsis and our tooltip. Test with 37-character corp names and 5 chips.

## 5. Actions, popups, toasts

- Anything that does something is a real `Button`/`IconButton`/`MenuItem`, the size of its
  neighbours. Never an underlined or bare-text link. `<a>`/`Link` only to go to another page.
- In a band of buttons, Ping is first or last, never in the middle. Label "Ping", nothing else.
- On the map ONE popup at a time: every tooltip, hint, peek and context menu goes through
  `mapPopups` (`map/mapPopups.ts`). Never a native `title=` in `apps/web/src/map` (guarded).
- Every toast and notification is Sonner via `ui/Toast.tsx`. Every phone sheet is the one Vaul
  `Drawer`.

## 6. Copy (guarded by `apps/web/src/test/uiCopy.test.ts`)

- No "·" or "•" separators: separate elements with a gap, or a sentence.
- No trailing "…" or "..." in labels, buttons, menu items, titles, placeholders, even before a
  dialog. Only progress ("Saving…"); cut text uses CSS `text-overflow: ellipsis`.
- No parenthesised asides in labels: "System (follows each computer)" → label + `Field` hint.
- Shortcuts are `Kbd` chips (`shortcut` on `Tooltip`/`IconButton`, `aria-keyshortcuts`), never "(A)".
- Places one way, from `pingPlace`: "Whatever Bay (Home)", "J120412 (WH1 > WH2)", "Uedama (WH1)",
  "Amamake" (no empty parentheses, no class).
- Plain English sentences; buttons say what they do ("Connect bot").

## 7. Where a setting lives

| Scope | Who | Where |
| --- | --- | --- |
| Account | The person, on every map | `/account` |
| Map settings | Map admins, for everyone on the map | Map settings dialog (`?settings=`) |
| Instance | The server owner | `/admin` tabs |
| View and layout | The person, on this map | Menus on the map (widgets/views, map controls) |

- One setting, one place, never in two scopes. Say in the report which scope a new one is in.

## 8. Colour, contrast, states

- Neutral Geist tokens only (`--dbk-color-*`, themes in `packages/theme-sdk/src/themes.ts`); no
  hex, no new hue in a screen. Signal colours only for their meaning.
- Text and meaningful icons ≥ 4.5:1 in light, dark and high contrast (guarded with axe). Text on a
  coloured tag picks dark or white with `readableTextOn()` / `contrastRatio()` (theme-sdk).
- On/off, connected/not differ by more than colour: different words ("Connected as X" vs "Not
  connected"), a different control, an icon. Side-by-side screenshots: if you squint, it fails.
- Loading is a `Skeleton` the size of what comes; spinners only in buttons and pickers.

## 9. Forms

- Every input, select, combobox trigger and textarea is the shared component at one size: the map
  search field's (`--dbk-control-height`, 44 px on phones). No `size="sm"` in a form, no local
  `height`/`font-size` on a control (guarded against the search field).
- The most important choice comes first and is the most visible (ping level Strategic/Peacetime:
  large `ChoiceGroup` cards at the top, never a small `Segmented` at the bottom).
- At 390 px fields stack full width, labels above; side by side only if each keeps ≥ 160 px. Footer
  buttons stack rather than wrap. Inputs ≥ 16 px text on phones, `inputMode="numeric"` for numbers.

## Guards

- `pnpm test` runs the copy guard (`uiCopy.test.ts`): "·", trailing "…", "(A)", asides, native
  `title=` in the map. Fixed one → delete its line in `ui-copy.baseline.json`
  (or `UI_COPY_BASELINE=prune`).
- `BASE=http://127.0.0.1:<port> pnpm ui:guard` (or `UI_GUARD_BASE=… pnpm vitest run
  apps/web/src/test/uiGuard.test.ts`) against a `DEMO_MODE=true` dev server: map, widgets, roll
  planner, ping composer, every map settings tab, Account, every Admin tab at 390 and 1440; fails on
  sideways scroll, overflow, shrunk controls, internal ids and contrast. `tools/ui-guard/README.md`.
- No GitHub Actions job runs the browser guard: run it yourself before reporting.

## Before you report

1. Lint, typecheck, the tests of the touched files, `uiCopy.test.ts` and `pnpm ui:guard` green.
2. Screenshots at 390 and 1440 of the changed screen, origin/main and branch side by side.
   Take them against the production CSS order (`next build` + `next start`: the dev server loads
   stylesheets in another order, so a one-class override can win in dev and lose in prod) and in
   WebKit too (Playwright `webkit`, or the `mcr.microsoft.com/playwright` image), not only Chromium.
3. Before/after of the main screens you did not mean to touch (map, map settings, Account, Admin):
   any difference is explained or reverted.
4. Count: same card anatomy, one primary, no "·"/"…"/"(A)", buttons not links, Ping first or last,
   one popup on the map, one input size.
5. Check every earlier request of the owner on this topic, not only the last brief. List what you
   noticed but did not change.
