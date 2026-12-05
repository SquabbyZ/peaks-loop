# Release flow — peaks-loop

The procedure below is the one observed and corrected in 4.4.0. The tag is authoritative:
`publish.yml` triggers on `v*.*.*` and does NOT auto-bump, so the tag's version must already
equal the bumped root version. CI publishes through npm OIDC trusted publishing — no token
is stored, read, or passed.

## 1. Bump every version carrier

One release commit carries all of these:

- **Root** `package.json#version` — `node scripts/bump-version.mjs --to X.Y.Z` (or omit `--to`
  for the smallest semver unit). The script bumps every publishable workspace package under
  `packages/` in lockstep: `peaks-loop-internal-runtime`, `peaks-loop-mut`,
  `peaks-loop-shared`, `peaks-loop-shared-channel`, `peaks-loop-workspace-runtime` (five
  today; the script discovers non-private, cleanly versioned packages).
- **Marketplace** `.claude-plugin/marketplace.json` — both `metadata.version` and the
  `peaks-loop` plugin's `version`.
- **`CLI_VERSION`** in `packages/peaks-loop-shared/src/version.ts` and
  **`RUNTIME_VERSION`** in `packages/peaks-loop-internal-runtime/src/index.ts` — both are
  written by `scripts/sync-version.mjs`, which runs inside `pnpm build` and `pretest`; the
  release commit must therefore follow the build, not precede it.
- **`CHANGELOG.md`** — a `## X.Y.Z — YYYY-MM-DD` section with the version level
  (patch / minor / major) and the user-visible changes.
- **`.peaks/lint/expired-grace-baseline.json`** — move `currentMinor` to the new `X.Y`.
- **`.peaks/lint/backcompat-expired-acceptance.json`** — renew an expired entry's `reviewBy`
  only within the two-minor cap. Adding an entry is a reviewed diff; never widen a window
  without the review the note requires.

## 2. Build before the release commit, and prove `dist` carries the new version

**Run the version preflight BEFORE `pnpm build`.** It compares the root `package.json` and
every `packages/*/package.json` against the previous release tag and exits 1 naming EVERY
package that did not move — a root-only bump re-publishes the subpackages unchanged. It
reuses the release precheck's own `runPackageVersionBumped` layer, so there is no second
comparator. A comparison it cannot make (no visible release tag) also exits 1; it is never
reported as safe.

```bash
pnpm release:preflight
```

Only when that is green, build:

```bash
pnpm build
```

`build` runs `sync-version` → `clean-dist` → every workspace package build → generated
artifacts → root `tsc` → build-integrity checks. Two facts to prove before committing:

```bash
node -e "console.log(require('./packages/peaks-loop-shared/dist/version.js').CLI_VERSION)"
node -e "console.log(require('./packages/peaks-loop-internal-runtime/dist/index.js').RUNTIME_VERSION)"
```

Both must print the new version. The pre-commit checker imports the `dist`, and
`sync-version` writes source but not `packages/peaks-loop-shared/dist` — committing before
the build leaves a stale `dist` behind a correct source file.

## 3. Run the precheck locally BEFORE tagging

```bash
peaks release precheck --strict --project .
```

The six layers are `rootVsShared`, `tagCollision`, `changesetStaged`, `workspaceLockstep`,
`registryPublished`, `packageVersionBumped`. `--strict` turns a layer the local host cannot
verify into a blocker, so the check cannot read "ok" when it could not check. Do not pass
`--tag-already-pushed` locally — that flag belongs to CI, where the run IS the pushed tag.
CI runs the same command with `--strict --tag-already-pushed` at publish; the local run is
the early warning that keeps 4.4.0's "tag first, discover the failure in CI" from repeating.

## 4. Run the FULL integration suite before tagging

The push gate's integration smoke (`scripts/integration-surface-smoke.mjs`) is
conditional and covers only the surface-asserting subset. A release covers more:
run the whole integration suite once, after the main push and before the tag, so
a tag cannot ship a suite that only passed locally in part.

```bash
pnpm test:integration
```

That is the repo script for `vitest run --config vitest.config.integration.ts
tests/integration`. Attach its result — pass/fail counts and exit code — to the
release notes and the release commit. Do not tag when it is red, or when it did
not run. The smoke leg protects ordinary pushes; this full run is the release's
evidence.

## 5. Commit, annotate, push main + tag

```bash
git add -A
git commit -m "chore(release): vX.Y.Z"
git tag -a vX.Y.Z -m "vX.Y.Z"
git push origin main
git push origin vX.Y.Z
```

- The commit author is SquabbyZ alone. Never add an AI co-author trailer.
- The tag is annotated and matches the root version exactly; a mismatch is refused by CI's
  exact-tag gate.
- Push order matters: main first, then the tag. The pre-push gate can run the full suite
  (roughly 8–10 minutes when the diff touches `docs/**`); keep the SSH connection alive with
  `GIT_SSH_COMMAND="ssh -o ServerAliveInterval=20 -o ServerAliveCountMax=30"` if it drops.

## 6. Verify the registry — and read a 404 correctly

Publishing is asynchronous propagation, not an instant write:

```bash
curl -sI "https://registry.npmjs.org/peaks-loop/X.Y.Z" | head -1
```

A 404 immediately after CI reports success is propagation lag, not a failed publish. Retry
the URL (and the per-package `peaks-loop-<suffix>/X.Y.Z` URLs) before re-tagging; a re-tag
publishes a second time and can skip a version. `npm view peaks-loop@X.Y.Z` can also serve a
stale cached packument, so prefer the registry URL as the source of truth.

## 7. Announce behavior-breaking items a minor release carries

A minor release announces every behavior change in `CHANGELOG.md` and the release notes.
The 4.4.0 worked example has two:

- **Mutation floor raised 0.80 → 0.89** (product-level): a report below 0.89 now fails;
  existing files in the 0.80–0.889 band need tests or a narrower changed-hunk scope.
- **Design-conformance window closed**: `design/check-<rid>.md` became a hard requirement
  in 4.4.0 — a feature slice without it now fails instead of warning. Consumer projects with
  an unpaid window run `peaks design check --gate`; a slice with no UI surface produces
  `not-applicable`, which is the accepted verdict.

If a release carries neither, say so in the CHANGELOG rather than leaving the question open.

## 8. API/DB release checklist (N-1 rollback + expand-contract)

A release that changes an API contract or a database schema ticks BOTH lists before tagging.
The mechanical half of the API list is `peaks api check --diff <base-doc> <head-doc>`: a
`DIFF001`–`DIFF009` breaking change fails the command, and only a compatible change exits 0.

**expand-contract（先加可空列 → 双写/回填 → 再删旧列）**

- [ ] 先加可空列/表，默认值由服务端回填
- [ ] 双写并回填历史数据，抽样校验新旧一致
- [ ] 读路径切到新列/表
- [ ] 停止双写
- [ ] 再删除旧列/表（至少一个发布周期之后）

**N-1 回滚**

- [ ] 每个迁移都有 down，或记录不可逆原因与人工恢复步骤
- [ ] 上一版本进程能读取新 schema（expand 阶段保证）
- [ ] 预发环境完成一次回滚演练
- [ ] 回滚后数据无损，外键与索引恢复

## Hard rules

Truth only. Never `--no-verify`, never `PEAKS_SKIP_PIPELINE_VERIFY`, never hand-edit a gate
ceiling, never add an AI co-author trailer. The tag is the authority; the local precheck is
the early warning; the registry URL is the proof.
