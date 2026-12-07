/**
 * peaks-loop-internal-runtime standalone vitest config.
 *
 * Only tests files under this package's tests/ tree. Does NOT pull in the main
 * peaks-loop vitest config or another workspace package's tests.
 *
 * WHY THIS EXISTS. The package's `test` script used to run
 * `vitest run tests/unit/runtime`, a directory that never lived here — the cases
 * moved to the root suite — so `pnpm -r --filter "./packages/*" run test` exited
 * 1 on every OS with "No test files found". `passWithNoTests: false` is the
 * policy that makes an empty collection a RED run, and tests/runtime-surface.test.ts
 * is the evidence this config collects.
 *
 * The worker cap is the repository-wide policy, imported from `vitest.workers.ts`
 * at the repo root rather than restated as a number here. That import does load:
 * vite bundles a config with esbuild, and esbuild INLINES relative specifiers, so
 * the policy module is compiled into this config's own bundle. The `.js` spelling
 * is what the NodeNext program in `config/eslint/tsconfig.lint.json` needs — this
 * file is in that program. `tests/unit/standards/vitest-worker-cap.test.ts` walks
 * the filesystem and names any config that drops the import or hard-codes a
 * number in its place.
 */
import { defineConfig } from 'vitest/config';
import { maxWorkers as workerCount } from '../../vitest.workers.js';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    testTimeout: 20_000,
    hookTimeout: 30_000,
    pool: 'forks',
    maxWorkers: workerCount,
    passWithNoTests: false
  }
});
