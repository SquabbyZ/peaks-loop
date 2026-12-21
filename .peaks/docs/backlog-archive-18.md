## 15. The ③/④ governance closure (2026-10-17) — the loosening, kept and bounded

The maintainer ruled the four residuals of §14 in scope and left the ordering to the orchestrator. They closed as **three code slices and one decision**:

| | Commit | What closed |
| --- | --- | --- |
| **③a** | `43f3cc51` | The config-path readers: a declared map for `.gitignore` and `pnpm-workspace.yaml`, `.gitattributes` as a full-suite trigger, and an arm that rejects a mapping whose test does not read its key. |
| **③b** | `98614528` | The self-attesting skip: the allowlist is **derived from the QA-free types** (`docs`, `chore`), the read path refuses a record the writer could not have produced, and the skip line says "record says applied by …". |
| **③c** | `f7de7828` | The uncorroborated type: a `docs`/`chore`/`config` rid cannot carry `src/**` or `packages/*/src/**`. **The rule caught its own author** — the slice was `chore` and had to be retyped `refactor`, with the full evidence chain. |
| **④** | decision | The QA-phase loosening is **kept**, bounded by ③c and ③b. No code change. |

### ④ — the decision, stated

`typeRequiresQaPhase` reads the tables: `docs` and `chore` are QA-free; `config` is not. The loosening is kept for exactly those two types, with two derived bounds:

1. **Product source needs a QA-bearing type** (③c). A `docs`/`chore`/`config` rid touching `src/**` or `packages/*/src/**` is refused; it must declare `feature`/`bugfix`/`refactor`, all QA-bearing.
2. **The skip allowlist is the QA-free set** (③b). `config` can no longer be skipped; the allowlist moves with the tables instead of a hand-written list.

A `docs`/`chore` change can still touch tooling without a QA phase. That is the intended loosening: the dangerous direction is product source, and tooling is covered by the commit gate's own suite (classifier arms, standards/lint tier, hooks tests).

### Residuals, recorded not solved

- **The reverse direction of ③c is out of scope.** A config/tooling path with a reader that is not covered by the product-source rule cannot be found by the rule. Recorded.
- **A mislabeled `docs`/`chore` that touches only tooling is indistinguishable.** The type corroboration is a proxy, not a proof. The commit gate's tooling tests are the mitigation.
- **The skip record's provenance is unverifiable.** A well-formed planted record for a QA-free type reads as if `applySkip` wrote it; the wording says "record says", and ③c bounds what it can carry.
- **13 RD artifacts from the A–F sweep remain at `implemented`.** Grandfathered: retro-closing them would trip ③c (several are `chore` slices that touched `src/**`). Process debt.
- **Perf is explicitly waived, not clean.** ③c's `qa-handoff`/`handed-off` check costs 2 git spawns (~126 ms absolute) to close the late-change window; the audit artifact carries `block` honestly. ③b is `pass`.
- **Security LOWs recorded:** the `.gitattributes`/`.gitignore`/`pnpm-workspace.yaml` bound is narrower than "all config"; the `config` skip can no longer bypass; the byline is self-asserted.

### What the three slices had in common

Every first version of every arm **verified the shape the author imagined, not the mechanism production used**:
- ③a's recorded `.gitattributes` mapping named a test that never reads the file.
- ③a's first arm accepted a temp-root read and a write.
- ③c's rule saw only `src/`, not `packages/*/src/`; its `checkTypeSanity` remedy would have refused every infrastructure chore.
- ③b's first derivation arm stayed green if the derivation was reverted to a literal.

**The pattern, now four instances deep: the arm is the slice.** A gate is not tested until a *wrong* mapping, a *wrong* type, or a *wrong* allowlist reds for the stated reason. Every fix that held ended with the arm bound to the production symbol or the real file, never to a restatement.
