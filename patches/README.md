# patches/

Persistent patches applied to upstream dependencies via
`pnpm patch` (pnpm 10.x native patching). Each `.patch` file
here is automatically applied on `pnpm install` because the
corresponding `patchedDependencies:` entry lives in
`pnpm-workspace.yaml`.

## vitest@5.1.2.patch — Slice 2026-07-30-windows-popup

Adds `windowsHide: true` to vitest's forks-pool worker
spawn options (`dist/chunks/index.6pLw0FLK.js`,
`ForksPoolWorker#start`). Without this, vitest 5.1.2 calls
`child_process.fork` without `windowsHide`, so on Windows
each test worker briefly pops a console window before
exiting. The popup pattern is most visible when running
`pnpm test:full` because all 8 workers of the fast project
spawn in close succession.

Upstream vitest has not yet exposed a `poolOptions.forks.windowsHide`
config option (verified against /config/pool.html 2026-07-30).
Once it lands, this patch should be removed and the config
should migrate to use the upstream option instead.

Verified by:
  $ pnpm exec vitest run tests/unit/dispatch/ \\
      sub-agent-dispatcher.test.ts
  Test Files  1 passed (1)
  Tests  6 passed (6)
  Duration  305ms

To regenerate this patch after upgrading vitest:
  $ pnpm patch vitest@<new-version>
  # edit the extracted copy
  $ pnpm patch-commit <extracted-dir>

## @stryker-mutator__vitest-runner@10.1.1.patch — vitest 5 circular config

`@stryker-mutator/vitest-runner@10.1.1` renders its debug diagnostic with
`JSON.stringify(this.ctx.config)`. Vitest 5's resolved config is circular
(`resolvedProjects[].viteConfig.test`), so with `fileLogLevel: 'debug'` (the
peaks-mut diagnostic channel) every `peaks mut run` failed before the dry run
with `TypeError: Converting circular structure to JSON`. The patch catches that
one serialization failure and logs a marker instead; the run itself is
unaffected.

Measured before the patch: `peaks mut run --test-files
tests/unit/services/session/get-session-dir.test.ts --mutate
src/services/session/getSessionDir.ts` exit 1, code `MUT_FAILED`, diagnostic
`stryker-failure.log`. After: exit 0, 33 mutants / 33 killed / killRate 1.

To regenerate this patch after upgrading the runner:
  $ pnpm patch @stryker-mutator/vitest-runner@<new-version>
  # edit the extracted copy
  $ pnpm patch-commit <extracted-dir>
