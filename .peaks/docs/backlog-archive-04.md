## 3. File-size debt (**ACCEPTED 2026-10-19 — tracked, not paid down**)

> **Decision 2026-10-19 (user):** the shrink-only ratchet in §7.8 is the policy; the debt below is
> recorded, not a worklist to burn down. A file is split when a slice has a behavioural reason to
> touch it. Re-evaluate only if the census grows despite the ratchet.

> **Corrected 2026-09-24.** This section used to be a table titled "800-line cap" whose numbers were
> measured before `cf21d188`. Both the title's number and every row were wrong by the time you read
> them. Re-measure rather than carry these forward — this table has already gone stale once, by
> exactly the mechanism §3.3 records.

### 3.1 Which cap is real

**Corrected 2026-09-30 (rid `2026-09-30-cap-unify-01`): the raw-line policy has one
home now, and `DEFAULT_FILE_SIZE_THRESHOLD = 800` is gone.** Two numbers still
describe the tree, because they measure different things — that divergence is now
documented rather than accidental:

| Rule                                                                                    | Where                                                                                                                                                                                                                                                                              | Unit / scope                                                                                                                                                                                                       |
| --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **300 raw lines** (`src/`, `packages/`, `scripts/`), **500** for the root `tests/` tree | `src/services/scan/file-size-policy.ts` — read by `src/services/scan/file-size-scan.ts` (diff-scoped `peaks scan file-size`) and counted whole-tree by `scripts/lint/file-size-census.ts`, which seeds the gate's `fileSizeOverCap` ceiling (**174** files as measured 2026-09-30) | **raw** lines, `readFileSync(f,'utf8').split('\n').length`                                                                                                                                                         |
| `max-lines: 400` (error)                                                                | `config/eslint/.peaks-rules.cjs:102`, with `skipBlankLines: true, skipComments: true`                                                                                                                                                                                              | **effective** lines (blank + comment lines excluded) — a lint finding, **98** of them. Intentionally unchanged until the splits land; tightening it would raise `eslintFindings`, which `lint-gate.md` §5 forbids. |

`.peaks/docs/lint-gate.md` §4 slice 5 keeps the two populations side by side (98 vs 174) and §3 carries the `fileSizeOverCap` row; the descent happens by splitting
files, never by re-deciding the cap.

**`peaks scan file-size` does not audit the tree.** It checks the git diff against `--base-ref`
(default `HEAD`), so on a clean tree it reports `checkedFiles: 0`. That is correct behaviour, not a
broken gate — and it is why a repo-wide reformat can carry a file past the threshold with no
diff-gate moment that names it.

### 3.2 Measured at `9a375262`

| File                                                   | raw  | **effective** (the number that counts) | vs 400 |
| ------------------------------------------------------ | ---- | -------------------------------------- | ------ |
| `src/cli/commands/code-runtime-commands.ts`            | 947  | **738**                                | +338   |
| `src/cli/commands/dispatch-commands.ts`                | 1076 | **790**                                | +390   |
| `tests/unit/standards/repo-citation-integrity.test.ts` | 1409 | **557**                                | +157   |
| `src/services/artifacts/artifact-prerequisites.ts`     | 791  | **410**                                | +10    |

All four are over. The old table called `code-runtime-commands.ts` "**one line from the cap**" — it
was one line from _800 raw_, which is not the cap.

`tests/**` is **not** exempt: the override at `.peaks-rules.cjs:217` turns off `no-magic-numbers`,
`complexity`, `max-lines-per-function` and `no-explicit-any`, but **not** `max-lines`.

Reproduce — `max: 0` makes eslint print its own effective count per file:

    npx eslint --no-eslintrc --no-ignore --parser @typescript-eslint/parser \
      --rule '{"max-lines":["error",{"max":0,"skipBlankLines":true,"skipComments":true}]}' <files>

**They are NOT waived** — an earlier revision of this section claimed they were, and that claim is
false. `.peaks/lint/baseline.json` cannot match them at all; see §2.10. What keeps them quiet in an
ordinary run is that `peaks lint check` is **diff-scoped**, not the waiver.

### 3.3 Why the numbers moved — and it was one commit

At `ae46e118` (where the old table was measured) three of the four reproduce exactly: **799 / 836 /
768**. The fourth reads **1297**, five above the table's 1292 — consistent with the table being
measured slightly earlier in the session that wrote it.

Every one of them then moved in the **same** commit: `cf21d188`, "style: format the repository
(1129 files)". That commit is **pure formatting**, proven rather than asserted — the `ae46e118` blob
of a file, run through the repository's prettier config, equals the `cf21d188` blob **byte-for-byte**
(`diff lines: 0`). So 799 → 947 on `code-runtime-commands.ts` is 148 lines of reflow, zero semantics.

This is the **known, user-adjudicated cost** of `cf21d188`, not a new defect. Its own message records
the plan "format first, then re-derive the line-size caps from the post-format distribution" and
attributes the ceiling movement exactly (`max-lines` 73 → 101, `max-lines-per-function` 423 → 559,
+28 + +136 = +164). What that plan did not include was updating this table.

**Do not read these four rows as a worklist unless someone decides they are one.** The caps were
ruled to stay; what is over is over by decision. The honest description is "known debt, waived by
`baseline.json`", not "about to be split".

---
