#!/usr/bin/env sh
# `pnpm ui:guard`: runs guard.mjs with its own Playwright and axe-core, kept outside the workspace
# (like tools/screenshots), in ~/.cache/darkbeacon-ui-guard. Needs a running demo instance at BASE.
#   BASE=http://127.0.0.1:3001 pnpm ui:guard
set -eu
here=$(cd "$(dirname "$0")" && pwd)
dir=${UI_GUARD_HOME:-${XDG_CACHE_HOME:-$HOME/.cache}/darkbeacon-ui-guard}
playwright=${PLAYWRIGHT_VERSION:-1.62.1}
mkdir -p "$dir"
if [ ! -f "$dir/node_modules/playwright/package.json" ] || [ ! -f "$dir/node_modules/axe-core/package.json" ] ||
  ! grep -q "\"version\": \"$playwright\"" "$dir/node_modules/playwright/package.json"; then
  (cd "$dir" && [ -f package.json ] || echo '{"private":true,"type":"module"}' > package.json)
  (cd "$dir" && npm i --no-audit --no-fund --silent "playwright@$playwright" axe-core@4.10.3)
  (cd "$dir" && npx playwright install chromium)
fi
cp "$here/guard.mjs" "$here/measure.mjs" "$dir/"
UI_GUARD_BASELINE_FILE="$here/baseline.json" exec node "$dir/guard.mjs"
