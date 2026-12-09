# UI guard

`guard.mjs` opens the main screens of a running demo instance at 390x844 and 1440x900 and fails on
what the owner keeps finding by hand (rules in `.claude/skills/darkbeacon-ui/SKILL.md`):

- `page-scroll`: the page or the shell's `<main>` scrolls sideways.
- `scope-scroll`: a dialog, widget or page is wider than itself.
- `sticks-out`: an element reaches past the edge of the box around it (card, row, chip, dialog, menu,
  widget, anything with a border, background or its own overflow). Intentional scrollers are skipped.
- `spills` / `clipped`: a box's own content shows outside it, or is cut off without an ellipsis.
- `input-size` / `input-font`: an input, select, combobox or textarea lower than the map's search
  field at the same width, or with smaller text (no locally shrunk controls).
- `internal-id`: an ESI scope string, an event name (`system.*`) or a UUID in the visible text.
- `contrast`: axe-core's `color-contrast` rule (4.5:1 for text, 3:1 for large text).

Screens: the map, the widgets menu, every widget (all switched on, the home system selected), the
roll planner (right click on a connection), the ping composer (and its review form; it never taps a
preset, which would send), every tab of the map settings dialog, Account and every Admin tab.

It runs against a dev server or an image with `DEMO_MODE=true`; it switches every widget on for the
demo account, so use a throwaway instance, never production. Sign in to the demo (`POST
/api/auth/demo`) right after the server starts on an empty `DATA_DIR`: the demo chain is seeded only
for an account with no maps, and the Thera and Turnur hub maps count once they arrive.

On phones the widgets are the dock at the bottom; the guard opens each from there. The standard
control size is measured from the map search field at each width (32 px and 13 px text at 1440,
44 px and 16 px at 390).

```sh
# A dev server with demo data (port of your choice), then:
BASE=http://127.0.0.1:3001 pnpm ui:guard
# Some screens, sizes or schemes only, and screenshots of screens with new findings:
ONLY='admin|account' SIZES=phone SCHEMES=dark,light OUT=/tmp/ui-guard BASE=... pnpm ui:guard
```

`pnpm ui:guard` (`run.sh`) keeps its own Playwright and axe-core in `~/.cache/darkbeacon-ui-guard`,
outside the workspace, like `tools/screenshots`. Inside the Playwright image instead:

```sh
docker run --rm --network <net> --ipc=host -v "$PWD":/work -w /tmp -e BASE=http://<demo>:3000 \
  -e UI_GUARD_BASELINE_FILE=/work/tools/ui-guard/baseline.json mcr.microsoft.com/playwright:v1.55.0-noble \
  sh -c 'npm i --no-audit --no-fund playwright@1.55.0 axe-core@4.10.3 >/dev/null &&
         cp /work/tools/ui-guard/*.mjs . && node guard.mjs'
```

It is not part of CI: GitHub-hosted minutes are spent elsewhere and the self-hosted runner is
production. Run it before reporting any UI change.

## Baseline

`baseline.json` lists the findings that were on main when the guard arrived; only new findings fail.
A finding that is gone is printed as "Fixed since the baseline": delete its line. Never add a line to
get a change through. `UI_GUARD_BASELINE=write` rewrites the entries of the screens it checked; it
is for the guard's own changes (a new screen, a new check), reviewed line by line.
