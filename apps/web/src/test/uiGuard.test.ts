// The UI guard (tools/ui-guard) inside `pnpm test`, when there is an instance to check:
//   UI_GUARD_BASE=http://127.0.0.1:3001 pnpm vitest run apps/web/src/test/uiGuard.test.ts
// Without UI_GUARD_BASE (CI, a plain `pnpm test`) it is skipped: it needs a running demo instance
// and a browser.
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

const BASE = process.env.UI_GUARD_BASE;

describe.skipIf(!BASE)('UI guard at 390 and 1440', () => {
  it(
    'finds no new overflow, sideways scroll, shrunk control, internal id or low contrast',
    () => {
      const run = spawnSync('sh', ['tools/ui-guard/run.sh'], {
        env: { ...process.env, BASE },
        stdio: 'inherit',
        timeout: 20 * 60_000,
      });
      expect(run.status, 'see the guard output above; rules in .claude/skills/darkbeacon-ui').toBe(0);
    },
    21 * 60_000,
  );
});
