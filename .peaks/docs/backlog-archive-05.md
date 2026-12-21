## 4. Smaller, recorded

- **The ESLint coverage guard has an untracked-pair window** (`tests/unit/lint/eslint-rules-config-coverage.test.ts`
  enumerates **`git ls-files`**). Found 2026-09-24 while adding `scripts/packages-build-prerequisite.mjs`:
  a new `.mjs` shadowed by its own new `.d.mts` sits **outside the lint program**, and the guard is
  **green while the pair is untracked** — it only reddens on the commit that tracks them. Measured: with
  the pre-fix config and the file staged, the guard names exactly
  `['scripts/packages-build-prerequisite.mjs']`; with the shipped config, `[]`. The fix shipped (one path
  added to `config/eslint/tsconfig.lint.json`, program **+1 member / −0**, so no pre-existing file got
  stricter), and all five untracked in-scope files of that commit were driven through to show the fix was
  **complete** — but the **window itself is unfixed**: a contributor whose commit is the first to track
  such a pair sees the guard fail on a commit that already contains its remedy. Recorded here because the
  only earlier copy of this was in a **gitignored** handoff.
- **`handoff-service.ts` is not routed to the `RuntimeRoot` seam** — inline `join('.peaks','_runtime',…)` string
  building. Rationale for not doing it (4.0.49) is recorded: wiring its relative form reintroduces a fragment
  round-trip carrier.
- **The structural seam's 95 unguarded slots across 48 files** — the compiler is the worklist; the property holds
  only where the seam is used.
- **`gateEvidence`'s field set is still unpinned** — `writing-handoff-frontmatter.md:65` remains true even though
  the field is now real end-to-end.
- **The 4.0.8 baseline is frozen** — `peaks baseline audit` reports `consistent` while pointing at a frozen row.
- **`RUNTIME_NPM_VERSION` (0.0.21) and the internal-runtime package version are out of sync** (since 4.0.43). Note
  `sync-version.mjs` writes `RUNTIME_VERSION` in the runtime package's `src/index.ts`, not this constant.
- **`peaks-ide` audit-log assistant** (4.0.53 AC-7) — deferred, still not implemented.
- **superpowers four clauses** — still zero test coverage.
- **`fanout-mandatory.md` wording** — unpinned by any AC, though its three factual claims are currently true.

---
