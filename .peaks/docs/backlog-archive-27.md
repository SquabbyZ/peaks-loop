## 23. Twelve gate defects found while implementing §22.1 / §22.3 / §22.4 / §22.10 (2026-10-28)

> One line: implementing four backlog items in ONE session surfaced **twelve** defects in the machinery those items
> had to pass through — and every one of them was found by a **gate refusing a legitimate change**, not by a test
> going red. Two are the same shape as the §22 session's theme: **a rule that reads the wrong identifier** decides
> something it should not (§23.1, §23.2). Two are the same shape as each other: **a new input kind arrives, and the
> surface it opens was never probed** (§23.3, §23.5). The last two are the shape this document exists to kill: **a
> claim that reads as a declaration but claims nothing** (§23.4), and **a rule whose message does not say what it
> counted** (§23.6).
>
> **The one with the widest reach is §23.11, and it is worth reading first**: ONE identifier disagreement — a slice's
> rid exists in two spellings, because the request writer stamps `NNN-` on the artifact filename while the CLI is
> handed the un-numbered rid — produced **three different defects on three different surfaces** (§23.1 the claim-table
> gate accusing a sibling slice, §23.10 the compliance rate averaging over spellings instead of slices, §23.11 the
> transition and the verifier each wanting the OPPOSITE spelling). The repository already had the rule that
> reconciles the two spellings — `requestIdFromFileName` / `NUMBERED_PREFIX_RE` — and **two of the three surfaces did
> not use it**. The lesson is not "add a normalisation"; it is **"when two surfaces disagree about an identifier,
> find the ONE rule that already reconciles them and use it in both"** — and **"a metric's denominator deserves the
> same scrutiny as its numerator"**.
>
> The other two with a lesson worth carrying: **§23.9** — a test that asserts a value pins the value, not its
> provenance, so a test can be green while the thing it was written to prevent is happening; and **§23.5** — a
> function that no production code calls has an attack surface nobody has measured, and the day it gets its first
> caller is the day the defect becomes live.
>
> And **§23.12**, which is the quietest of the twelve: six test cases that **passed**, looked like BDD form at a
> glance, and were still non-compliant — because the contract measures the **leading comment region** of a body,
> and the scanner stops at the first executable line. A file that merely CONTAINS the three comments is not a file
> that has them in the right place.

### 23.1 The type-corroboration gate looks up the claim table with a rid the table does not use

- **Where**: `src/services/artifacts/rd-transition-gates.ts:190` —
  `const own = claims.get(options.requestId) ?? claims.get(slugifyDescription(options.requestId));`
  against `src/services/scan/rid-change-claims.ts`, whose keys come from `requestIdFromFileName(name)`.
- **MEASURED 2026-10-28**: the request ids as `peaks request init` wrote them carry the numbered filename prefix
  (`002-2026-10-28-22-3-runtime-root-guard`), but `requestIdFromFileName` **strips that prefix**, so the claim
  table's keys are the un-numbered ids (`2026-10-28-22-3-runtime-root-guard`). The lookup therefore missed,
  `own` came back `undefined`, and the gate fell back to judging **the whole working tree** against the declared
  type. A `chore` slice touching only `tests/**` was refused with
  `TYPE_CORROBORATION_VIOLATION` naming **three `src/**` files that belonged to two sibling slices** —
  `src/cli/commands/observability-commands.ts`, `src/services/artifacts/prerequisite-path-census.ts`,
  `src/cli/commands/observability-commands-session-row.ts`.
  Measured directly: with the numbered rid the transition refuses; with the **un-numbered** rid the same
  transition succeeds (`chore` → `implemented` → `qa-handoff`, exit 0).
- **Why it matters**: the fallback exists to catch an unclaimed `src/**` change, but it fires when the claim table
  is perfectly complete — the anti-lie check becomes a false accusation. And it lands on **whichever slice declares
  a tooling-only type**, which is the slice least able to carry `src/**` in the first place.
- **What it needs**: the lookup must use the same id the table is keyed by. Either the gate should normalise the
  rid the way `requestIdFromFileName` does, or `readRidChangeClaims` should key by the rid as the request was
  **given** rather than the one read off a filename. The second is the smaller change and matches the rid every
  other surface prints.

### 23.2 `peaks prd check-blocks` cannot find a session-scoped PRD artifact

- **Where**: `src/services/prd/prd-blocks-checker.ts:83` (`findPrdArtifact`) and its only caller.
- **MEASURED 2026-10-28**: the two direct candidates are `.peaks/_runtime/prd/requests/<rid>.md` and
  `.peaks/_runtime/change/<rid>/prd/requests/<rid>.md` — **neither is the session layout**, which is
  `.peaks/_runtime/<sessionId>/prd/requests/<rid>.md`. The fallback glob
  (`:104-110`) joins `join(runtimeRoot, sessionOrChange, sub, requestId)` **without the `.md` suffix**, so the
  session-scoped file is never found either. Measured: `check-blocks <bare-rid>` exits 1 with
  `artifactPath: "(not found)"` and reports all four mandatory blocks missing; `check-blocks <rid>.md` finds it
  and reports 4/4 present. The CLI's own help says `<request-id>`, so the documented spelling is the one that
  does not work.
- **Why it matters**: a checker that cannot find the artifact reports the artifact as missing. The command is
  documented as the check on the PRD body, and it answers "you wrote nothing" about a body that exists and is
  complete — the §22 session's exact shape, in a different command.
- **What it needs**: the fallback must append `.md` (or try both), and the direct candidates should include the
  session layout. One line each, and a test that drives the **bare** rid.

### 23.3 A tag name can be read as a git option — the gate's own diff was the injection point

- **Where**: `.husky/gate/changed.mjs`, the changed-set diff.
- **MEASURED 2026-10-28** (by the RD slice that fixed it): a tag name is repository-controlled, and git reads an
  argv element starting with `--` as an option. `git diff --name-only '--output=pwned.txt...HEAD'` **wrote a file
  named `pwned.txt...HEAD`** — measured in the working tree during that slice. The base of a tag push IS a tag
  name, so the base reached git's argv as a name.
- **The fix**: the base and the tip are resolved to **SHAs** before they reach git's argv — a SHA is hex and
  cannot be an option. `revParse` also rejects an option-shaped ref (exit 1), and git's refname rules forbid
  control characters and newlines, so there is no terminal-escape path. The test arms pin both halves: the
  option-shaped tag is refused **and** no file appears.
- **Why it is here rather than only in the slice's notes**: the injection was not hypothetical and was not
  caught by any existing test — the pre-push gate had never been handed a tag name before, because it had never
  handled a tag push (§22.10). **A gate that gains a new kind of input has a new attack surface**, and the
  surface was open for exactly as long as the feature was new.

### 23.4 A claim with a literal placeholder counts as a declaration

- **Where**: `src/services/scan/rid-change-claims.ts` (`hasChangedPathsSection` / `parseChangedPathLines`) and
  the artifact template the RD role starts from.
- **MEASURED 2026-10-28**: the request template ships a `## Changed paths` section whose body is the literal
  line `changedPath: <path>`. The reader treats the **heading** as the switch ("an artifact that carries the
  heading HAS declared"), so a template that was never filled in reads as a slice that declared **one path named
  `<path>`** — which claims nothing, while the table counts the rid as declared. The table then looks COMPLETE,
  so the anti-lie fallback runs, and every real `src/**` change in the working tree reads as unclaimed.
- **Why it matters**: this is §23.1's trigger. A template that claims to be a declaration is a declaration that
  claims nothing, and the two facts cancel in the worst direction: the table says "nobody claimed this", so the
  gate blames a slice for another's change.
- **What it needs**: either the template must not ship the heading (an unfilled placeholder then reads as "not
  declared", and the fallback stands down honestly), or the reader must treat a `<...>` placeholder as not-a-path.
  The first is the smaller change and removes the ambiguity at the source.

### 23.5 A slice id from the event stream reaches the filesystem as a path — the reader credited a file outside the session

- **Where**: `src/services/observability/session-metric-rows.ts` (`judgeSessionCompliance`) and the new
  `src/cli/commands/observability-commands-session-row.ts` that calls it.
- **MEASURED 2026-10-28** (by the RD slice that fixed it): the slice id comes from the **event stream**, and it is
  substituted into the compliance spec's declared artifact paths before the filesystem is probed. A slice id of
  `a/../../../outside/code-review-evil` made the reader credit a file planted **outside** the session directory, and
  the compliance rate read **0.833** — a file that belongs to no slice was counted as one of that slice's steps.
- **Why it is here and not only in the slice's notes**: this path was **unreachable in production** until §22.1 gave
  the module its first caller. The defect lived in a function whose every caller was a test; the day the caller
  shipped, the defect became live. **A function that no production code calls has an attack surface nobody has
  measured** — and "no caller" reads as safety when it is really just "not yet reachable".
- **The fix**: the id is partitioned with the repository's own `isSinglePathSegment` **at the boundary where the id
  becomes a path**, not at the boundary where it becomes an id. The rest are refused rather than judged, and the
  command reports `rejectedSliceCount` with a reason. A regression test plants a file outside the session directory
  and asserts it is not credited.
- **The shape worth keeping**: the fix is at the *use* boundary, not the *input* boundary. Filtering at the input
  would have been one place to forget; filtering where the value becomes a path is where the risk actually is, and
  it covers every future caller.

### 23.6 The lint ratchet counts WARNINGS as findings, so one complexity warning blocked a whole release push

- **Where**: `.husky/gate/ratchet.mjs` → `.husky/gate/findings-table.mjs` (`judgeLintRow`), against the per-file
  baseline in `.peaks/lint/gate-baseline.json`.
- **MEASURED 2026-10-28**: the §22.4 slice added a seam to `allPrerequisitePaths` and pushed its **cyclomatic
  complexity from 10 to 11**. eslint reports that as a **warning** (`complexity`, max 10). The baseline row for
  `src/services/artifacts/prerequisite-path-census.ts` says `eslint: 0`, and the ratchet compares **counts**, not
  severities — so the file went `0 → 1` and the push was blocked with
  `prerequisite-path-census.ts went from 0 to 1 lint finding(s) (+1). The table names 0 for this file, and a row may
  only shrink.` The fix was to extract a helper and bring complexity back to 10.
- **Why it is worth naming**: the natural reading of "lint finding" is "error", and a **warning** that blocks a
  release is surprising enough to be worth stating. It is also **correct** under a ratchet: the table's unit is the
  file, and a file that gains a warning gained something. But the message says "finding(s)" without saying that a
  warning counts — so a reader who hits it has to rediscover the rule.
- **What it needs**: nothing to fix in the gate — the behaviour is the design. But the **message** could name the
  severity it counted, so the reader knows whether to look for an error or a warning. This is a wording item, not a
  correctness one.

### 23.7 A new file needs a baseline row, and the baseline refuses to be regenerated while one is unformatted

- **Where**: `.husky/gate/repo.mjs` (the findings-table leg) and `.husky/peaks-gate-baseline.mjs`.
- **MEASURED 2026-10-28**: the findings-table leg reads `git ls-files`, so a **new** file is invisible to it — and
  to the generator, which walks the same index. The refusal names the fix: *stage it first, then regenerate:
  `git add <file> && node .husky/peaks-gate-baseline.mjs`*. Regenerating is not free, though: the generator
  **refuses to write** if any ceiling would move UP, and it reported
  `prettierUnformatted: 0 → 1` because one of the new files was not prettier-clean. The refusal was correct —
  the new file had to be formatted first.
- **Why it is worth naming**: the sequence is **stage → format → regenerate → commit**, and each step's failure
  message points at the next one. Following them out of order produces a refusal whose subject (a ceiling that
  moved up) is not the thing that actually needs fixing (a file that is not formatted). The generator's message
  says *which* ceiling rose; it does not say *which file* caused it.
- **What it needs**: nothing to fix — the refusals are correct and each one names its remedy. But the
  generator's refusal could name the **file** that carried the new finding, so the reader does not have to
  re-derive the population to find it. This is a message item, like §23.6.

### 23.8 A formatter rewrite silently removed a `&& false` guard — the "dead" branch was carrying a rule

- **Where**: `src/cli/commands/observability-commands-session-row.ts`, `summarizeCompliance`.
- **What happened 2026-10-28**: the file was not prettier-clean, and the whole-repo ratchet measures
  `prettierUnformatted` at a ceiling of **0** — so the file blocked the baseline from being regenerated. Running
  `prettier --write` on it produced a **double-quoted** string containing an apostrophe
  (`the peaks-rd spec's required steps`), and prettier's preferred quoting **removed the escape**, which in turn
  changed the line's content. The RD slice had deliberately written `if (readings.length === 0 && false)` — a
  branch the linter would otherwise flag as unreachable — to keep a **comment** attached to the case it documents:
  *"The two reasons are different facts, and the recorded one wins when both hold: a session whose slices were all
  REJECTED did record slices, so saying 'no slice was recorded' would deny the event stream's own content."*
  The rewrite collapsed the condition to `if (readings.length === 0)` and **changed the behaviour**: the
  `rejectedNote ??` fallback was no longer reachable, so a session whose slices were all rejected would report
  "no slice was recorded" — denying the event stream's own content, which is the exact thing the comment says
  must not happen.
- **Why it is here**: **the formatter is not a no-op on code that carries meaning in a comment or a
  deliberately-dead condition.** A formatter's job is layout; this rewrite changed a **branch condition** because
  the line it was on also contained a string literal. Nobody asked for a semantic change and nobody reviewed one —
  the diff looked like quoting.
- **The fix**: the RD slice restored the condition to `if (readings.length === 0)` **with the `rejectedNote ??`
  reason restored**, and re-verified it two ways — the file's own tests (3/3) and **two independent mutations**
  that each turned the suite RED. A format fix that changes behaviour is caught by the mutation arm, not by the
  formatter's own diff.
- **What it needs**: nothing further in the gate — the QA mutation arm caught it, which is the arm that exists to
  catch it. But the lesson is general and worth stating: **when a format fix touches a line that also carries a
  condition, read the diff as a semantic change** until the mutation arm says otherwise.

### 23.9 A test that asserts the OUTPUT VALUES cannot tell "read from the defining module" from "hold a copy"

- **Where**: `tests/unit/services/artifacts/prerequisite-path-census-judged-tiers.test.ts` (the §22.4 slice's test),
  against `src/services/artifacts/prerequisite-path-census.ts`.
- **MEASURED 2026-10-28** (found by QA's mutation arm, confirmed by the orchestrator): the census was changed to
  take its four security tiers from an **inline copy** of the list instead of importing `securityArtifactTiers`
  from its defining module. The suite **passed (2/2)**. A mutation that had to redden it did not.
- **Why it matters**: the slice's whole thesis was *"a tier under a NEW directory would be picked up"*. The seam
  test proves the **seam** works; it does not pin that the **default argument is the defining module's function**.
  So the drift the slice exists to prevent — the census holding a copy that goes stale when the defining module
  gains a tier — would keep every test **green**, because the test asserted the four tier paths as string
  literals rather than asserting where they came from.
- **The general shape, which is the point of recording it**: **a test that asserts a value pins the value, not
  its provenance.** When the requirement is *"read it from there"*, the test must be able to fail when the value
  is correct but the source is wrong. Asserting the live value from the defining module does not help either
  (a copy of today's values matches today's values). What works is making the **source observable to the
  test** — mock the defining module with a DIFFERENT list and assert the default path follows it. Under a copy,
  that assertion is red; under the import, it is green.
- **What it needs**: one test that mocks `securityArtifactTiers` with a different tier list and asserts the
  census's **default** output follows the mock. That single test closes the hole the seam test left open.

### 23.10 The same rid mismatch that fooled the claim-table gate also made the compliance rate count SPELLINGS

- **Where**: `src/cli/commands/observability-commands-session-row.ts` (`partitionSliceRids`, `judgeSessionSlices`) —
  the new reader for §22.1 — against `src/services/artifacts/rd-transition-gates.ts:190` (§23.1). **One root cause,
  two surfaces.**
- **MEASURED 2026-10-28** (found by QA running the new command against a real session, confirmed by the
  orchestrator): the session's event stream carries **8 distinct `sliceRid` strings for 4 logical slices** —
  each slice appears under both its numbered form (`002-2026-10-28-22-3-…`) and its un-numbered form
  (`2026-10-28-22-3-…`). The reader keyed its sets on the **raw** string, so every slice was judged **twice**
  and the reported `complianceRate` was the mean over **8 readings** for **4 slices**. The denominator was the
  count of rid SPELLINGS, not the count of slices.
- **The two spellings also score differently**, which is what makes the number wrong rather than merely
  mislabelled: the artifact resolver matches the numbered form but not the un-numbered one for the same file on
  disk (`rd/requests/002-<rid>.md` exists; `rd/requests/<rid>.md` does not). Measured:
  `002-…` → 3 of 6 required steps found, rate **0.5**; `2026-10-28-…` → 1 of 6, rate **0.1667**. One slice was
  counted once at 0.5 and once at 0.1667, and the two disagreed.
- **Why it is the same defect as §23.1**: the two spellings come from two different producers — the request
  writer stamps `NNN-` on the artifact **filename**, while the transition CLI is given the **un-numbered** rid —
  and `requestIdFromFileName` is the repository's own rule for turning one into the other. The claim-table gate
  missed the mismatch and fell back to the whole working tree; this reader missed it and counted one slice
  twice. **The same identifier disagreement produced an accusation in one place and a wrong number in another.**
- **What it needs**: both surfaces key on the **logical** slice id, normalised with the repository's own
  `requestIdFromFileName` / `NUMBERED_PREFIX_RE`. One rule, two callers — and the rule already existed, which
  is the part worth remembering: **the normalisation was available and neither surface used it.**

### 23.11 Three surfaces resolve the same rid in three different directions — and two of them need OPPOSITE spellings

- **Where**: `peaks request show` / `peaks request transition` (artifact resolution, `request-artifact-service.ts`),
  `peaks workflow verify-pipeline` (evidence resolution, `pipeline-verify-service.ts` +
  `src/services/artifacts/prerequisite-path-resolver.ts`), and the RD transition gate's claim-table lookup
  (`src/services/artifacts/rd-transition-gates.ts:190`, §23.1).
- **MEASURED 2026-10-28** (orchestrator, on this session's own four rids):

| surface | `001-2026-10-28-22-1-compliance-reader` (numbered) | `2026-10-28-22-1-compliance-reader` (un-numbered) |
|---|---|---|
| `peaks request show --role rd` | **found** (state `qa-handoff`) | **found** (state `qa-handoff`) |
| `peaks workflow verify-pipeline --rid` | **complete: true** | **complete: false** — "RD evidence missing: PRD handoff capsule … `prd/handoff-2026-10-28-22-1-compliance-reader.md`" |
| RD transition's claim-table lookup | **misses** (falls back to the whole working tree) | **hits** |

- **Why it matters**: the same session needs **both** spellings, in the same workflow, for the same rid — the
  transition gate wants the **un-numbered** one, and the pipeline verifier wants the **numbered** one. A reader
  who picks one spelling gets a false accusation from one surface and a false "missing evidence" from the
  other. Both refusals are loud, which is the only reason this was findable at all.
- **The working spellings, measured** (so the next person is not guessing) — and they are **not one rule**:

  | surface | numbered rid | un-numbered rid |
  |---|---|---|
  | `peaks request show <rid> --role …` | works | works |
  | `peaks request transition <rid> --role rd --state qa-handoff` — **prereq check** | **works** (prereqOk=true, missing=0) | **FAILS** (prereqOk=false, missing=5 for 004, missing=3 for 003) |
  | `peaks request transition …` — **claim-table lookup** | **MISSES** (falls back to the whole working tree) | **hits** |
  | `peaks workflow verify-pipeline --rid <rid>` | **complete: true** | **complete: false** — evidence "missing" |

  Measured from this session's own event stream (`.peaks/_runtime/2026-10-28-session-2ffed0/metrics/slices.jsonl`),
  the same `rd → qa-handoff` transition recorded **both** outcomes:
  `2026-10-28-22-4-census-judged-tiers` → `prereqOk: false, missingCount: 5`, and
  `004-2026-10-28-22-4-census-judged-tiers` → `prereqOk: true, missingCount: 0`.
- **THE TWO REQUIREMENTS COLLIDE INSIDE ONE COMMAND.** `peaks request transition <rid> --role rd --state
  qa-handoff` runs BOTH the prereq check (which needs the **numbered** rid, because the evidence files are named
  `rd/code-review-004-<rid>.md`) AND the claim-table lookup (which needs the **un-numbered** rid, because
  `requestIdFromFileName` strips the prefix when it keys the table). **Neither spelling satisfies both.**
- **Why only SOME slices notice**: the type rule — the one the claim table feeds — is a **no-op** for
  feature / bugfix / refactor, so a claim-table miss is harmless there, and those types are exactly the ones whose
  table has evidence rows, so the **numbered** rid works for them end to end. The collision only bites
  **chore / docs / config** — the tooling-only types, whose table has no `rd:qa-handoff` row (so the un-numbered
  rid's evidence miss does not matter) but whose type rule IS judged (so the claim-table hit matters). **The
  slices most likely to be affected are the ones the strictest rule is written for.**
- **What it needs**: one normalisation, applied by all three surfaces. The rule already exists —
  `requestIdFromFileName` / `NUMBERED_PREFIX_RE` — and the pipeline verifier's resolver already has a
  numbered-prefix tolerance for the **request** artifact (that is why the un-numbered rid finds
  `rd/requests/002-….md`). The evidence paths and the claim table simply do not get the same tolerance. This
  is the same reconciliation §23.10 needs, on the third surface.

### 23.12 The BDD triple must be CONSECUTIVE at the top of the body — code between the comments makes the file silently non-compliant

- **Where**: `src/services/qa/bdd-test-style-contract.ts` (`leadingBddComments`) and the rule it enforces
  (`contracts/test-style-contract.md` §1.2: *"The first three statements of the callback (after the opening brace,
  **before any executable code**) MUST be exactly three leading comments"*).
- **MEASURED 2026-10-28**: the §22.10 slice's test file wrote each case as
  ```
  () => {
    // given: v1.0.0 at the artifact commit, then one docs-only commit tagged v1.1.0
    const f = newRepo();                    <-- executable: the scan stops HERE
    git(f.root, ['tag', 'v1.0.0']);
    ...
    // when:  the push gate is handed the tag-only push of v1.1.0
    // then:  the base is v1.0.0, …
  ```
  `leadingBddComments` walks the body's leading comments and **stops at the first executable line**, so only the
  `// given:` line was collected; the `// when:` and `// then:` sat below executable code and never entered the
  triple. The ratchet then reported **6 violating test calls** in that file and the totals assertion failed with
  `expected 599 to be 600` (the baseline records 599 violating files; the measurement said 600 — the extra one was
  the new file).
- **Why it is worth naming**: **the tests still PASSED.** Six cases ran green, the file looked like BDD form at a
  glance (it had `// given:` / `// when:` / `// then:` in it, in that order, in the right words), and nothing was
  wrong with the behaviour. Only the dedicated ratchet — which measures the *leading comment region* rather than
  the presence of the words — caught it. **A convention enforced by a scanner that stops at the first executable
  line cannot be satisfied by a file that merely CONTAINS the three comments; they have to be the first thing in
  the body, side by side.**
- **What it needs**: the three comments moved up so they sit together directly under the callback's opening line,
  with the setup and the assertions below them. The `given:` comment then describes the setup that follows it —
  so the comment may need rewording, since the setup now sits under all three. The executable order does not change.

### 23.13 The project's own near-miss rate was inflated by one — the metric accused a slice that had done everything right

- **Where**: `src/services/observability/near-miss-attempts.ts` (the bucketing) and the event stream at
  `.peaks/_runtime/<sid>/metrics/slices.jsonl`.
- **MEASURED 2026-10-28**: the near-miss rate over ALL sessions reads **13 / 95 = 13.7%** (the §22 session
  measured **12 / 94 = 12.8%** on the corrected rule). This session added exactly one passed slice and one
  near-miss — and that near-miss is a **false accusation**.
- **The mechanism**, traced event by event for slice `004-2026-10-28-22-4-census-judged-tiers`: its
  `rd -> qa-handoff` transition was recorded **18 times**, **17** under the numbered spelling and **1** under the
  un-numbered one — and that single event was a **refusal with no matching success in its bucket**. The
  near-miss rule buckets attempts by the raw rid string, so the refusal landed alone in a bucket that had no
  passing attempt, and the rule reported the slice as `unattempted` — *"the owning role had not yet attempted its
  transition"*. That slice had attempted the transition **five** times and succeeded every time.
- **So the honest number is 12 / 95 = 12.6%**, and the extra 0.9 points came from the spelling split — the same
  §23.11 defect, now measured by the layer that exists to measure everything else.
- **Why it is worth recording separately from §23.11**: the other three surfaces of that defect produced **loud**
  refusals, which is why they were found. This one produced a **number that looked like a number**. A measurement
  layer inherits every defect it measures — it reads the gates' own identifier the same way the gates do — so
  **the instrument is not automatically outside the class of defect it watches.**
- **What it needs**: the same single normalisation the other three surfaces need, plus a re-measure. And a
  general rule for the project: **a metric that groups by a raw identifier must be able to say which identifier
  convention it assumed.**

### 23.14 The published tarball already ships a module that throws on import

- **Where**: `src/skills/peaks-maker/index.ts` → `dist/skills/peaks-maker/index.js`, which IS in the npm tarball
  (measured: `npm pack --dry-run` lists `dist/skills/peaks-maker/index.js` and `.d.ts`).
- **MEASURED 2026-10-28** (by the PRD agent for the §22.2 decision, read-only): the module reads its sibling
  `SKILL.md` with `dirname(fileURLToPath(import.meta.url))` — and **the SKILL.md is never copied into `dist/`**. So
  `import '.../dist/skills/peaks-maker/index.js'` throws **ENOENT at import time**, in the published package.
- **Why it was never noticed**: `peaksMakerManifest` has **zero importers** in `src/` (measured), so nothing in the
  repository ever imports the module — and the two tarball files are the only copies of it that exist.
- **Why it matters beyond its own size**: it is a **module in the published package that cannot be loaded**. A
  consumer who finds it and imports it gets an exception, not a manifest. And it is the same root cause as §22.2:
  a document and the code that reads it live in two places, and only the document was ever meant to ship.
- **What it needs**: the §22.2 slice (`2026-10-28-skills-distributed-peaks-mut-maker`) owns the decision — keep the
  manifest and make it resolve the moved SKILL.md, or drop it and assert that it leaves zero importers — and either
  way **stop shipping a module that throws on import**. A package that ships an unloadable module is a claim about
  itself that is false, which is the shape this document exists to catch.

### 23.15 Every Bash call reports a hook error — TWO of the three installed Bash hooks write a top-level `decision` the host rejects

> **CORRECTED 2026-10-28.** The first version of this entry blamed `peaks gate enforce` and called the three
> ALLOW paths "the defect". **That was wrong**, and the correction is the interesting part: the error message names
> a **TOP-LEVEL** `decision`, and gate enforce's `decision` is **nested under `data`** — a key the host's validator
> IGNORES. So the hook that was actually failing was not the one the symptom pointed at. **The symptom named the
> field; it did not name the hook.**

- **SYMPTOM (the user sees it on EVERY Bash call)**:
  `PreToolUse:Bash hook error` / `Hook JSON output validation failed — decision: Invalid option:
  expected one of "approve"|"block"`.
- **MEASURED 2026-10-28** by running each installed hook exactly as the host runs it (a tool payload on stdin):

  | hook | stdout | verdict |
  |---|---|---|
  | `peaks code auto-compact --project .` | one JSON document with a **top-level** `"decision": "below-threshold"`, **plus a trailing prose line** (`next: Context at 68.1%; …`) | **FAILS twice over**: the value is outside {approve, block}, and stdout is not ONE JSON document |
  | `peaks code gate-step-08 --project .` | one JSON document whose top-level `"decision"` is an **OBJECT** (`{isJob, rationale, suggestedJobId, …}`) | **FAILS**: an object is not `approve`/`block` |
  | `peaks gate enforce --project . --json` | the CLI envelope, `decision` **nested** under `data` | likely PASSES — the validator ignores it (verify, do not assume) |

- **THE HOST'S VOCABULARY IS `approve`/`block`, AND A HOOK MAY NOT USE `decision` FOR ITS OWN MEANING.** The two
  failing hooks both wanted to convey something of their own (`below-threshold`; a job-shape object) and both put
  it in the one key the host reserves for its own vocabulary. **A hook that needs to report a decision of its own
  has to use a different key** — the host's shape is
  `hookSpecificOutput {hookEventName, permissionDecision, permissionDecisionReason}`, and `permissionDecision`
  takes `allow`/`deny`/`ask`.
- **THE EARLIER FIX DID NOT FIX IT — and the memory says so.** `.peaks/memory/bash-pretooluse-hook-json-error-fix.md`
  (2026-07-27) records the ORIGINAL symptom as *"Hook JSON output validation failed — (root): Invalid input"*,
  caused by a hook printing **empty stdout**. The fix was to **add `--json`**, which changed the error message and
  left the defect in place: `--json` makes a hook print its **CLI envelope**, which is not a hook decision either.
  The memory's own diagnosis table calls the sibling hook's `{"allow": true, …}` "valid" — it is valid only
  because the validator **ignores unknown keys**, while a `decision` key it recognises with the wrong value is
  exactly what fails.
- **THE DENY PATH IS CORRECT and must not change**: `emitBlock` (`src/services/hooks/output.ts`) writes the
  canonical `hookSpecificOutput.permissionDecision: "deny"` shape and sets exit 2, with the envelope on stderr
  via `emitHint`.
- **WHY IT SURVIVED A FIX**: the check that would have caught it is the one the user's error message names —
  **the host's own validator, applied to the real stdout**. A unit test on the emit helpers cannot see a host-side
  parse failure, and "the hook runs and the command proceeds" cannot either: the work PROCEEDS, with a red error
  beside it. That is why it can go unnoticed for a long time — **a malformed report on every call, while
  everything still works.**
- **AND THE FIX DOES NOT REACH THE USER WITHOUT A REFRESH**: the hook calls the **GLOBAL** `peaks` binary
  (`…/nvm/.nodejs/peaks`, version **4.1.23 — the SAME version string as this repo**, which is exactly why a
  version check hides the difference). The global binary reproduces the defect byte-for-byte. So a source fix
  clears the symptom only after: the dist is rebuilt, the global install is refreshed, and
  `peaks workspace init` re-materialises `.claude/settings.local.json` if the hook ENTRY changes.
- **What it needs**: all three installed `PreToolUse:Bash` hooks emit a stdout the host accepts — one JSON
  document, `decision` either absent or a member of {approve, block}, and any hook-specific notion of a decision
  carried under a DIFFERENT key — plus a test that asserts the SHAPE of each hook's stdout. Being worked as rid
  `2026-10-28-fix-bash-hook-json-validation`.

### 23.16 A test's INDEPENDENT reading of a rule is decoration when it only covers the paths where both readings agree

- **Where**: `tests/unit/services/observability/retro-attribution.test.ts` — `EXPECTED_OWNER_BY_PREFIX` (line ~110),
  read by `expectedOwner`; against the map it checks, `src/services/observability/owner-skill-map.ts`.
- **THE DESIGN IS RIGHT, and that is what makes the defect interesting.** The table's own comment says it is
  *"stated here independently of the owner map so the attribution is checked against a second reading rather
  than against itself"*. An independent oracle is exactly the right way to test a rule — it is the difference
  between a test that pins a rule and a test that re-implements it.
- **MEASURED 2026-10-28**: after the §22.6 slice moved `rd/security-review-<rid>.md` to `peaks-security-audit`
  (two rows in the map), the oracle still says `rd/` → `peaks-rd` and has no row for either `rd/`-scoped
  artifact. The test suite is **green (12 passed)** — because **it never reaches an `rd/` path**: the only
  occurrences of `rd/` in the file are the two lines of the oracle table itself. The oracle's `rd/` row is
  never consulted.
- **Why the divergence was invisible**: an independent oracle only does its job on the paths the test
  exercises. Where both readings agree, the second reading adds nothing; where they disagree, the second
  reading is **not consulted at all**, so the disagreement cannot show up. The oracle is decoration exactly
  where it would have been most valuable.
- **The same divergence already existed** for `rd/third-party-review-<rid>.md` (the `peaks-reviewer` row)
  **before this session's slice** — so this is a pre-existing gap the §22.6 work merely exposed.
- **Why the fix is NOT "sync the two tables"**: copying the map's rows into the oracle would make the oracle a
  second copy, which is the thing the design exists to avoid. The fix is that the oracle must (a) cover the
  paths whose ownership the map now decides — including the two `rd/`-scoped artifacts — and (b) be exercised
  on them, so a future divergence is caught by the reading rather than by a reader noticing.
- **What it needs**: one small slice that adds the `rd/`-scoped rows to the oracle AND adds an assertion that
  actually reaches an `rd/` candidate path, so the oracle stops being decoration. A test whose stated purpose is
  "check against a second reading" must **reach a path where the second reading could disagree** — otherwise
  it states a purpose it does not perform.

### 23.12 The commit gate cannot resolve a kind-first numbered artifact, so the workaround was to duplicate it

- **Where**: `src/services/artifacts/prerequisite-path-resolver.ts` (`resolvePrerequisiteAbsolutePath`) against the
  artifact names the request writer produces: `rd/code-review-002-<rid>.md`, `audit/security-002-<rid>.md`.
- **MEASURED 2026-10-28** (orchestrator, while committing the §22 slices): the commit gate derives each rid with
  `requestIdFromFileName`, which **strips** the numeric prefix — so it asks for `audit/security-<rid>.md`. The
  resolver's fallback scans the directory for a name that **starts** with three digits
  (`NUMBERED_PREFIX_RE = /^(\d{3})-/`), and the real artifact is `<kind>-NNN-<rid>.md` — the number sits AFTER the
  kind, not before it. So the fallback does not match, and the gate reports the evidence as missing.
- **The workaround used, and why it is not acceptable**: six artifact copies were written under the **bare** names
  (`audit/security-<rid>.md`, `rd/code-review-<rid>.md`, `audit/perf-<rid>.md`, `prd/handoff-<rid>.md`,
  `qa/test-cases/<rid>.md`, `qa/test-reports/<rid>.md`) inside the session directory, each a byte-for-byte copy of
  the numbered original. That satisfies the gate — and it is **the same smell §23.16 is about**: one artifact under two
  names, so two surfaces can disagree about which one is canonical. It also doubles what a reader has to keep in sync.
- **What it needs**: the resolver's numbered-prefix tolerance must cover **both** naming families — the
  number-first form (`002-<rid>.md`, which the fallback already handles) **and** the kind-first form
  (`<kind>-002-<rid>.md`, which the request writer actually produces). Then the bare name resolves to the numbered
  artifact, the copies are unnecessary, and the two spellings stop being two files. The rule that decides it is the
  same `requestIdFromFileName` the writer and the claim table already use — one more reader to bring in line.

### 23.17 The readiness gate was asserted on ONE skill, so 24 others failed it unseen — and the block everyone shares is what trips it

- **Where**: `src/services/standards/loop-engineering-readiness-lint.ts` (`checkCliVerbBypass`, `checkGuidelineReference`) against the 25 shipped `skills/**/SKILL.md`; asserted by exactly one test, `tests/integration/skill-loop-engineering-readiness-cli.test.ts`, whose "passes" case names **one** file.
- **MEASURED 2026-10-29** (orchestrator, after a sibling slice gave `skills/peaks-maker/SKILL.md` the loop-hygiene block and the assertion went red):

  | finding | how many of the 25 shipped SKILL.md |
  |---|---|
  | `cli-verb-bypass` | **25 of 25** |
  | `missing-guideline-reference` | **20 of 25** |
  | pass the readiness lint | **0 of 25** |

- **THE ONE THAT LOOKS LIKE A REGRESSION IS A TRUE POSITIVE ON A FALSE PREMISE.** The `cli-verb-bypass` hit is the same sentence in every file:
  `run \`peaks code auto-compact --project .\` **yourself**, then continue. Tell the user the ratio …`. That sentence does the RIGHT thing — it addresses the assistant and then forbids handing the step to the user, which is the zero-pause contract. The rule reads `^\s*[-*]?\s*(?:Run|Use|Type|Execute)\s+\`peaks <verb>\`` **case-insensitively on every line**, and the hygiene block is a hard-wrapped paragraph, so a continuation line begins with lowercase `run`. **A rule that cannot read addressee from prose will fire on the one line that is obeying it.**
- **WHY IT WAS INVISIBLE, AND THIS IS THE GENERAL LESSON.** The integration test's passing case names `skills/peaks-maker/SKILL.md` — which was, until this batch, **the only shipped skill that did not carry the hygiene block**. So the assertion passed for years while the other 24 files failed. **A gate asserted on one sample measures the sample, not the tree** — and the sample was accidentally the one uncontaminated file. The 20 missing references had never been linted by anything at all.
- **IT BLOCKS THE PUSH, which is how it was found.** CI runs the whole integration suite (`integration-suite`, ubuntu-only), so the moment peaks-maker gained the block, a green job turned red.
- **THE FIX, TWO PARTS — the first is in flight, the second is this entry's ask.**
  1. *(being worked as rid `2026-10-28-readiness-lint-hygiene-exempt`)* The hygiene block is not skill-authoring content: it is a shared insert, delimited by its own `<!-- peaks:loop-hygiene … -->` / `<!-- /peaks:loop-hygiene -->` markers, byte-identical in all 25 files and separately guarded by `tests/unit/skills/loop-hygiene-block.test.ts`. The readiness checks should run on the skill's own text with that one delimited region removed — bounded by the markers, **failing closed when a marker is unterminated**, and changing nothing for a document with no markers.
  2. *(this entry)* **Add the `.peaks/standards/loop-engineering-guidelines.md` reference to the 20 skills that lack it.** One line each; mechanical; it is what makes the readiness gate mean something for the shipped tree instead of for one file.
- **THE WRONG TURN TO REFUSE**: adding `code` to `ALLOWED_CLI_VERBS` would silence the finding and let a skill tell the user to type `peaks code …` — precisely what RL-1 exists to forbid. **The false positive and the true positive are one token apart; fix the addressee blindness, not the verb list.**
- **AND THE TEST THAT SHOULD EXIST**: the "passes" case should walk **every** shipped `skills/**/SKILL.md`, not one named file. Until it does, this class of defect is one file rename away from being invisible again.
- **THE FULL BEFORE/AFTER, measured 2026-10-29 over all 25 shipped skills** (one script, before and after the strip fix):

  | finding | before | after |
  |---|---|---|
  | `cli-verb-bypass` | 29 findings, 25 of them the hygiene block's single line | 4 — **genuine, and NOT the block** |
  | `missing-guideline-reference` | 20 | 20 (untouched — part 2 above) |
  | `json-hand-authoring` | 1 (`peaks-sop:193`) | 1 (untouched) |
  | skills that PASS | **0 of 25** | **1 of 25** (`peaks-maker`) |

  So the strip fix removed exactly the false positives and **moved nothing else** — which is the property that makes it a fix rather than a blanket exemption. The 4 survivors are `peaks capabilities` in `skills/bee/{peaks-prd,peaks-qa,peaks-txt,peaks-ui}/SKILL.md`; they need the same addressee question answered individually (is the line telling the LLM or the user?), so they belong with part 2, not with the mechanical strip.
- **A `pnpm build` IS A PRECONDITION OF ANY OF THIS**: `packages/*/dist` is untracked, so `tests/integration/skill-loop-engineering-readiness-cli.test.ts` refuses to start against a stale `dist/`, and `tests/unit/standards/doc-command-claims.test.ts` fails to LOAD with "Failed to resolve entry for package 'peaks-loop-mut'". Both are environmental, and both read as slice defects if the reader does not know it.

### 23.18 A scoped test run cannot clear a whole-tree invariant — and the slice that shipped the violation had a green scoped run

- **Where**: `tests/unit/runtime/no-runtime-input-guard.test.ts` (the rule, slice 2026-09-13) against `tests/unit/standards/runtime-root-scratch-guard.test.ts` (the violator, slice 2026-10-28 §22.3, commit `a00c2f95`).
- **MEASURED 2026-10-29**, first full-tree `npx vitest run` of the session: `1 failed | 7238 passed | 4 skipped`. The one failure:
  `expected [ 'tests/unit/standards/runtime-root-scratch-guard.test.ts:64 join(REPO_ROOT,'.peaks','_runtime')' ] to deeply equal []`.
- **THE SLICE'S OWN VERIFICATION COULD NOT HAVE CAUGHT IT, BY CONSTRUCTION.** §22.3 was verified with `npx vitest run tests/unit/standards tests/unit/lint tests/unit/*.test.ts` — 77 files, 789 tests, all green. The rule that forbids module-location resolution of `.peaks/_runtime` lives in `tests/unit/runtime/`, which that command **does not select**. So the guard was written, verified, QA'd and committed while violating a rule in a directory the verification never opened.
- **WHY THIS IS THE EXPENSIVE KIND.** Every other defect this session was "a check that could not fail". This one is **"a check that was never run against its own subject"** — the verification was honest, scoped, and green, and it proved nothing about the property that was broken. A scoped run is a statement about the files you selected; **a whole-tree invariant is only cleared by a whole-tree run.** When a slice introduces a file whose PURPOSE is to assert an invariant, the invariant's own suite is part of that slice's verification surface, not a neighbour's.
- **THE FIX** (rid `2026-10-28-runtime-guard-cwd-resolution`): resolve the runtime root from `process.cwd()` instead of the module location; the live assertion at line 193 keeps its meaning, and the now-unused `dirname`/`resolve`/`fileURLToPath` imports were deleted. **The assertion was NOT deleted** — deleting it would have made the failure disappear and removed the guard's purpose at the same time.
- **THE ANTI-SILENCE PROOF, because "the rule still works" is a claim that needs a red**: planting `join(import.meta.url, '.peaks', '_runtime')` in the file makes `no-runtime-input-guard` RED (`1 failed / 19 passed`, offender named); removing the plant makes it green again. The rule file itself was never edited.
- **PRACTICAL RULE FOR THIS REPO**: before committing a slice that adds or edits a test asserting a cross-cutting invariant, run the suite the INVARIANT lives in, not only the suite the FILE lives in. `tests/unit/runtime/`, `tests/unit/standards/` and `tests/unit/lint/` are the three that guard "how tests may be written" — a slice that writes a test should run all three.

### 23.19 A tarball's file count is not a constant — three different readings of one release, and the published one disagrees with the local one

- **Where**: `.peaks/docs/backlog.md` (this entry) and the 4.1.24 changelog table, against `npm pack --dry-run` and `scripts/release-pack.mjs`.
- **MEASURED 2026-10-29**, three readings of the SAME release:
  | reading | files |
  |---|---|
  | `npm pack --dry-run --ignore-scripts --json` at the commit that made the packaging fix | 2957 |
  | the same command on the local release tree (Windows) | 2959 |
  | the CI publish log, and `tar -tzf` over the **tarball downloaded from the registry** | **2966** |
- **THE PATTERN THAT MADE THIS EXPENSIVE**: each reading was CORRECT AT THE MOMENT IT WAS TAKEN, and each was written into a permanent document as if it were a property of the package. The changelog therefore carried `2955 → 2957`, then `2959`, and the published artifact ships the wrong one — **inside itself**. A number measured on a working tree is not a statement about a tarball.
- **WHY THE THREE DIFFER** is not established. Candidates, none verified: the CI build is Linux while the local one is Windows; `release-pack.mjs` packs through `pnpm pack` (which rewrites `workspace:*`) rather than `npm pack`; `dist/` is regenerated per build and `copy-templates` output can differ. **A 7-file gap between two builds of one commit deserves its own look** — it is either packaging nondeterminism (bad: the same commit should ship the same bytes) or a local build that was incomplete (bad in a different way: what else did it miss?).
- **WHAT THE CHANGELOG NOW SAYS**: the published figure (2966), measured on the downloaded tarball, with the discrepancy stated rather than smoothed. The claims the paragraph turns on were re-verified on that same tarball: both `skills/peaks-mut/SKILL.md` and `skills/peaks-maker/SKILL.md` present, **zero** files under `src/skills/`, 25 `SKILL.md`.
- **THE RULE**: a released artifact's numbers come from the released artifact. `npm pack --dry-run` measures a tree; `npm pack <pkg>@<version>` + `tar -tzf` measures the package. Only the second one may be quoted in a changelog.

### 23.20 The shipped tarball carried eight development fixtures — and the two packers disagreed about what ships

- **Where**: `package.json#files` (the `skills/**` rule), `scripts/release-pack.mjs` (`pnpm pack --pack-destination`), and the two packers' views of the same tree.
- **MEASURED 2026-10-29** on the 4.1.24 tree, by packing for real and reading each tarball's entries:

  | packer | files | test-prompt fixtures | `SKILL.md` |
  |---|---|---|---|
  | `npm pack --ignore-scripts` | 2959 | **1** (`test_prompts.json`, underscore) | 25 |
  | `pnpm pack` — **the one that ships** | 2966 | **8** (both spellings) | 25 |
  | published 4.1.24 (downloaded from the registry) | 2966 | **8** | 25 |

  One of them embeds a developer's local path (`/Users/yuanyuan/Desktop/work/platform-rag-web`) and internal workflow detail. **QA grepped it out of the registry tarball itself**, so this is measured exposure, not a prediction.
- **THE MECHANISM IS A PACKLIST VERSION DIFFERENCE.** `package.json#files` said `"skills/**"` and subtracted with `!skills/**/test-prompts.json`. npm 11's own packlist honours that negation; **pnpm 10.11.0 ships npm-packlist 5.1.3, where an include beats a negation**. `scripts/release-pack.mjs` packs with pnpm, so the negation was inert in the only place it mattered.
- **AND THE NEGATION NEVER COULD HAVE COVERED THE EIGHTH.** `skills/peaks-doctor/test_prompts.json` uses an UNDERSCORE; `!skills/**/test-prompts.json` cannot match it, so it shipped in EVERY manifest, npm's included.
- **THE COUNT THAT HID IT: "7".** A diff of the two manifests showed 7 — but the eighth is in BOTH, so **a diff cannot see a file that is on both sides**. That is the same blind spot as a gate asserted on one sample, and it is why "7" was believed for a while.
- **THE FIX (rid `2026-10-29-exclude-test-prompts-from-tarball`)**: `"skills/**/!(*test[-_]prompts*).*"` — an INCLUDE rule naming what must ship, so no packer has to agree about negations — plus `"!skills/**/test_prompts.json"`. The existing negations were KEPT: QA measured `!skills/**/.DS_Store` as load-bearing **under pnpm** (npm drops it via `.npmignore`/`.gitignore` anyway). `.npmignore` carries the same two exclusions as a labelled belt, with a comment saying it is a belt and not the mechanism — **npm-packlist nulls `.npmignore` when `files` is present**, so it is inert today (measured inert: in the RED run the fixture still shipped).
- **AFTER: both packers produce 2958 files, 0 fixtures, 25 SKILL.md, and byte-identical lists.** Against the published 4.1.24 the diff is exactly eight deletions and zero additions; `git ls-files skills/` minus the eight fixtures equals the tarball's `skills/` exactly — **nothing else was eaten.**
- **THE GUARD ASSERTS ON THE ARTIFACT**: it packs for real with both packers and reads the tarballs, and it asserts three things — no fixture in either; every tracked non-fixture `skills/` file still present; the two packers agree. Asserting a string in `package.json` is the shape that let this through: the manifest could carry the right words and the tarball could still carry the files. **A missing packer is a FAILURE, not a skip** (measured: `tar` off `PATH` → `spawnSync tar ENOENT`, exit 1).
- **THREE RESIDUAL RISKS the fix does not close (QA's, recorded not dismissed):**
  1. **The include rule needs a dot in the basename.** A future EXTENSIONLESS file under `skills/` would be silently dropped, and **no test would go red** — the guard asserts the tracked files are present, and a file that is not tracked is not in its set. The right follow-up is an assertion over `git ls-files skills/` that every tracked path, extension or not, is in the tarball.
  2. `*test[-_]prompts*` excludes any basename CONTAINING the token — a future `test-prompts-extra.json` would be excluded as collateral. Narrower than a whitelist-by-hand, wider than "exactly these eight".
  3. The guard packs both tarballs into ONE temp dir and requires exactly one `.tgz`; it works only because both packers emit the same filename and pnpm's overwrites npm's, with npm's list captured first. A future packer emitting a different name would break the harness, not the package.
- **WHAT THIS SAYS ABOUT THE REPO**: the published artifact's contents are decided by a rule in `package.json` that **no test in this repository checked**, and the packer that ships does not implement the same rule as the packer a developer reads. **The tarball is a product; it had no acceptance test.**

### 23.21 A gate's output and a test's deliberate-breach output share a log — and I read the wrong one

- **Where**: the pre-push gate's log (`.peaks/_runtime/…/sc/logs/push9.log`) versus `tests/unit/lint/comment-hygiene-gate-leg.test.ts`.
- **WHAT I READ, AND WHY IT WAS WRONG.** The push log contained
  `✗ comment dead-ref: 1 > ceiling 0 (+1)` and `✗ comment narrative: 22 > ceiling 21 (+1)`, immediately after a `git diff` usage error, and I concluded the gate was measuring the repo and finding a grown total. **The orchestrator's own hypothesis was "a test left fixture files in the working tree, which polluted the changed-set computation and the comment-hygiene scope"** — and it named three files (`src/big.ts`, `src/trimmed.ts`, `src/growing.ts`) that appear in the log as LF/CRLF warnings.
- **QA MEASURED IT, AND THE HYPOTHESIS IS REFUTED.** Those two lines are `comment-hygiene-gate-leg.test.ts`'s **own deliberate breach fixture** (it fabricates a ceiling+1 set to prove the leg fails) — the test's expected output, not the gate's verdict on this repository. The real tree reads **dead-ref 0 (ceiling 0), narrative 21 (ceiling 21)** both before and after the whole-tree run, and `git status --porcelain` is identical before, during and after, with `src/big.ts` absent throughout. The files named in the warnings are written into each test's own `mkdtempSync` temp repo.
- **SO WHAT THE PUSH LOG WAS SHOWING**: the gate's leg and the test's deliberate-breach output land in the SAME stream, and the second one is formatted exactly like the first one. **I read a test's expected output as the gate's measurement, and built a three-file causal story on it.** The remaining unexplained piece — the exact `git diff` usage wording — names different paths (`src/tracked.ts`, `apps/web/src/tracked.ts`, from `type-corroboration.test.ts`'s deliberate non-repo root) and stays **OPEN**. The gate was not touched.
- **WHY IT MATTERS BEYOND THIS SESSION**: every gate in this repository prints its verdict in a shape a test can imitate, and the push gate runs the test suite and the legs into one log. **A reader — human or agent — can mistake a test's deliberate breach for a real regression.** The cheap discipline: re-measure the leg ALONE on the same tree before believing a number that appears inside a combined log. That is exactly what QA did, and it took the log apart in minutes.
- **AND THE MEASURED CONFIRMATION FROM THE OTHER DIRECTION**: the two real failures the push DID surface (`published-status-header-surfaces` asserting a manifest literal, and four `execFileSync` without `windowsHide`) were both real, both caused by the tarball fix, and both were invisible to the scoped QA selection. **A combined log was noisy enough to hide two real failures behind a phantom one.**

### 23.22 The publish path packs with a bare `pnpm` on Windows — the command that produces the released tarball

- **Where**: `scripts/_release-shared.mjs` — `resolvePnpmInvocation()` (~line 37-40) and `resolveNpmInvocation()` (~line 64-72); called from `scripts/release-pack.mjs` (`runPnpm(['pack', '--pack-destination', tarballDir])`).
- **THE DEFECT, measured 2026-10-29** while fixing the sibling failure in `tests/unit/publish/skills-test-prompts-excluded.test.ts`:

  | resolver | Windows probes | when none matches |
  |---|---|---|
  | `resolveNpmInvocation()` | **two** candidates (`<node>\node_modules\npm\bin\npm-cli.js` and another) | **refuses loudly**: `NPM_CLI_UNRESOLVED: no bundled npm-cli.js next to <node>; refusing to spawn the npm.cmd shim through a shell.` |
  | `resolvePnpmInvocation()` | **one** (`<node>\node_modules\pnpm\bin\pnpm.mjs`) | **silently falls back to the bare name** `pnpm` |

  On Windows a bare `pnpm` resolves to `pnpm.cmd`, and Node cannot spawn a `.cmd` without a shell (CVE-2024-27980) — so it is **ENOENT**. A **corepack-managed pnpm** (which is what `pnpm/action-setup` installs in CI, and what `package.json#packageManager: pnpm@10.11.0` implies) has no `node_modules/pnpm` next to `node`, so the one probe misses and the silent fallback fires.
- **WHAT IT AFFECTS**: `pnpm pack` is the command that produces the **published** tarball. `publish.yml` runs on `ubuntu-latest`, so **CI publishing is unaffected today** — but a maintainer publishing from a Windows machine would hit it, and the failure would appear as a publish that never happens rather than as an error.
- **WHY IT WAS NOT FOUND BY THE FAILED CI**: the CI failure was in the TEST's own spawn, which used a third mechanism again. Three mechanisms now exist for the same problem — the test's, `resolveNpmInvocation`'s and `resolvePnpmInvocation`'s — and they disagree. **The repair used by the repo already exists**: `src/services/code/orchestrator-can-do-probes.ts` (comment dated 2026-09-10, "D1": "execFile cannot run a `.cmd`… no PATHEXT… CVE-2024-27980") runs the tool's own JS entry through `process.execPath`. `resolveNpmInvocation` does the same for npm; **`resolvePnpmInvocation` does not.**
- **THE MEASURED WRONG TURNS**, so nobody repeats them: `npm.cmd` / `pnpm.cmd` as a spawn target give **EINVAL** (not ENOENT); a bare name against a `.cmd`-only PATH gives ENOENT; and `shell: true` is a **documented hazard** — `tests/integration/release-precheck.test.ts` AC-10 records git exiting 128 because the shell re-split `-C <projectRoot>` at a space, and the pack destination is under `C:\Users\<Name With Space>\AppData\Local\Temp\`.
- **WHAT IT NEEDS**: `resolvePnpmInvocation` should probe the same way `resolveNpmInvocation` does — the global `pnpm.mjs`, then the **corepack** entry (`<node>\node_modules\corepack\dist\corepack.js pnpm`), and **refuse loudly** rather than fall back to a bare name. The bare-name fallback should survive only where it is known to work (POSIX).

### 23.23 The publish job had a 30-minute budget for a chain that publishes five provenance-signed packages — and a killed job publishes nothing, silently

- **Where**: `.github/workflows/publish.yml`, the `publish` job's `timeout-minutes` (was **30**, raised to 60 on 2026-10-30).
- **THE SYMPTOM IS THE SHAPE OF A SILENT NO-OP.** The tag `v4.1.25` landed on origin and the registry stayed on `4.1.24` — no error anywhere the release path can be observed from, because **a job killed by its own timeout publishes nothing**. The observable difference between "the publish is slow" and "the publish was killed" is only in the Actions log, and if the log is unreachable (here, `api.github.com` was blocked by the network for over an hour) the two are indistinguishable from the outside.
- **THE MEASUREMENT THAT SETTLES IT — AND IT SETTLES IT AGAINST THE RAISE.** The v4.1.25 publish run, read from the Actions API after the fact:

  | | |
  |---|---|
  | queue (created → started) | **0 min** |
  | job (started → completed) | **98 seconds** |
  | install | 4s · build 12s · release vitest 5s · capability gate 8s |
  | **"Publish to npm (OIDC + release-pack.mjs)"** | **53s** |
  | every other step | 0-4s |

  **So the 30-minute budget was never close to binding — the whole chain takes under two minutes, and every earlier release agrees (4.1.20 through 4.1.24 all completed in 1m56s to 2m50s, queue 0 min every time).** The raise to 60 was made on a misdiagnosis; it is kept as headroom for a runner under load, NOT because 30 was too tight. The number is harmless. **The reason it was raised was wrong, and a budget raised for a reason that turns out to be false is a budget nobody knows the truth about.**

  **BUT THE 30-MINUTE BUDGET WAS NEVER THE BINDING CONSTRAINT — THE QUEUE WAS.** The v4.1.25 tag was pushed at 01:52 and the release completed only around 04:0x, INSIDE the 30-minute job budget. **GitHub's job timeout counts from the job's start, not from the queue**, so a two-and-a-half-hour queue delay is invisible to that timeout while being the whole of the symptom. The orchestrator read the symptom as "the budget killed it" and raised the timeout to 60 on that reading; the release then succeeded with the raised budget — which does not distinguish the two causes.

  **The budget raise was not WRONG — it is more headroom for a chain that publishes five signed packages — but the REASON it was raised was a hypothesis, and the release itself undercuts it.** The real lesson is the one below: **a long delay between a tag landing and the registry moving is a QUEUE symptom until proven otherwise, and the evidence that separates them is the job's own start time, not the caller's patience.** A publish that lands late is not a publish that timed out, and the two produce the same outward symptom — tag present, registry unchanged — which is exactly why the hypothesis was wrong.
- **THE SECOND FINDING — A RE-PUSH OF AN EXISTING TAG CANNOT RE-TRIGGER THE PUBLISH, AND THE GATE SAYS SO LOUDLY.** The only git-only re-trigger is to push the tag again, and the changed-set leg refuses it:
  ```
  peaks-gate: origin/main resolves to HEAD (12f8e2be), so the changed set is empty
    by construction. REFUSING to report that as a pass
  ```
  This is the gate being RIGHT: "nothing to compare" and "compared and clean" are different results. But it means a re-trigger needs either a tag that MOVES (a new commit) or an explicit base: `PEAKS_GATE_CHANGED_BASE=<ref>`, which the leg names itself. **A deleted-then-repushed tag is not a re-trigger either** — git feeds `(delete)` refs, which the leg does not read as tag refs.
- **THE THIRD FINDING — "the previous release tag" is derived by reachability, so a MOVED tag changes what the release is measured against.** `previousTagBefore(commit)` is `git describe --tags --abbrev=0 <commit>^` — the nearest ancestor tag. Once `v4.1.25` exists on `12f8e2be`, a new commit on top of it has `v4.1.25` as its nearest ancestor tag, so a tag push of that new commit would be measured against **v4.1.25**, not against **v4.1.24** — under-measuring the release by exactly the whole 4.1.25 delta. **The override is therefore required, not a convenience: `PEAKS_GATE_CHANGED_BASE=v4.1.24` names the release's real base.** A derivation by "nearest ancestor tag" is the wrong rule for a moved tag; "the previous tag BY VERSION ORDER" is the right one and is not implemented.
- **WHAT IT NEEDS**: the publish job's budget sized to the chain it actually runs (done: 60), and the changed-set leg's tag base derived by VERSION ORDER rather than by reachability, with the override documented as the correct way to point a re-tagged release at its real base.

### 23.24 A stale registry packument is indistinguishable from "not published" — and it cost two wrong diagnoses

- **Where**: `npm view peaks-loop@<version>` / `npm view peaks-loop dist-tags.latest` as the evidence that a release had not happened.
- **WHAT HAPPENED.** The `v4.1.25` tag was pushed at 01:52 local and **the publish completed 98 seconds later** — every step success, "Publish to npm" 53s, queue 0 min (the Actions API, read after the fact). The registry's packument now lists 4.1.25. **But for roughly an hour and a half, `npm view peaks-loop@4.1.25 version` returned 404 and `dist-tags.latest` read 4.1.24**, and every poll said "not published".
- **THE MECHANISM**: the registry serves the packument with `Cache-Control: public, max-age=300`, and npm keeps its own `_cacache` copy. A `404` from a version query against a CACHED packument means "the cached version list does not contain it", which is **not the same statement** as "the package is not on the registry".
- **TWO WRONG DIAGNOSES FOLLOWS, AND THE SECOND WAS WORSE THAN THE FIRST.** First: "the publish job's 30-minute budget killed it" → the timeout was raised to 60 on that reading, and the release then succeeded — which did not distinguish the causes, and the orchestrator wrote the budget-raise as the fix. Second, after the release was observed to have completed inside the ORIGINAL 30-minute budget: "it was the QUEUE" — also wrong, because the queue was 0 minutes. **What actually explains the whole delay is the observer, not the publisher.**
- **IT RECURRED, AND THE SECOND TIME THE INDEX WAS THE LIE IN THE OTHER DIRECTION.** After the 4.1.26 publish, `npm view peaks-loop@4.1.26` 404'd AND a `curl -H "Cache-Control: no-cache"` of the packument still said `latest: 4.1.25, has 4.1.26: false` — while `curl -I https://registry.npmjs.org/peaks-loop/-/peaks-loop-4.1.26.tgz` returned **200 OK**. **The tarball existed and the index did not list it.** The index caught up within a couple of minutes; `npm i -g peaks-loop@4.1.26` then failed with `No matching version found for peaks-loop-shared-channel@0.0.83` — **a dependency of the root, whose own index lagged even after the root's had not.** **So there are THREE states, not two**: published-and-indexed, published-but-not-indexed (the tarball is fetchable; the packument does not list it), and not published. Only the tarball URL separates the first two.
- **THE TOOL THAT DISTINGUISHES THEM**: a cache-busting read. `npm view --prefer-online <pkg> <version>`, or `curl -H "Cache-Control: no-cache" https://registry.npmjs.org/<pkg>`, or read the registry's own version list rather than the cached one. **A release's existence is a question about the registry's CONTENT, and the cheap way to ask it is the way that can be answered by a cache.**
- **WHAT IT SHOULD HAVE BEEN HERE**: the publish workflow's own run record is the authoritative signal for "did it publish", and it was readable the whole time — it was only unreachable because `api.github.com` was blocked by the network for over an hour. **Two independent blind spots (a stale registry view AND an unreachable API) turned a two-minute release into a two-and-a-half-hour mystery.** The generalisable rule: **when two signals disagree, the one that is stale is the one that is cached** — and a cached read is not evidence of absence.

### 23.25 A publish can die on a transparency-log duplicate, half-way, leaving the registry in a mixed state

- **Where**: `scripts/release-pack.mjs` → `runNpm(['publish', tarball, '--tag=latest', '--provenance=true'])`; npm's sigstore provenance signing.
- **WHAT HAPPENED (2026-10-30, the v4.1.26 release)**: the run aborted at the publish step with

  ```
  npm error code TLOG_CREATE_ENTRY_ERROR
  npm error (409) an equivalent entry already exists in the transparency log with UUID 108e9186…
  [release-pack] ABORT: npm publish …/peaks-loop-shared-channel-0.0.83.tgz --tag=latest --provenance=true
  ```

  The registry was left **mixed**: `peaks-loop-shared@0.0.115`, `peaks-loop-internal-runtime@0.0.66` and `peaks-loop-mut@0.1.80` were published; `peaks-loop-shared-channel@0.0.83` and the root `peaks-loop@4.1.26` were not. **A half-published release is a state nothing in this repository had a rule for.**
- **WHY IT IS RECOVERABLE, AND WHY THE RECOVERY IS SAFE**: `publishOne` already skips what the registry has —

  ```js
  if (isAlreadyPublished(name, version) && !isRegistryStale(name, version, tarball)) {
    console.log(`[release-pack] SKIP ${name}@${version} (already on registry)`);
    return;
  }
  ```

  So re-running the workflow for the same tag publishes ONLY the missing ones. **That SKIP is the reason a half-published release is not a broken one** — and it is worth stating, because without it the only recovery would be a new version number.
- **THE THING TO NOTICE**: the failure was **not** the code, not the version gates, not the budget — it was npm's provenance transparency log refusing an entry it considered equivalent. **A release path that depends on an external service can fail for a reason that has nothing to do with the artifact, and the failure text names a UUID rather than the package.** The next run may hit it again for the same tarball, because "equivalent entry" is keyed on the subject digest.
- **WHAT IT WANTS**: the publish step's failure should say which PACKAGE it was on and that the registry may be partially updated, so the next person knows to re-run rather than to bump the version. Today the abort line names the tarball but not the state it left behind.
- **THE RECOVERY, MEASURED**: re-running the workflow for the same tag (https://github.com/SquabbyZ/peaks-loop/actions/runs/40982896180) SKIPPED the three already-published packages and published the two missing ones — `OK peaks-loop-shared-channel@0.0.83`, `OK peaks-loop@4.1.26`, `DONE` — with the run green. **The tlog 409 did not recur for the same tarball**, which is consistent with "equivalent entry" being keyed on a subject digest that the repack changed. So the recovery is cheap and the cost of the failure was the two-hour wait for someone to look, not the release itself.
