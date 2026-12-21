## 9. Drained from the 2026-10-12 session — race gate-2, the ESM sweep, the artifact contract (2026-10-13)

> **What this section is, and why it exists.** The 2026-10-12 session (`2026-10-12-session-74bd69`)
> recorded its own structural findings in two carriers, and **neither is tracked**:
> `.peaks/_runtime/<sid>/sc/rollout-findings.md` (S-1…S-11 plus a same-day corrections block) and
> `.peaks/_runtime/<sid>/txt/handoff.md` §4–§8 (S-12…S-22, the slice's own leftovers, and the
> still-open U-items). `git check-ignore -v` attributes both to `.gitignore:15` (`.peaks/_runtime/`).
> This is §7's complaint — _two documents holding "what is left", in two directories_ — one level
> worse: last time the carrier was at least tracked before it was drained; this time it never was.
>
> **Every finding below was verified absent from this file before it was written.** A search for
> `MUT_REPORT`, `FILE_SIZE_VIOLATION`, `lane-phase`, `tact`, `泳道` and `rollout-findings` over this
> file returned **zero hits**. The session's findings had no durable home at all, and the user's
> standing instruction to that session was explicit: _"结构性缺口记入待办、后续治理；不要只写「已声明
> 降级」"_.
>
> **Items 9.1–9.4 are the four the session left for the user to rule on**, and they are first for that
> reason. Each carries its **forks**, not a recommendation dressed as a finding; where the session had
> a preference, it is named as the session's.
>
> **The corrections travel with the items they correct**, exactly as §7's did — and this session
> produced an unusually long chain of them, because three of its own conclusions were overturned by
> its own later measurements (9.3, 9.5, 9.17). Stripping the old reading out would have deleted the
> most reusable content in the section, so the old reading is named in this file's
> `(An earlier revision …)` form every time.
>
> **A `fixed` marker appears below only where a commit or a measurement backs it.** What was **not**
> an item — the slice's own accepted risks, its U-items, and the repairs that did land — is
> dispositioned in the two tables at **9.A** and **9.B**, so that nothing was dropped silently.
>
> **RULINGS — the user decided all four decision items on 2026-10-13.** They are recorded here because
> a ruling that lives only in a conversation is lost at the next compaction, and three of these are
> instructions to build something rather than opinions:
>
> | item    | ruling                                                                                                                                                                                                                                                                                                                                                                                      |
> | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
> | **9.1** | **Migrate the carrier.** The markdown carrier and its accepted escape space were the alternative and were declined.                                                                                                                                                                                                                                                                         |
> | **9.2** | **Do 1a + 1b; file the producer separately.** 1a: surface the `warnings` array the success path currently discards. 1b: derive the warning code from the prerequisite instead of hardcoding it. **Option 2 is NOT to be done here** — it was measured to be "persist the STRAT→TACT chain", not "register a command", and that is an audit-chain integrity decision to be taken on its own. |
> | **9.3** | **Read the ratchet, judge by delta.** Plus S-14 disposed of together: either enforce `implemented → qa-handoff → handed-off`, or stop describing it as a sequence.                                                                                                                                                                                                                          |
> | **9.4** | **A named exemption table**, which shrinks as entries are removed, in place of a numeric ceiling that can only absorb; and the `tests/**` 500-line cap is either enforced or stops calling itself a cap.                                                                                                                                                                                    |
>
> **9.1's status at the time of this ruling**: implementation delivered and repaired once; the repair
> was verified independently (all three escaped-key forms that previously resolved now refuse, with the
> controls still behaving). Re-review in flight. **Four of its eight required artifacts exist.**
>
> **None of the `file:line` anchors below is machine-checked, and that is measured, not assumed.** This
> file sits **outside every citation guard's corpus**: `tests/unit/standards/repo-citation-integrity.test.ts`
> declares `CORPUS_DIRS = ['.peaks/standards', 'skills']` and excludes `.peaks/docs/` **deliberately**
> (line 226: _"all that remain in `.peaks/docs/` — stay OUT"_). A green run of that guard says nothing
> about this section — which is itself the defect written up at **9.18**. Every anchor here was therefore
> verified **by hand on 2026-10-13**, and verification immediately found **five wrong**, in the first
> draft of this very section:
>
> - **four were pre-fix positions** — `monotonic-runner.ts:153`, `security-audit-service.ts:391`,
>   `perf-audit-service.ts:393`, `perf-audit-commands.ts:63` all identified `require()` sites that **the
>   fix they describe then removed**, so the anchors shifted. A `grep` for `require(` at all four paths
>   now returns **nothing**. They are labelled _(pre-fix position)_ at 9.B rather than renumbered, because
>   the number is evidence about **where the defect was**, not about where anything is now.
> - **one was off by one** — `peaks tact read` is `SKILL.md:133`, not `:132` (line 132 is the heading
>   above it). Corrected at 9.2.
>
> The generalisation: **an anchor that points at a defect is invalidated by fixing the defect**, and this
> file has no mechanism that notices. Assume every anchor below rots; re-measure before relying on one.
>
> **And one error here was not an anchor but an explanation, which is worth naming separately.** 9.2 first
> read "the skip is silent **because** `backCompat` downgrades it to a warning nobody prints" — and the
> _measurement_ it rested on (`warnings: []`) was correct, while the _cause_ was wrong: the warning is
> produced and then dropped by the caller. **A true observation with a wrong explanation is harder to
> catch than a false one**, because checking the number confirms it. Both halves are now written into 9.2
> with the old reading named.
>
> **A HEADING'S STATE IS UNVERIFIED IN THE SAME WAY, AND IT IS THE DANGEROUS ONE.** The paragraph above
> is about `file:line` anchors; a heading's trailing marker is a claim too, and **nothing in this
> repository checks it** — not the citation guard, not the baseline census, not a test. Four of this
> section's own headings asserted `**needs the user's decision**` for a full day *after* the user had
> decided all four (the RULINGS table above), so the heading and the authority in the same section
> disagreed and only the heading was read. A sweep on 2026-10-14 found **17 more** headings — across §2
> and §8 — whose bodies already recorded a resolution the heading did not. **For the four decision items
> 9.1–9.4 the authority is the RULINGS table above; for everything else it is the body.** The heading is
> a summary, and a summary can lag the thing it summarizes: re-measure the heading before you act on it,
> and if the two disagree, this file's method is that **both stay visible** rather than the older reading
> being overwritten. The rule the sweep used, its result, and the one candidate it deliberately did not
> correct are recorded at **9.40**; whether heading state can be checked *mechanically* is left open
> there, because it would require this file to declare its items' states in a machine-readable form.

### 9.1 The lane phase lives in a carrier that has no grammar — five rounds, five spellings, and the guard is at 495/500 lines (found 2026-10-11 → 2026-10-12; **RULED (a) — migrate the carrier — on 2026-10-13, and DELIVERED at `3b95e00a` (2026-10-13); the guard is 397 lines, measured 2026-10-14**)

- **Where**: `skills/peaks-audit/SKILL.md` carries the phase as **a prose sentence plus an HTML-comment
  marker inside a markdown file**. The guard over it is `tests/unit/skills/race-lane-phase-gate.test.ts`.
- **Consequence**: markdown is free text, so any guard of the form "must look like X" is escapable by a
  **spelling variant that a human still reads as a phase declaration**. The family is not exhaustible by
  adding rules: the guard can only recognise a marker by _some_ pattern, and every spelling a reader
  accepts but the pattern does not match is invisible to it.
- **Measured** — five repair rounds; each was closed, and each time the next round found a spelling the
  then-current guard could not see:

  | round | the escaping spelling                                                                  | why that round's guard missed it                                                      |
  | ----- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
  | 1     | flip the sentence; plant the literal string elsewhere                                  | it pinned "the substring appeared", not "**that** declaration"                        |
  | 2     | _(the prose was made phase-neutral — this one closed)_                                 | —                                                                                     |
  | 3     | two marker tokens on one line                                                          | it counted **lines**, not **occurrences**                                             |
  | 4     | two `phase=` declarations on one line                                                  | it took the first `phase="…"` on the line; it never checked the line's **shape**      |
  | 5     | one extra space in the prefix (also seen: no space, uppercase, NBSP, missing `peaks:`) | count and `find()` both match the **exact prefix**, so the decoy is invisible to both |

- **Two hard signals that this carrier is spent**, both measured: the guard reached **495 / 500 lines**
  (re-measured 2026-10-13: `wc -l` → 495, so the 6th round would have to **shrink before it could add** —
  the RD reported this itself), and **not one of the five rounds was the last**.
- **The repair is not another rule — it is a different carrier.** Put the phase somewhere with a grammar:
  `.peaks/race/lane-phase.json` = `{ "phase": "name-only" }`, validated by a schema
  (`enum: ["name-only","offered-by-default"]`, `required`, `additionalProperties: false`, a missing file
  ⇒ refuse). "Exactly one legal value" then becomes a **parser guarantee** instead of a spelling rule.
  Generate the prose table in `skills/peaks-audit/SKILL.md` from it — or write no phase there at all and
  point at the file — so that **no second text exists to drift**. The guard then shrinks from 495 lines
  to tens.
- **Why this is handed up rather than repaired again**: it is not a missing rule, it is a **missing
  carrier**; one more rule lengthens the guard while the escape space stays the same — and the guard has
  **5 lines of headroom**. The session recommended this explicitly rather than spending a sixth round.
- **Fork**: **(a)** migrate the carrier as above; **(b)** keep the markdown carrier and accept the escape
  space as a **named** residual, whose compensating control is human review on the tracked-change boundary
  — which is the control the guard file's own header already names.
- **RULED (a) on 2026-10-13**, and the first implementation **did not achieve it.** Recorded here because
  the outcome is the most reusable part of the item:
  - The migration replaced the markdown marker with `.peaks/race/lane-phase.json` and a Zod reader — and
    **the escape family moved rather than closed.** `JSON` keys may be written with unicode escapes, and
    `JSON.parse` resolves `phase` to the key `phase`, so
    `{"phase":"name-only","phase":"offered-by-default"}` returned **`ok`/`offered-by-default`**: a
    reader of the raw file sees one value, the guard resolves another, and an **illegal** first
    declaration is silently dropped. That is the identical shape to the markdown spellings, narrower but
    not closed — and it **falsified the new reader's own justification comment**, the repository's
    most-repeated defect occurring inside the change that exists to remove it.
  - **Independent verification was necessary, not ceremony.** Both the code reviewer and the security
    reviewer **rendered the escaped key as its decoded form**, so the input printed in both reports was
    the _plain_ duplicate — the one the code **does** catch. Anyone reproducing their report would have
    got `invalid` and concluded the finding was wrong. A probe with a control arm established which bytes
    actually escape. **A finding whose stated evidence cannot be reproduced is the same family as
    `a-right-conclusion-resting-on-evidence-nobody-can-reproduce`.**
  - **The repair that worked removed the space rather than patching the pattern**: no legal lane-phase
    file can contain a backslash (the only key is `phase`; the only values are the two tokens; neither
    needs an escape), so refusing any backslash is a **one-line, total** rule that makes the duplicate
    count sound **by construction**. The alternative — requiring the whole file to match one of two
    canonical forms — was rejected as a raw-text spelling rule for the entire document, which would make
    the parser decorative. Verified: all three previously-resolving escaped forms now refuse, **with the
    controls still behaving**, so it is not a check that refuses everything.
  - **Two claims the reviews made true rather than deleting**: `.strict()` in zod 4.4.3 rejects
    `constructor` and `toString` but **not `__proto__`**, so "an unknown key is a rejection" was false
    until an own-key check made it true; and the shrunk guard's only read of `SKILL.md` was a **negative**
    assertion, satisfied by a file with **no lane section at all** — measured by deleting the section.
  - **And one the fix could not make true**: nothing in `src/` consumes the reader. The runtime path is
    the LLM reading the JSON directly, so the parser's refusals bind the **guard**, not the consumer. The
    security reviewer and the repair dispatch's own injected memory
    (`a-feature-can-be-fully-tested-and-still-be-unreachable-from-production`) arrived at this
    independently.

### 9.2 `MUT_REPORT` is a hard prerequisite with no producer, and it does not report its own skip (found 2026-10-12; **RULED 2026-10-13 — do 1a + 1b and file the producer separately; 1a+1b DELIVERED at `3059ac27` (2026-10-13). The `backCompatUntil` residue, as of 2026-10-14, is at `0da35578` (the declared window is now read); this slice did not re-measure it**)

- **Where**: `src/services/artifacts/artifact-prerequisites.ts:201` (`MUT_REPORT` demands a literal
  `"passed": true` in `mut/mut-report.json`), used in **two** tables — the rd path (line 382) and the qa
  path (line 411). The only writers are `peaks mut run|mutants|asserts`, and **all three**
  `requiredOption('--input-sig <hex>')` (`src/cli/commands/mut-commands.ts:51/104/147`).
- **Consequence**: the value that option wants is `TACT.sig`, and the documented way to get it,
  `peaks tact read` (`src/skills/peaks-mut/SKILL.md:132–133` — the heading is 132, the command is **133**),
  **is not a command**. Re-measured 2026-10-13:
  `grep -rn "command('tact\|command('strat" src/cli/` → **zero registrations**; `runStrategicStage` /
  `runTacticalStage` exist only as service exports (`src/services/rd/rd-service.ts`). So the artifact
  **cannot be produced by this build**, and the prerequisite is in practice decorative.
- **Measured, and this is the second half of the defect**: with that file absent, `rd → qa-handoff`
  returned **`ok: true`, `warnings: []`, exit 0** — it did not so much as mention the skip. A control
  experiment ruled out "the whole gate is dead": moving `qa/test-cases/<rid>.md` aside made the same
  transition return `PREREQUISITES_MISSING` / exit 1, and restoring it restored the pass.
- **The explanation above was WRONG when this section was first written, and the correction is the more
  useful finding. Re-measured 2026-10-13, `checkPrerequisites` called directly on this session:**

  ```
  rd -> qa-handoff (feature):  ok: true   missing: 0   warnings: 2
    [0] path rd/third-party-review.md  code mut-report-missing-deprecated-in-v2.14.0
    [1] path mut/mut-report.json       code mut-report-missing-deprecated-in-v2.14.0
  CONTROL (prd -> draft, no table row):  warnings: 0 []      <- the control arm can fail
  ```

  **FIXED BY `rid-mut-report-warning-surfacing` (2026-10-13).** Everything below this line describes the
  tree **before** that change, and its citations are the **pre-fix positions** — a reader who greps them
  will not find what is claimed there. What changed: the success path now copies
  `prerequisiteResult.warnings` onto the transition result immediately before its single success return
  (`request-artifact-service.ts:757-759`), the CLI emits one envelope warning per entry
  (`request-transition-command.ts:142-145`), and the code is **derived** from the prerequisite so each
  names its own artifact. The reading below is kept because it is the measurement the slice rests on —
  not because it is still true. **One half of this item stays open**: `backCompatUntil: 'v2.14.0'` is
  deliberately unchanged and the window is still roughly twenty minors past its stated expiry.
  **2026-10-18:** the window itself is now enforced at the commit leg (`0cfc25c0`, §16); the `mut`
  producer is still absent, while `rd/third-party-review.md` gained one via §7.10.
  **2026-10-19 (rid `rid-mut-producer-chain`):** the `mut` producer now exists — `peaks strat write`,
  `peaks tact write` and `peaks tact read` are registered commands; §16 records the shipped surface and
  its end-to-end test.

  **The warning IS produced.** It is then **discarded by the caller**:
  `checkPrerequisites` populates a `warnings` array and `artifact-prerequisites.ts:618-628` `continue`s
  without touching `missing`, so `ok` stays `true`; the caller
  (`src/services/artifacts/request-artifact-service.ts:634-641`) reads
  `prerequisiteResult.warnings` **only inside the `throw`** — and `warnings` occurs in that entire file
  **exactly once, on that line**. On the success path the array is built, populated and dropped one frame
  later. _(An earlier revision of this item said the silence "is therefore `MUT_REPORT`'s own `backCompat`
  path". It is not: the `backCompat` path warns correctly. The defect is that a **successful** check
  reports nothing about what it soft-passed — which is not MUT_REPORT-specific but affects every
  `backCompat` prerequisite.)_

- **Two further defects fell out of the same measurement, both measured:**
  1. **The warning code is hardcoded in the shared branch, so it names the wrong artifact.**
     `artifact-prerequisites.ts:624` emits the literal
     `'mut-report-missing-deprecated-in-v2.14.0'` for **any** `backCompat` prerequisite — and the
     measurement above shows it attached to `rd/third-party-review.md` as well as to
     `mut/mut-report.json`. Two prerequisites carry `backCompat: true` (lines 211 and 286). **A consumer
     filtering on that code to find MUT_REPORT problems will also match third-party-review.** The code
     should be derived from the prerequisite, not baked into the branch.
  2. **The deprecation plan named a release that is ~20 minors in the past.** Lines 189–193 and 618–619
     state the intent: _"a MISSING file downgrades to a warning … v2.14.0 will remove this branch and
     re-elevate missing → throw"_, and the window is described as _"1-minor-release"_. The installed
     version is **4.1.4** (`package.json`), and `backCompat: true` is still set. The `1-minor` window has
     been open for roughly twenty minor releases. The code carries its own expiry note and nothing
     enforces it — 9.9's family, applied to a deprecation.
- **Consequence of the silence**: a reader of that transition output concludes all nine prerequisites
  passed. The session named it plainly — _this is the repository's own "silent gap" class occurring
  inside the gate itself_ — and the code already knew (`verdict-aggregate-command.ts:42` on the previous
  round says "no producer in the repo"); nobody told the user of the tool.
- **Not done, deliberately**: hand-writing `"passed": true` to satisfy the table. That is precisely the
  pass-shaped output this repository keeps eliminating, and `peaks-mut`'s own text forbids reporting a
  skipped scan as passed.
- **Carried forward**: the previous round (`rid-dashboard-emit-contract`, also `feature`) had **no `mut/`
  directory at all**, so it did not satisfy this prerequisite either.
- **Fork**: **(a)** give it a real producer — register the tactical stage as a CLI command so `TACT.sig`
  is obtainable; **(b)** downgrade it from a hard prerequisite and make the skip **loud** in the
  transition output (the session's own preference, since (a) is a much larger slice).
- **A second, quieter half**: the artifact-contract pre-commit leg shipped 2026-10-12 **passes this
  prerequisite too**, so that leg is recorded at 9.A as _not_ complete enforcement.

### 9.3 The `rd → implemented` size gate contradicts the baseline ratchet, and the state machine enforces no order (found 2026-10-11, reproduced 2026-10-12; **RULED 2026-10-13 — read the ratchet and judge by delta, plus enforce the state order; BOTH HALVES DELIVERED at `435445dd` (2026-10-13), each side pinned at `42700853` (2026-10-14)**)

- **Where**: `peaks request transition --state implemented`'s file-size leg versus the ratchet in
  `.peaks/lint/gate-baseline.json`.
- **Measured**: the transition **refuses any touched file that is over the 300-line cap**, naming them —
  and those files were **already over cap at HEAD** (461 / 459 / 750 / 540 / 672 in the first round),
  with **4 of the 5 having got smaller** under the change. Meanwhile the baseline carries
  `fileSizeOverCap: 78` as an **accepted ratcheted quantity**. Re-measured 2026-10-13 in source:
  `src/services/artifacts/artifact-prerequisites.ts` is **767 lines** (`wc -l`).
- **Consequence**: **any slice that fixes a bug inside one of the 78 over-cap files cannot pass
  `implemented`** without first performing a large unrelated refactor — which the PRD's own
  non-goals forbid.
- **Reproduced twice, consecutively** — `rid-esm-require-sweep` and then
  `rid-s3-artifact-contract-enforcement` (the second touching that file for **2 description lines,
  0 added**). Two consecutive reproductions is what makes it structural rather than incidental, and it
  is why the session escalated it rather than working around it again.
- **Companion defect — order is not enforced (S-14)**: when `implemented` and `qa-handoff` were both
  refused, **`handed-off` still passed**. The machine can be jumped straight to delivery past the middle
  states.
- **Fork**: **(a)** make the leg read `fileSizeOverCap` as the ratchet does, so touching an over-cap file
  is judged on the _delta_; **(b)** keep the refusal and state plainly in the message that **splitting is
  required** — which at minimum makes the reader's next action discoverable. For S-14, independently:
  enforce the sequence, or stop describing it as a sequence.

### 9.4 A count ceiling cannot make a single finding force action, and the `tests/**` 500-line cap is documentary (found 2026-10-12; **RULED 2026-10-13 — a named exemption table in place of the numeric ceiling, and the `tests/**` cap enforced or renamed; the TABLE LANDED at `d3684dbc` (2026-10-13), the cap's enforcing surface named at `52fcf989` (2026-10-14)**)

- **Where**: `eslintFindings` in the gate baseline, and the census's **enforced scope** versus its
  **measurement universe**.
- **Measured (the absorption)**: the real rule `no-require-imports` (severity **error**) was reporting all
  16 sites of the ESM `require()` family the whole time — and those 16 landed inside a count of **1758**,
  i.e. ≈ nothing. Worse: the 4 `eslint-disable` comments guarding them named **`no-var-requires`** while
  the rule firing was `no-require-imports` — so they suppressed a rule that was not the one reporting.
- **CORRECTED 2026-10-13, and the correction is the more useful half.** _(This item first read "named
  `no-var-requires`, **which does not exist in ESLint v8**, so they suppressed nothing at all" — and that
  is **false**. Measured directly against the installed plugin: `@typescript-eslint/eslint-plugin`
  **8.66.0** defines `no-var-requires`, marked `deprecatedSince: 8.0.0` with
  `replacedBy: ["@typescript-eslint/no-require-imports"]` — and **a deprecated rule still reports**. So
  naming it would have suppressed **that** rule; the defect was a **mismatch between the rule suppressed
  and the rule firing**, which is a different and more interesting failure than "the rule does not exist".
  The false version had been carried into this item, into a slice's dispatch brief, and into that slice's
  sha256-locked handoff — three carriers, none of them checkable by anything in the repository, and it was
  caught only because a security reviewer read the installed plugin instead of the prose.)_
- **The mechanism is untouched by the correction**: an upper bound on a count cannot make a single finding
  act. Only the example was wrong, and it was wrong because it was copied between documents rather than
  measured — which is the same failure 7.14 records for the error code `MISSING_REQUIRED_OPTION`.
- **The inference, stated as a rule**: _an upper bound on a **number of findings** means no **individual**
  finding can force action._ Same family as 7.10 and 9.7 — an aggregate figure concealing an individual
  fact.
- **Measured (the documentary cap)**: a new test file of **529 lines** passed, though the `tests/**` cap is
  500 — because `tests/**` sits in the census's **measurement universe** but not in its **enforced scope**
  (`peaks-gate.mjs staged <file>` → _"outside the lint scope … NOTHING WAS COMPARED"_). **A green gate does
  not mean inside the limit.**
- **Fork**: for "one finding = one class of bug", the correct lever is a **named exemption table** that
  shrinks as entries are removed — not a numeric ceiling, which can only ever absorb. For `tests/**`,
  either enforce the cap or stop documenting it as a cap.

### 9.5 The sub-agent dispatch ledger reached 73 straight `queued` records, and nothing in the pipeline calls `finalize` (found and partly repaired 2026-10-13; **open**) — **REPAIRED 2026-10-13**

- **Where**: `.peaks/_sub_agents/<sessionId>/active-dispatches.json`, written by
  `src/services/dispatch/dispatch-record-writer.ts`; read by
  `src/services/skills/skill-statusline-service.ts:247` (`readActiveLeaf`, which filters to **in-flight**
  entries to decide which bee skill the status line shows).
- **Measured 2026-10-13** (`grep -c '"status": "queued"'` over each session's index, versus total records):

  | session                     | queued / total |
  | --------------------------- | -------------- |
  | `2026-10-09-session-90f47d` | **39 / 39**    |
  | `2026-10-10-session-062f74` | **2 / 2**      |
  | `2026-10-11-session-5ac396` | **9 / 9**      |
  | `2026-10-12-session-74bd69` | **23 / 23**    |

  **Every record in every session. Not one dispatch has ever been finalized.**

- **The contract is explicit, and it is the runner's obligation**:
  `skills/peaks-code/references/sub-agent-dispatch.md:329` — _"**The LLM runner MUST call
  `peaks sub-agent finalize`** once per dispatched Task, in the post-completion branch … Without it, the
  record stays `queued, no-execution` forever."_ The same file documents the recovery verb
  (`--all-stale`) and states the intended effect: _"unregisters the path from `active-dispatches.json`.
  **The next runner does not see a stale ghost.**"_
- **This is not a new discovery that regressed — it is a fix that is never invoked.** Line 351 of that same
  file: _"This was added in slice 2026-07-17-D21 after **13** stale records were observed."_ The mechanism
  was built when the number was 13; it is now **73**, because building the verb did not make anyone call it.
- **A memory already said so, and was not followed.** `.peaks/memory/a-job-tracker-is-a-log-of-checkpoint-calls-not-evidence-about-the-repository.md`
  instructs running `peaks sub-agent finalize --all-stale --outcome done --session-id <sid>` to clear it.
  A previous session learned this, wrote it down, and the next four sessions — including the one that
  drained this file — did not do it. **The gap is contract adherence, not tooling.**
- **Repaired, for this session only, on 2026-10-13**: `sub-agent finalize --all-stale` → `finalized: 23`,
  `skipped: []`, `errors: []`, and a re-count of the index gives **0** queued. The other three sessions'
  indexes were deliberately **left alone**: the status line reads only the active session's index, so
  rewriting three other sessions' history would change records with no live effect.
- **Consequence today**: for four sessions the status line's in-flight-leaf resolution had 73 phantom
  candidates to choose from. `.peaks/_sub_agents/` is gitignored (`.gitignore:22`), so this is machine-local
  state — which is exactly why nothing failed loudly.
- **Open question**: what makes a _mandatory_ post-completion call actually happen? A ledger entry that
  only the runner can clear, and that nothing verifies, is a checkpoint log — see the memory above for why
  that is not evidence about the repository.
- **CORRECTION 2026-10-13, and it changes the diagnosis.** This item read _"The gap is contract
  adherence, not tooling."_ **Building an envelope writes a ledger record.** `peaks sub-agent dispatch`
  is a dry-run by design — it returns a toolCall for the LLM to execute — and it records the dispatch
  **at build time**, before anything is executed. Measured: two envelopes built on 2026-10-13 for rids
  that were then deliberately **not dispatched** left `queued, no-execution` records
  (`rid-memory-extract-reports-what-it-wrote`, `rid-request-type-is-visible-and-changeable`, both
  `2026-10-13T01:20Z`), and no agent ever ran for either.
- **So the ledger conflates two populations**, and the item's headline number does not distinguish
  them: (i) dispatches that ran and were never finalized — a real adherence gap; (ii) dispatches that
  were **built and never sent** — not a gap at all, because there was nothing to finalize. Every
  dry-run that the orchestrator abandons leaves a permanent phantom. The `39/39, 2/2, 9/9, 23/23`
  table cannot separate them, and **nobody has measured the split.** It is not claimable from the
  records alone; it would need the batch ids cross-referenced against actual executions.
- **What survives**: 9.19's parallel is intact, and the "a MUST with no executor" reading is intact.
  What does **not** survive is the confident half of the diagnosis — _"the gap is contract adherence,
  not tooling"_ is at best **half** true, because the tooling writes records for things that were never
  dispatched. A reaper is still the right fix; a **reaper that deletes records for dispatches which
  never ran** would be deleting evidence of a different fact.
- **REPAIRED 2026-10-13 — the reaper exists, and it is deliberately narrow.** It runs at the **next
  dispatch write**, bounds by **age (6 h)**, and touches **`queued` rows only**; a `running` row is
  never reaped regardless of age. Measured on the real ledger:
  `.peaks/_sub_agents/2026-10-12-session-74bd69/` went **20 rows → 14**, 12 reaped, every reaped
  record now `no-execution`, oldest reaped 8.95 h, oldest survivor 5.8 h. The other three sessions'
  indexes (39 / 2 / 9) were **left untouched**, as the brief required. Controls measured: a `running`
  row 7 h old is **not** reaped; a young `queued` row is **not** reaped.
- **And the implementer stated the part that makes this honest rather than triumphant.**
  `readActiveLeaf` already treats `queued` as terminal, so **a reaped `queued` row was never a leaf in
  the first place** — the status line was never choosing among the phantoms this item opens with. The
  reaper's observable effect is therefore **ledger hygiene, not corrected resolution**, and this
  item's own headline ("the status line's in-flight-leaf resolution had 73 phantom candidates") is
  **wrong** — a real measurement attached to a mechanism nobody checked, which is the same shape as
  9.26 and 9.27 in this same section. Recorded here rather than quietly dropped.

### 9.6 The contract's role prompts never say to backfill the artifact they create (found 2026-10-12; open) — **REPAIRED 2026-10-13**

- **Where**: `skills/peaks-code/references/swarm-dispatch-contract.md` §3.3 (RD planning) and §3.4 (QA
  test-cases), versus `peaks request init --role <role> --apply`.
- **Measured**: `init` emits a **skeleton** — 55 lines with **6** `<placeholder>` tokens for `--role rd`,
  52 lines with **2** for `--role qa`. The role prompt's step 1 is "run `request init --apply`" and its
  step 6 is "write `rd/tech-doc.md` / `qa/test-cases/<rid>.md`" — **and not one sentence says to fill in
  the artifact `init` just created**.
- **Consequence**: following the contract **verbatim** leaves the carrier at `draft` full of placeholders,
  so `peaks request transition --role rd --state implemented` **necessarily** returns
  `LINT_GATE_FAILED: 6 lint error(s)` — all six being placeholder lines. The producer is told the artifact
  exists; nothing tells them it is the thing that must be filled.
- **Scope**: repository-wide, not incidental. All three RD dispatches and the QA dispatch in that session
  hit it, because all of them wrote to the contract's template. The previous round's carrier **was**
  filled — so backfilling is the intended action; the **contract just does not say so**.
- **Repair direction**: add the sentence to §3.3/§3.4; or stop emitting placeholders that lint will kill,
  leaving "not filled in" as the only remaining way to redden.
- **REPAIRED 2026-10-13** in `skills/peaks-code/references/swarm-dispatch-contract.md` — and the
  repair found **a second defect in the same two lines, worse than the first**: the step-1 command the
  contract told the producer to run **could not run at all**. It read
  `peaks request init --role rd --id <rid> --project <repo> --apply --type <type> --json` — and
  `request init` **requires `--session-id` with no fallback**: `src/cli/commands/request-init-command.ts:107`
  refuses when it is absent or blank, and never reads `.peaks/_runtime/session.json`, even when that
  file exists and holds the right id and a sibling command resolves it from there — `peaks skill
presence` does. Measured three ways (bare, with `--project .` from the repo root, with an absolute
  `--project`) and all three exit 1 with `SESSION_ID_REQUIRED`. So the contract's own first step was
  **unexecutable as written**, which is 9.19's shape again — a `MUST` whose only executor is a reader
  who happens to try it.
- **Both sections repaired**: `--session-id <sid>` added to §3.3 and §3.4 step 1 with the measured
  reason stated inline; a new step **1a** added to each, naming the skeleton's exact size (rd: 55
  lines / **6** placeholders — `<path>`, `<openspec change id>`, `<change-id>` twice, `<percent>`
  twice; qa: **53** lines / **2** `<id>` placeholders) and the `LINT_GATE_FAILED: 6 lint error(s)`
  a leftover placeholder produces. The handoff's "52 lines" for qa is **corrected to 53 by
  measurement** — the item's own number was off by one.
- **Deliberately NOT repaired, and it is the same defect one level up**: the placeholder skeleton
  still exists. Removing the placeholders would make "not filled in" the only way to redden, which is
  the alternative the item names — but it would also delete a template that three dispatches in the
  measured session used as a starting point. The sentence is the cheaper half; the other half is a
  decision, and it is not taken here.

### 9.7 `peaks memory extract` silently drops memory blocks and reports the count as if it had written them (found 2026-10-12; open) — **REPAIRED 2026-10-13**

- **Where**: the extract path used by `peaks memory extract`.
- **Measured**: a capsule with **5** `<!-- peaks-memory:start -->` blocks produced
  `extractedCount: 5`, `plannedWrites.length: 5`, **`warnings: []`** — and **4** `.md` files on disk.
- **Two mechanisms stacked**:
  1. **A pure non-ASCII title ⇒ empty slug ⇒ fallback to the generic name `project-memory.md`.** Prefixing
     the same block's title with an ASCII slug made the identical content write successfully.
  2. **The fallback name collides with an existing tracked entry ⇒ the write is skipped, silently.**
     `.peaks/memory/project-memory.md` already existed (a 2026-09-12 entry, tracked), so every future
     pure-CJK-titled block collides with it and **vanishes**.
- **It contradicts the repository's own documentation**: `skills/bee/peaks-txt/SKILL.md`'s D-010 states
  malformed blocks _"produce no writes and are both named in the envelope's `warnings[]`"_. Measured: a
  malformed block (a `: ` inside `description`, which YAML rejects as
  `Nested mappings are not allowed in compact mappings`) **was not** in `warnings[]`, and
  `extractedCount` still counted it as extracted. Fixing the YAML changed neither the count nor the file
  count — so the drop is mechanism 2, **not** the YAML.
- **Why it matters**: memory is the cross-session carrier of fact. On this path **a failed write and a
  successful write are indistinguishable in the output** — the exact class
  `.peaks/memory/a-probe-that-always-says-caught-…` records.
- **Repair direction**: (1) on an empty slug do **not** fall back silently to a generic name — error, or
  use a distinguishable fallback; (2) when planned writes ≠ files written, **report it** (or exit
  non-zero); (3) correct D-010 to the measured behaviour.

### 9.8 final-review's second layer: the more evidence there is, the less of it reaches the reviewer (found 2026-10-12; open) — **REPAIRED 2026-10-13**

- **Where**: the real-model review path (`review-complete` / `anthropic-messages-api`) and its evidence
  allocator.
- **Measured**: of the four dimensions, **one** could be judged. The reviewer's own account of why: a
  **10240-byte per-file ceiling** plus an allocator that ships a source **whole or not at all** —
  `qa-test-report` **19256 B**, `qa/test-cases` **42335 B**, `prd-handoff` **28414 B** were **all
  truncated**, and `no-new-bugs`'s two sources were **omitted** for total-budget reasons. The single
  dimension that passed, `existing-functionality-intact`, had a source of **6286 bytes**.
- **Consequence, and it is inverted**: **to make a review pass, write less evidence.** The incentive runs
  against the repository's own evidence discipline.
- **Relationship to 7.10**: same section of the pipeline — 7.10 is a **skip reported as a pass**; this is a
  **pass earned by withheld evidence**. Both make the verdict a property of the plumbing rather than of
  the change.

### 9.9 A reported check is silently invalidated by a later edit, and nothing requires a re-run (found 2026-10-12; **DELIVERED 2026-10-13 on its fourth attempt, after three were withdrawn and measured**) — **WITHDRAWN, MEASUREMENT KEPT 2026-10-13**

- **Where**: process, not a file — the seam between "a check reported a result" and "the tree changed
  afterwards".
- **Measured, three instances in one session**:
  1. **The audit** (S-8): the audit ran at `02:43:16Z`; the repair at `03:59Z` closed its HIGH; nobody
     re-ran it. The artifact still records that HIGH as **open**, and `rd:qa-handoff` has **no staleness or
     fingerprint check**, so it was accepted as-is. **The thing that caught it was not the gate and not the
     session — it was the four-dimension reviewer**, cross-reading three artifacts' timestamps against
     their content and concluding that a HIGH claiming a check did not exist was, in the same diff, listed
     as a new export. Re-running the audit on that discipline's prompting **found a second HIGH** that
     would otherwise have shipped as "already fixed" (9.15).
  2. **The BDD verifier** (S-18): the previous round reported `{"ok":true,"scanned":14}` — describing the
     file **before** the repair, whose line-wrapping was the repair's own product. The check was not re-run
     against its own output.
  3. **The session's own measurements**: the exit code taken from a pipe (three times) and a `Map` read as
     a plain object. The session counted itself in this family rather than exempting itself.
- **The proposition, wider than the first two instances suggested**: _any check whose result was reported
  and then invalidated by a later edit must be re-run, and nothing in this pipeline reminds anyone._
- **Repair direction**: needs a mechanism — this is not a patch. Fingerprint the artifact an audit or
  verifier judged, and refuse the downstream prerequisite when the fingerprint moved.
- **ATTEMPTED 2026-10-13 AND WITHDRAWN — the design space is now measured, and that is the
  deliverable.** A slice was built, reviewed, repaired twice, reviewed again, and reverted to HEAD.
  The defect is real and was reproduced **before** any change (`checkPrerequisites` returned
  `ok=true` both as-judged at 02:43 and after the 03:59 repair). What failed is every **input** the
  mechanism could read, and the two failures are in opposite directions on the same day.
- **Attempt 1 — fingerprint the slice's change set from git.** Closed the reported defect, then shed
  three ways that are not tampering: **an audit on a clean tree is permanently vacuous** (empty
  manifest, `e3b0c442…`, green forever — so every CI run and post-commit audit is a no-op); **the
  guard erases itself** (delete only the `## Judged content` section, 177 bytes, and a stale artifact
  goes green); and **the stamp is not in the producer** (`runSecurityAudit` writes, `appendJudgedBlock`
  is a separate CLI call, so calling the service alone leaves a green unstamped artifact). Its
  absence arm **was** the bypass, and its own test called a deliberately producer-shaped body
  "legacy". Repaired, it then produced **two new HIGHs**.
- **Attempt 2 — scope the change set to what the slice declared.** That declaration exists only as
  **prose**: the `## Red-line scope` bullets of its RD request. Measured over this session's own 15
  requests: **14 of 15 were refused** by the guard that was supposed to catch a loose bullet —
  because it counted every backticked span, not path-like ones, and refused real bullets like
  `` `--apply` affects `src/a.ts` ``. And **the shape it exists for still passed**, three spellings
  measured: `` `src/a.ts` plus src/b.ts `` and `` `src/a.ts` — see src/b.ts `` each keep only the
  first path, and `- src/a.ts, src/b.ts` (no backticks) keeps **zero** bullets — the guard iterates
  the bullets that already parsed, so **it inspects the ones that were going to be handled correctly
  and misses the one that gets dropped**.
- **Attempt 3 — make the check commit-invariant.** This one _worked_, and its insight is worth
  keeping: `git ls-files -c -o --exclude-standard` is genuinely invariant under a commit (a commit
  redistributes tracked/untracked, it does not change content), so `beforeCommit=ok / afterCommit=ok`
  where the previous version read `ok / STALE`, and rename and delete are caught. **But a directory
  root re-admits the false positive**: on the real tree the slice's own scope yields **16 surface
  paths, 3 of which are files it never changed** — they match only because nobody is editing them
  now. _"0 foreign" was a property of the current edit set, not of the surface_ — the same shape as
  the 1,086-byte headroom in 9.8.
- **The root cause, which is the finding.** Attempt 2's scope needs Attempt 3's roots, and the roots
  come from prose. **There is no machine-readable declaration of what a slice touched**, so every
  inference is wrong on inputs this repository generates routinely — over-refusing on ordinary
  bullets and under-refusing on the ones that matter, in the same run, on the same day. A reverted
  feature with the design space measured is worth more than a gate wrong in both directions, and the
  next attempt should start by **creating that declaration**, not by parsing around its absence.
- **What would make it work, stated so the next attempt does not rediscover it**: a producer-written,
  machine-readable scope (frontmatter, not prose) + a content hash per declared path + a gain test
  under declared **file** roots, with bare directory roots refused. F9's limit also survives and must
  be stated: `audited at:` is a line in the artifact being judged, so any date-keyed rule is closed
  against **accidental** shedding, not against a producer that rewrites its own date.

- **DELIVERED 2026-10-13 — the fourth attempt, built on the input the first three lacked.** The
  precondition was filed as its own slice (`rid-slice-declares-what-it-touched`) and shipped as
  `feat(audit): a slice declares what it judged, and the check reads that`: `security-audit run
--judged <paths...>` records each path's **content hash** in the artifact, and `rd:qa-handoff`
  re-hashes them, refusing and naming the artifact and the first moved path.
- **The three sheds, each closed and each shown closed on the real artifact.** An audit on a clean
  tree is no longer vacuous (the declaration is the input, not a diff); **deleting a section no
  longer turns the check off** — the marker is gone and a security artifact that exists must carry a
  declaration; and the producer cannot omit it, because the run refuses with `declaration-missing`
  and writes nothing. Commit-invariance survives from the third attempt: a commit redistributes
  tracked and untracked, it does not change content.
- **Two limits are stated rather than implied**, and the second is a correction: **completeness is
  unenforced** — a declaration is a claim about the paths it names, never that those are all of them
  (measured: ten files on disk, one declared, green). The earlier attempt had written a limit naming
  a _different_ hole; naming the wrong one is the defect, not having one.
- **What the fourth attempt cost, and why it is worth recording.** Its first review found the
  requirement shed by deleting the marker's **own** section — one section over from the shed the
  slice existed to close, and the section an editor trimming prose is most likely to touch, with two
  module docstrings asserting the opposite. And the implementer **widened a `prettier --write` from
  the files it owned to two whole trees** while chasing the `prettierUnformatted` ceiling, touching
  **86 paths** — 65 unrelated fixtures and 6 shipped templates — none of them required by any arm.
  All 86 were reverted before anything landed. _A slice that reformats fixtures it does not own is a
  capability change to a surface it does not own, and the ceiling it is chasing is not a reason to
  widen that radius._
- **Still open, and deliberately not closed here**: the sibling add-only repair is caught (a gained
  path under a declared root refuses), but a producer that **rewrites its own** declaration is not —
  that is the same limit as `audited at:` and it is now stated rather than implied.

### 9.10 A required artifact is blocked by its heading spelling, and the producer cannot know (found 2026-10-12; open) — **REPAIRED 2026-10-13, both halves**

- **Where**: `rd:implemented`'s requirement that `rd/bug-analysis.md` contain the literal headings
  `## Root cause` and `## Fix approach`.
- **Measured**: the file was **content-complete** — it used `## Defect` and `## Per-file fix list`
  instead. The prerequisite's own `description` mentions "fix approach" as **a word in prose**, and never
  says it has to become a **heading**. The repair was to relabel the headings; nothing was written.
- **Consequence**: a producer who has done the work is blocked by a naming convention that only exists in
  a matching predicate. The failure is not "you did not do it" but "you did not say it the way the
  matcher wants", and the matcher does not say which way that is.
- **Family**: same shape as 7.10's skip-as-pass and the `mustContain` literal-substring traps already
  recorded — a contract expressed as a string match against prose.
- **RECURRED 2026-10-13, to the orchestrator, while landing 9.1.** The four artifacts for a fresh rid were
  written by sub-agents — a PRD handoff, a code review, QA test cases, a QA test report — with real
  content, correct verdicts and measured evidence, and `peaks workflow verify-pipeline` refused with
  **4 violations**, every one of them a **missing literal heading**, not a missing fact:
  the code review lacked `## Findings` and the literal `CRITICAL`; the test cases lacked `## Test cases`;
  the test report lacked `## Test execution`; and the qa artifact's state read `unknown` because nobody had
  run the transition. **Nothing in the dispatch told any producer what the predicate wanted**, and two of
  the four had been given the acceptance criteria in full.
  - The stalls were cleared by **shape-only** additions — the literal headings added around the authors'
    own words, and the state moved with the CLI's own writer rather than by hand. Nothing was fabricated
    and no verdict was touched. But that is the point: **a gate that can only be satisfied by editing
    someone else's evidence after the fact is training its users to edit evidence**, and this instance had
    a cooperative author.
  - **The repair direction is unchanged and now better evidenced**: the prerequisite markers belong in the
    dispatch prompt, or the artefacts should not be judged on their headings. Until one of those lands,
    every slice pays this tax and every orchestrator is one careless step from passing a gate by
    rewriting a reviewer.

- **REPAIRED 2026-10-13 — the second half, delivered as `feat(dispatch): the producer is told what it
  will be judged on`.** The dispatch prompt now carries an **artifact-contract block** naming, for the
  dispatched role and the rid's actual type, every required artifact and its exact `mustContain` /
  `mustContainAny` / `headingMustContain` markers. It is **generated** from the same accessor the gate
  calls (`getPrerequisitesFor` over `ALLOWED_STATES_PER_ROLE[role]`), never transcribed — so it cannot
  drift, and adding a marker to the table surfaces it without a second edit.
- **Roles measured, not assumed**: `rd`, `qa` and `prd` produce marker-gated artifacts; `ui` and
  `sc` are cleared across all six request types and receive nothing, so their prompts stay
  byte-identical.
- **Two limits stated rather than implied.** The type is read from the rid's request artifact, and most
  dispatches happen before a type is declared, so the **default `feature` set is the common case** —
  labelled in the block itself, not fixed. And the block names what the **table** demands: a gate
  checking something the table does not carry is outside it, said in a scope note emitted only when the
  rows include `rd:qa-handoff`.
- **What the first review found, and it is this item's own class one level up.** The block's sample
  command, `peaks request transition <rid> --role <role> --state <state>`, **omitted `--project`** —
  a `requiredOption` — so the block told producers to run something that cannot run; the slice that
  exists to end *"a producer is refused by something it was never told"* shipped a fresh instance of it,
  and the pinning test **asserted the incomplete string**, locking the defect in. Fixed, and the class
  closed rather than the instance: every printed command is now checked against the flags
  `peaks request transition` **itself declares mandatory**, read off the registered command. The
  injection was also made idempotent (a re-dispatched prompt produced **two** `## Artifact contract`
  sections — 9.27's shape), and the `mustContainAny` semantics are now pinned by a case that fails when
  "at least one of" is weakened to "all of".

### 9.11 Guards scope themselves by directory, so every new executable directory is a blind spot (found 2026-10-12; open) — **REPAIRED 2026-10-13**

- **Where**: repository-wide — the static scans whose roots are directory lists (the `src/**`-scoped path
  safety scan is the measured instance).
- **Measured**: a `sessionId` of `../../../outside` let the **new `.husky/` hook judge a rid outside the
  project root** — and the helpers the fix needed **already existed** in the repository
  (`getSessionDir`, `isUnsafePathInput`, `guardRuntimeSegment`). The scan did not see the new code because
  its root list is `src/**` and the hook lives in `.husky/`.
- **Second instance, in the same session**: the `format-check` ratchet runs **only in CI**, so commit
  `4a5d74b4` was **red on CI and green locally**, with nothing telling anyone. (The session then hit this a
  **third** time on its own fix — a new unformatted file — see 9.B.)
- **The inference**: every directory that may hold executable code is a scope decision that must be made
  **when the directory is created**, and today it is made by omission.
- **THIRD INSTANCE, 2026-10-13, and it was the orchestrator's own edit.** Repairing 9.6 meant editing
  `skills/peaks-code/references/swarm-dispatch-contract.md` — **markdown**, in a directory nobody
  thinks of as code. `pnpm exec prettier --check` on it: _"Code style issues found"_. `skills/**`
  is in prettier's scope (`.prettierignore` exempts nothing here), so the edit was **CI-red while
  green locally**, which is 9.11 exactly — and it took a deliberate check to notice, not a gate.
  The class is therefore **not** "executable directories": it is **every path the ratchet covers**,
  which includes markdown under `skills/`. A directory that holds no code can still hold a file that
  reddens CI.

### 9.12 A hand-written PRD silently gets the default type `feature`, and there is no retag verb (found 2026-10-12; open) — **REPAIRED 2026-10-13**

- **Where**: the request type is fixed at `init` time, and no verb changes it afterwards.
- **Consequence**: under the **hand-written-artifact** practice (see 9.17), where no `init` runs, **every
  slice is silently treated as `feature`** — which is the type with the largest hard-prerequisite table
  (9.2). The error is invisible and it selects the strictest gate.
- **Relationship**: this is one of the mechanisms that makes 9.17's two coexisting practices produce
  different gates for the same work.

### 9.13 The PRD handoff is sha256-locked, so a corrected count can never be backfilled (found 2026-10-12; open, by design)

- **Where**: `prd/handoff-<rid>.md` and its recorded hash.
- **Measured**: the handoff stated "13 files"; the true count was corrected to **14**. The correction
  **could not be written back**, because writing it would break the artifact's own hash.
- **Consequence**: a locked artifact **carries a known-wrong count forever**. Design decision rather than
  oversight — recorded so that the next reader does not treat the number as checked, and so that a future
  reader does not "fix" it and break a hash.
- **Repair direction**: if the lock is to stay, the correction needs a channel **outside** the locked body
  (an errata list keyed by rid), not a footnote in a downstream item.

### 9.14 Enumerating your own inputs by naming convention is wrong in both directions (found 2026-10-12; **the measured instance is fixed, the pattern is open**) — **REPAIRED 2026-10-13, live instances closed and the sweep preserved**

- **Where**: `collectRids` in the artifact-contract pre-commit leg, which decided "is this a request?" by
  the filename prefix `rid-`. Found by code review as a **HIGH**.
- **Measured, both directions**:
  - **False positive** ⇒ dispatch prompt dumps (`…-dispatch-prompt.md`) counted as requests — **4 of 8**
    in the `2026-10-11` session. That **reports violations that can never exist**, i.e. **a gate that
    cannot be satisfied** — and the only exit from an unsatisfiable gate is `--no-verify`, which turns the
    gate off entirely. The session named this _the worst error a commit gate can make_.
  - **False negative** ⇒ requests **without** the prefix were missed — the `2026-10-10` session's 33 files
    are named `001-<slug>.md` ⇒ **silent pass**.
- **Repair, landed**: enumerate **by artifact** using the repository's own `requestIdFromFileName`
  (added to `src/shared/incrementing-number.ts` as the read side of `buildNumberedFilename`), and verify in
  both directions on real sessions: **8 → 4** and **0 → 18**.
- **Still open**: the session recorded this as a **pattern worth a repository-wide sweep** —
  _"by naming convention"_ as a way to enumerate one's own inputs is presumably elsewhere too, and only the
  one instance found by review was repaired.

- **REPAIRED 2026-10-13 — the sweep was run, and the live instances closed.** Delivered as
  `fix(race,scan,context): a name may key a row, it may not judge one`. The rule the repaired instance
  established, now applied wherever it was violated: **the name may supply a key; it must not supply
  the verdict.**
- **Three sites, each measured, each wrong in a grounded direction.**
  `pilot-gate-store.ts` refused any rid without a `rid-` prefix — of the **97** distinct ids under
  `.peaks/_runtime/*/rd/requests/`, **58 carry no prefix**, so it rejected **61% of the repository's own
  live ids**, and the correct predicate (`REQUEST_ID_PATTERN`) was already exported with a doc comment
  saying it exists so call sites cannot drift. `type-sanity-service.ts` decided "is this a test file"
  with `\btest\b` over the whole path — and `\b` is satisfied by `-`, so
  `src/services/test-cache/test-cache-service.ts` was a test; re-measured independently over
  `git ls-files`, **3064 tracked paths, exactly 29 verdicts change, all one direction** (18 → `source`,
  11 → `unknown`). `context/collector.ts` passed a **raw win32 path** to a classifier testing for
  `/__tests__/` — a branch that could never match on the platform it was written on — while the
  normalised value sat computed four lines above; **the fix is one argument, not a second
  normalisation.**
- **The sweep is the durable artifact, and its own reliability is recorded with it.** Three tables
  (16 classification sites, 12 producer-coupled name registries, ~40 considered-and-cleared benign
  filters) are saved at `.peaks/_runtime/2026-10-12-session-74bd69/sc/9-14-sweep-report.md` **with the
  orchestrator's re-verification block on top**, because the sweep was **wrong at least once** — it
  named `src/services/scan/collector.ts`, which does not exist, and one of its numbers is unverified.
  A sweep that names a nonexistent file is a sweep whose every row needs grounding before it is acted
  on, and that is now stated where the next reader will find it.
- **Most of the sweep is deliberately left unrepaired, and the reasons are recorded.** 12 of the 16
  sites are latent or unexercised — repairing a path nothing walks is churn a review should reject. The
  `-commands.ts` inventory family (`plan-refresher`, `plan-trigger-detector`) is **real but parked**:
  measured `src/cli/commands/*.ts` holds 131 matching and 268 not, and the honest fix is a real
  command-module registry rather than another suffix — a design decision, so its own slice.
- **What the review found in this slice's own tests, which is the pattern biting its own fix.** One case
  could not fail for **any** implementation — a `.md` path is intercepted by the docs arm before the
  test branch, proven by loosening the predicate and watching the case stay green — and one comment
  asserted a mechanism the case never reaches (`isUnsafePathInput('a/b')` is **false**, so the
  traversal guard is never exercised and deleting it would leave the case green). Both fixed with cases
  built from the real inputs.

### 9.15 Five rounds of repair, each a narrowing rather than a closure — and the rule that follows (found 2026-10-12; open, recorded as a discipline)

- **Where**: the lane-phase guard of 9.1, and — wider — the way guard changes are reviewed here.
- **The shared shape**: **every round's check could not fire on the very input it was written to reject.**
- **Why four of them escaped review**: because reviewers looked at **"is there a control?"**, not at
  **"is the control aimed at the input the check exists to reject?"** A control that cannot fail reads
  exactly like a working guard — for which this repository already has a memory
  (`a-probe-that-always-says-caught-is-indistinguishable-from-a-working-guard`).
- **The rule, to be applied to every future guard change**: **a guard ships together with its
  red-direction case, and that case must be built from the input the check was written to reject** — never
  from the implementer's idea of that input.
- **One meta-defect worth naming separately**: repair round 1's docstring **claimed it had closed** the
  HIGH. It had not.

### 9.16 Fixing a dead file can make latent-unsafe code executable (found 2026-10-12; open, a class not an instance)

- **Where**: `scripts/fix-dispatcher.js`.
- **Measured**: a top-level `require` meant the file had **never run** — it was dead. The ESM sweep
  repaired it, so it **went from dead to runnable** — and it is a file-rewriting script that does **not
  validate its argv path** (caught by the security audit; the PRD had not anticipated it).
- **Consequence**: a dead-code repair is a **capability change**, not a no-op. The audit's own framing is
  the reusable part: the risk surface of a repair includes everything the broken thing was hiding.
- **Repair direction**: when a repair makes previously-unreachable code reachable, route it through the
  same review a new file gets — the session's mistake was treating it as a mechanical edit.

### 9.17 Two practices coexist — the _gated state machine_ and the _hand-written artifact_ — and the session's first conclusion about which dominates was **wrong** (found 2026-10-12, corrected the same day by measurement) — **RESOLVED (USER RULING C) 2026-10-13**

- **Where**: `peaks request transition` (gated) versus writing `.md` directly into `rd/`, `qa/`, `audit/`
  (ungated).
- **The first reading, and why it was plausible**: the `2026-10-11` slice's carriers had **no `- state:`
  lines** (that block is appended only by `peaks request transition`), no `qa/.initiated`, and no `txt/`
  directory ⇒ so the round `rid-dashboard-emit-contract` **never ran the transition at all**, and its
  artifacts were hand-written. Since that round was user-approved and ran a "full PRD → RD → QA", the
  session concluded the ungated practice was **the de-facto mainstream**, and recorded that the question
  to answer was **"which practice is authoritative?"**
- **The correction (same day, by measurement)**: _(An earlier revision of this item read "the ungated
  hand-written practice is the de-facto majority". Measured with "is the state name legal?" as the
  ruler — an illegal name is refused by the CLI, so a forged name means hand-written)_:

  | session      | always used the machine | mixed (forged names) | never used it     |
  | ------------ | ----------------------- | -------------------- | ----------------- |
  | `2026-10-09` | **33**                  | **6**                | —                 |
  | `2026-10-11` | —                       | —                    | **0 state lines** |
  | this session | **6**                   | —                    | —                 |

  So the bypass form is **imitation, not rejection** — and it is **measurable**.

- **Also measured**: **CI enforces none of it** (the only `request` hit in the workflows is
  `pull_request:` and a comment), and the checker **already existed** — `peaks workflow verify-pipeline`
  derives from the contract (`contractEvidencePaths()`), **reads artifacts rather than state**, and
  already diagnosed `2026-10-11` correctly (`complete:false` / `gateC:fail`, naming the missing handoff
  `schemaVersion:2` + `sha256:` and `rd/code-review-<rid>.md`) with **zero state lines**. So what was
  missing was never the checker — it was **anything that runs it**, and CI **structurally cannot** (the
  artifacts live under gitignored `_runtime/`).
- **Resolution**: the user ruled **C — enforce the artifact, not the transition**, with the boundary at
  the **local pre-commit leg**. Delivered as `.husky/peaks-gate-pipeline.mjs` + the pure decision module
  `.husky/pipeline/contract-verdict.mjs`, with `.husky/pre-commit` **appended 7 lines** (the lint-staged
  leg untouched). Cost **547–619 ms** against a 5 s budget. This is the fix of 9.14's false positive, and
  it is the _third_ leg of the commit gate (see 9.B, and §8).
- **What remains open from this**: the checker runs only on the pre-commit path, so a project or editor
  that commits without hooks gets none of it, and 9.5's lesson — _building the verb is not making anyone
  call it_ — applies to this leg too.

### 9.18 This file is outside every citation guard's corpus, so its own anchors rot silently (measured 2026-10-13; open) — **RESOLVED BY MEASUREMENT 2026-10-13**

- **Where**: `tests/unit/standards/repo-citation-integrity.test.ts` — its corpus origins are `CLAUDE.md`,
  `.peaks/PROJECT.md`, `README.md`, plus `*.md` under `CORPUS_DIRS = ['.peaks/standards', 'skills']`.
- **Consequence**: `.peaks/docs/backlog.md` — the file that exists precisely to carry a **durable,
  citable** record of defects and where they live — is **not read by the guard that checks citations
  resolve**. A green run of that guard is therefore **not evidence about this file**, and an anchor here
  can point at a line that no longer contains what is claimed, indefinitely, with every gate green.
- **Measured, on this section**: writing §9 produced **five wrong anchors in the first draft**, caught
  only because they were hand-checked — four identifying `require()` sites **removed by the very fix the
  row described** (the anchor moved out from under it) and one off by one. Nothing in the repository
  would have caught any of the five.
- **The exclusion is deliberate and its reason is written down** — the guard's header (line 226) records
  that the `.peaks/docs/` entries were left **out** of the corpus, and line 203 records that a citation
  _pointing at_ `docs/…` is still resolved. So this is **not** a missing glob to be widened casually: it
  is a decision to re-take, now that this file carries §7, §8 and §9, all of which cite `file:line`.
- **Family**: this is 9.9's proposition ("a reported result silently invalidated, and nothing requires a
  re-run") applied to **this file's own contents**, which makes it the cheapest possible instance to fix
  and the most embarrassing to leave.
- **Fork**: **(a)** add this one file to the guard's corpus, so its anchors are resolved and checked the
  way `CLAUDE.md`'s are; **(b)** keep it out and require a dated **verification stamp** per section, so a
  reader can judge staleness. (a) is mechanical and matches 9.9; (b) is what §9's header does by hand.
- **FORK (a) IS REFUTED BY MEASUREMENT (2026-10-13), and the measurement is the reason (b) is the
  answer.** Every backticked span in this file whose first segment is a repo anchor (`src`, `tests`,
  `scripts`, `skills`, `docs`, `config`, `bin`, `.husky`, `.peaks`, `contracts`) was extracted and its
  path resolved against the working tree — **199 distinct paths, 188 resolve, 11 do not** — and then
  **all 11 non-resolving ones were read in context**. Not one is a defect:

  | the 11                                                                                                                                    | why each is correct as written                                                                                                                                                              |
  | ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `skills/peaks-rd/`, `skills/peaks-rd` (§7)                                                                                                | cited **as** stale — the surrounding text says _"`skills/peaks-rd` does not exist and `skills/bee/peaks-rd` does, so these are stale as described"_. The non-resolution **is** the finding. |
  | `.peaks/cron` (§5)                                                                                                                        | cited **as** absent — _"no scheduler daemon, no `scheduler.pid` and no `.peaks/cron` directory exists anywhere within the searched depth on this machine"_.                                 |
  | `.peaks/memory/full-suite-load-flakes.md` (9.B)                                                                                           | the row **records that this path never existed**, and that a previous citation to it was wrong.                                                                                             |
  | `docs/test-style-contract.md`                                                                                                             | historical — the file moved to `contracts/`; the move is the subject of the sentence.                                                                                                       |
  | `docs/superpowers/specs/2026-10-10-session-handoff.md`, `.peaks/_runtime/…/w9-slice3.patch`, `.peaks/_runtime/…/backup-pre-s4-migration/` | historical session artifacts; `_runtime/` is gitignored and these are named as _what was there_.                                                                                            |
  | `src/index.ts`                                                                                                                            | scoped by its own sentence to **the runtime package's** `src/index.ts`, not the repo root.                                                                                                  |
  | `docs/nonexistent.md:42`                                                                                                                  | a prose example, deliberately fake.                                                                                                                                                         |
  | `.husky/peaks-gate.mjs repo`                                                                                                              | a **command**, not a path — the extractor read it as one.                                                                                                                                   |

  So widening the corpus would emit **11 findings, 0 of them defects**, against the one document that
  is right about all 11. That is precisely the failure the guard's own header names at line 236: _"a
  guard that read them as dangling references would report three findings against the one document that
  was right about them, which is exactly how a guard trains its reader to ignore it."_ **Fork (b).**

- **The measurement also corrects this file's own header, which now over-claims.** §9's header instructs
  _"Assume every anchor below rots; re-measure before relying on one."_ At the measured rate the anchors
  are **not** rotting: 0 of 199 are wrong today. What actually happened is narrower and more useful —
  **the five bad anchors were wrong the moment they were written, not later.** They were caught by a
  hand-verification pass performed while drafting §9, not by time passing. The defect is therefore
  **authoring verification**, not **staleness detection**, and the fix that follows is a mechanism that
  makes the authoring pass happen rather than one that watches anchors age.
- **Residual, stated honestly**: nothing still _requires_ the authoring pass. §9's header carries it
  because a human thought of it; §7's and §8's do not. Until a check exists that reads this file and
  fails when a section lacks its verification stamp, the discipline is a `MUST` with **no executor** —
  the same shape as 9.5 and 9.19, in the same session.

### 9.19 The mandatory Karpathy block was dropped from every dispatch in this session, and the tree predicted it would be (found 2026-10-13; open) — **REPAIRED 2026-10-13**

- **Where**: `skills/bee/peaks-rd/references/rd-sub-agent-dispatch.md:140` — _"the following context
  block MUST be appended to the sub-agent prompt **verbatim**"_ — and line **164**, which states the
  failure mode before it happened: _"Sub-agents MUST NOT silently drop this block. **Nothing asserts its
  presence automatically** — the unit test that did was deleted in `f17aa377`, so a dropped block fails
  silently."_
- **Measured**: all four RD dispatch prompts written this session carried **zero** occurrences of
  `Karpathy` (`grep -ci karpathy` → **0** for `prompt-rd-tier1.txt`, `prompt-rd-s3.txt`,
  `prompt-rd-bug2.txt`, `prompt-rd-gateh.txt`). The CLI does not inject it either (`grep -c Karpathy`
  over the expanded dispatch prompt → **0**), so nothing supplied it: the requirement is on the
  orchestrator and the orchestrator skipped it four times.
- **Consequence**: four RD sub-agents planned, implemented and self-reviewed without the guidelines the
  dispatch contract makes mandatory, and **nothing failed**, because the assertion that would have caught
  it was deleted. The session that found this is the same one that wrote up 9.5.
- **Why it sits beside 9.5**: same shape, one file apart, same session, same author. 9.5 is a mandatory
  post-completion call nobody made; this is a mandatory prompt block nobody appended. Both are `MUST`s
  with **no executor**; both carry a written warning in the tree naming the exact risk; both were dropped
  silently. Together they suggest the repository's `MUST` vocabulary is doing work that only an executor
  can do.
- **The sharpest part**: the reference file **predicted this precisely**, naming the commit that removed
  the guard. A correct prediction changed nothing. That is the argument for an executor over a warning,
  and it cost nothing to state because the document already stated it.
- **Fork**: **(a)** restore an assertion — a dispatch-time presence check, or a test that reads the prompt
  files the flow produces; **(b)** drop the requirement and stop calling the block mandatory.
- **REPAIRED 2026-10-13 — a third option that neither fork named, and it is the right one.** Instead
  of _asserting_ that the caller appended the block, the dispatch path now **appends it itself**:
  `src/services/dispatch/karpathy-block.ts` exports the canonical `KARPATHY_GUIDELINES_BLOCK` and
  `src/cli/commands/dispatch-prompt-composition.ts` injects it when absent. The `MUST` acquired an
  **executor**, which was the whole point of the item — fork (a) would have kept the obligation on
  the caller and merely made its breach loud. **Measured: prompt 14029 → 12055 bytes on a draft that
  already carried the block (removed exactly the 2-byte separator plus the 1758-byte block), and the
  caller's draft is the prompt's byte-exact tail.**
- **The item's own prediction is now false, and the tree says so.** The reference file's line —
  _"Nothing asserts its presence automatically"_ — was **corrected in place**, with the correction
  kept visible rather than the sentence deleted. That is the item's sharpest part turned into a
  result: a prediction that named its own removal commit is now a prediction that no longer holds,
  and the file records why.
- **Recorded, not fixed, and it is the honest boundary of the repair**: `--from-dag` and
  `--mode detached` do **not** run the composer, so neither injects the block. Both call sites are
  over the file-size cap and a net-zero edit there would be unverifiable. So the fix covers the
  inline path only — which is this repository's 9.2 shape, and is stated rather than implied.
- **A correction to this item's own evidence, from the implementer**: the block is **1758 bytes
  including its trailing newline**, not 1757. The orchestrator's extraction reported 1757 because it
  measured the string and wrote the file with a newline appended; the shell then stripped that
  newline on the way back in — which is also, exactly, the mechanism behind 9.27.

### 9.20 The dispatch envelope is per-dispatch and dynamic, so an n-way fan-out costs the orchestrator n full preambles (measured 2026-10-13; open)

- **Where**: `peaks sub-agent dispatch` builds each child's prompt as **~11 KB of preamble** plus the
  caller's prompt. Measured on the tier-2 fan-out: `originalPromptSize` **10359** → `promptSize` **21130**
  for the RD dispatch, and 14992–15700 B for the three reviewer dispatches.
- **Measured, and this is the part with no workaround**: the preamble is **not shareable across a
  fan-out**. The four reviewer envelopes differ in exactly two places — the `## Context window` line (a
  live reading) and `## Project memory relevant to this task`, which is **relevance-ranked per prompt**.
  On this run the context line happened to read 27.0% for all three and lines 1–102 were byte-identical,
  but the **memory sections differed for every child**, so each envelope has to be materialised
  separately. The orchestrator is the only party that can call the Task tool, so it emits ~15 KB per child.
- **Consequence**: an n-way fan-out costs **~n × 15 KB of orchestrator output** on top of the child
  tokens — ~60 KB for a 4-way. There is **no documented cheaper route**: the contract says the LLM
  _executes the returned toolCall_, so pointing the child at the envelope file already on disk
  (`expanded-*.txt`) is a deviation — even though it would deliver **byte-identical content with
  identical isolation**, the file being written by the same CLI that built the toolCall.
- **This is not a defect in the tool.** The envelope is built correctly and its content is genuinely
  useful (the test-scope rules matter to a reviewer that runs tests). It is a cost the contract does not
  acknowledge and whose obvious mitigation is undocumented.
- **Fork**: **(a)** document that a child may be given the envelope **path**, with the file as its prompt
  slice; **(b)** make the preamble's variable parts optional for reviewer roles, which have no use for the
  codegraph map; **(c)** keep it and state the fan-out cost in the dispatch reference, so an orchestrator
  can price a fan-out before starting one.
- **A second observation from the same run, recorded because it repeated within the hour.** I appended the
  mandatory Karpathy block to only **one** of the four reviewer prompts, and a **grep** caught it — one
  hour after writing 9.19 about exactly this failure. Then the block I _did_ append had **one word wrong**
  (`if someone simpler approach exists` for `if a simpler approach exists`), which the **verbatim**
  requirement makes a defect; a diff against the canonical text at `rd-sub-agent-dispatch.md:143-161`
  found it. Both are 9.19's point restated: a `MUST` with no executor is dropped by whoever is busiest,
  and a fan-out is precisely when someone is busiest.

### 9.21 Adding a tracked source file requires regenerating the baseline, and the census cannot see the file until it is staged (hit 2026-10-13, by the orchestrator, on 9.1's own landing; open) — **REPAIRED 2026-10-13**

- **Where**: `.peaks/lint/gate-baseline.json`'s `files[]` map versus
  `.husky/peaks-gate.mjs repo`, whose census walks **`git ls-files`** — the **index**, not the working tree.
- **What happened**: commit `3b95e00a` (9.1) added `src/services/race/lane-phase.ts` and landed with the
  per-file gate green and the commit legs green. It **did not regenerate the baseline**, so the new module
  had **no `files[]` row**, and the whole-repo gate was **red from that commit** — a state discovered by
  the _next_ slice's RD, which hit it as three pre-existing reds and cleared it with the sanctioned
  regeneration (`fileSizeExcessLines 22469 → 22422`, and the census count went 1266 → **1267** files).
- **Why it is easy to hit, and was**: the two checks run at different times and see different trees.
  `peaks-gate.mjs staged <file>` and `lint-staged` judge the file you are committing, which is present in
  the worktree — green. `peaks-gate.mjs repo` walks `git ls-files`, which **does not contain an untracked
  file at all**, so regenerating the baseline _before_ staging produces a baseline that silently omits the
  new file. Staging fixes the census; **regenerating after staging** is the only order that works.
- **Measured cost**: the repo gate and CI were red for one commit, and the cost reappeared as a puzzle for
  a different agent on a different slice — which then had to prove the reds were pre-existing rather than
  caused by its own change.
- **This is already a named trap in `.peaks/memory/` and it still happened**: the memory says a green
  `peaks-gate.mjs repo` does **not** mean the baseline is current, and prescribes running `pnpm test:unit`
  after regenerating. What was missing was the **ordering** rule — _regenerate after `git add`, never
  before_ — which the memory does not state and this item now does.
- **Repair direction**: either have the commit gate regenerate-and-stage the baseline itself when a staged
  path has no row (fail-closed if it cannot), or make `peaks-gate.mjs repo` report an **untracked** new
  source file as a red rather than omitting it. The second is smaller and closes the whole class, because
  it removes the dependency on a human remembering an order.
- **REPAIRED 2026-10-13 — the second direction, and it was verified against the defect's own shape.**
  `.husky/gate/worktree-census.mjs` (new) plus a leg in `.husky/gate/repo.mjs` now name an untracked
  in-scope file with no baseline row. **The verification wrote itself**: the first real run named three
  files, and one of them was `src/services/audit-independent/handoff-missing-refusal.ts` — created the
  same day by 9.22's implementer, who had not regenerated the baseline. The class recurred **while the
  fix for it was in flight**, on a slice that had no knowledge of this item, and the new leg caught it
  where the old gate was silent. The message is actionable rather than merely red:
  `… in the lint scope, present in the working tree, and the baseline names no row for it. The census
reads git ls-files, so it cannot see an unstaged file … Stage it first, then regenerate:
git add <file> && node .husky/peaks-gate-baseline.mjs`.
- **The ordering rule is now enforced by the message, not by the memory.** This is the part that makes
  the item closed rather than narrowed: the failure mode was _a human remembering an order_, and the
  repair does not ask them to — it states the order at the moment it is needed.

### 9.22 Both audit CLIs refuse one step before writing unless the PRD handoff already exists, and nothing states the order (hit 2026-10-13, twice — on 9.1 and 9.2; open) — **REPAIRED 2026-10-13**

- **Where**: `peaks security-audit run` and `peaks perf-audit run`. Both read the PRD handoff and exit
  **`HANDOFF_MISSING`** when `.peaks/_runtime/<sid>/prd/handoff-<rid>.md` is absent — and the artifact is
  **not written**.
- **Measured, twice, once per slice, by four independent reviewers**: each produced an envelope that
  **passed validation** (`isSecurityAuditEnvelope` / `isPerfAuditEnvelope`) — the run got past validation
  to the detect gate — and then wrote nothing, reporting `artifactPath: null`. Every one of them correctly
  **declined** to hand-write the rendered artifact or to fabricate a handoff, and left the validated
  envelope on disk with the exact command to re-run.
- **Consequence**: the real order is **handoff → audit**, and no prompt, help text or skill states it. A
  dispatch that asks only for the audit therefore produces an agent that does the entire job and then
  cannot land it, and the refusal names a file the agent was never told it would need.
- **Why this is an item rather than a footnote**: it is 9.10's family — _a required artifact blocked by
  something the producer cannot know_. 9.10 is about **how a file is spelled**; this is about **the order
  files must exist in**, which is invisible in exactly the same way and costs the same round trip.
- **Repair direction**, cheapest first: make the refusal say plainly that **the envelope is valid and only
  the write is blocked**, naming the missing handoff and the one command that creates it. The CLIs already
  know all of this — they detected it. That single sentence would have saved four reviewers a confused
  round; creating the handoff as a dispatch precondition is the more thorough fix.

### 9.23 The tier-2 campaign, measured — four slices, and what each round actually found (2026-10-13)

Not a defect. Recorded because the **cost of this repository's review process is the thing nobody has
numbers for**, and one unattended night produced a clean set.

The user ruled all four decisions of 9.1–9.4 and then granted full authority in 24h mode. Each slice ran
the full contract: a dispatch, a three-way review, repairs, QA, and eight artifacts. **All four landed.**

| slice                      | commit     | rounds                                             | what each round found                                                                                                                                                                                                                                                                                                                     |
| -------------------------- | ---------- | -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **9.1** carrier migration  | `3b95e00a` | 1 implement + 3 repair + 3 review + 2 re-review    | the escape family **moved** rather than closed (`phase`); `__proto__` escaped zod `strict`; the shrunk guard's SKILL.md leg was a **negative** assertion; three arms that could not fail; a symlink leak; and a repair that **introduced** a contract regression (`lstatSync` threw where `existsSync` returned false)                    |
| **9.2** warn surfacing     | `3059ac27` | 1 implement + 5 repair + 3 review + 2 re-review    | the first sanitizer covered **one of two** printing sites and the failure leg **forged a line**; two false comments in the new module; an over-claimed rationale; two `no-control-regex` lint errors; and the comment-hygiene ratchet refusing the ceiling                                                                                |
| **9.3** size delta + order | `435445dd` | 1 implement + 1 repair + 3 review + 1 QA re-verify | **a rename escaped the ratchet entirely** (the same growth refused in place, accepted when renamed) — found by QA's control after the orchestrator had ruled it "record"; a `catch { return [] }` that turned _"could not look"_ into _"nothing changed"_; and an order gate whose off-switch was **a deleted line**                      |
| **9.4** named table        | `d3684dbc` | 1 implement + 1 repair + 3 review + 1 QA           | a **total-neutral reshuffle laundered by the remedy the module itself prints**; a rename onto a tolerated name laundering findings with no regeneration (_"a name is not an identity"_); a non-integer that would have passed **silently** as `NaN`; a `null` row crashing; and a **false defect rationale the orchestrator had written** |

**The strongest signal available is two independent agents finding the same thing**, and it happened four
times: the escaped-key duplicate (code + security), the failure-leg forgery (code + security + QA), the
deleted-state-line off-switch (code + security), and the rename escape (QA's control, with the code
reviewer reaching the same axis from the other direction).

**Two of the defects were in the reviews' own submissions, and one was in the orchestrator's**: a reviewer
who read the import block and still mis-stated a private function's call site (retracted), a reviewer
whose "unused export" premise did not survive the implementer's check, and an orchestrator who wrote a
rule's existence into an item without opening the plugin — the false `no-var-requires` claim of 9.4, which
travelled through three carriers including a sha256-locked one.

**And the orchestrator's own work was the least reliable part of the night**: two incomplete landings
(a new source file committed without its baseline row, 9.21; and a file dropped from a `git add` list,
which left a claim narrower than the code), plus the false rationale above. The implementers and reviewers
caught all three; no gate did.

**Throughput, stated plainly**: four slices, ~28 commits, one unattended night, and the fifth thing on the
list did not start. The per-slice cost is real — a 4-way fan-out, several repair rounds, eight artifacts
each — and the return is that **every round found something**, with five of the sixteen findings being
holes in the fix rather than in the original code.

### 9.24 `--prompt` has no `@file` form, and it does not say so — it dispatches the literal string (found 2026-10-13 by the orchestrator, while building the tier-1 dispatch; open) — **REPAIRED 2026-10-13**

- **Where**: `peaks sub-agent dispatch --prompt <text>` (`src/cli/commands/dispatch-commands.ts`),
  versus `peaks prd handoff init --body <body|@file>` (`src/cli/commands/prd-commands.ts:89`), which
  **does** document and accept `@<file>`.
- **Measured**: `--prompt "@.peaks/_runtime/<sid>/sc/prompt-rd-dispatch-musts.txt"` returned
  `originalPromptSize: 74` — the length of the **literal string**, quotes and `@` included — and the
  expanded envelope contained the Test Tool Detection preamble and **none of the brief**. Two
  sibling flags on two sibling commands disagree about `@`, and the one that does not support it
  **accepts the token silently**: no warning, no `warnings[]` entry, exit 0.
- **Why this is a defect and not user error**: the failure mode is _a dispatch that looks successful
  and carries no instructions_. The record written to `.peaks/_sub_agents/<sid>/active-dispatches.json`
  would have claimed a 74-byte prompt, which is at least honest — but the orchestrator's own check
  ("did the envelope build?") passes either way, and the only signal is a byte count nobody reads
  unless they were already suspicious. It was caught here **only** because 74 was compared against
  the 15,773-byte input.
- **Family**: this is 9.10's shape one level up — _a required input expressed as a string the tool
  interprets differently from the caller_ — and it is the same class as `--prompt-length`, which
  already exists as a **DOGFOOD ONLY** flag that would have made the mistake invisible.
- **Repair direction**, cheapest first: warn when a `--prompt` value begins with `@` and no such file
  is read; or support `@<file>` consistently across both flags; or state in `--help` that `--prompt`
  is literal-only. Any of the three closes it.

### 9.25 Concurrent `peaks request init` calls race the number allocation, and the numbering is not what keeps the artifacts apart (found 2026-10-13, by the orchestrator, on three parallel RD dispatches; open) — **REPAIRED 2026-10-13**

- **Where**: `getNextNumber` in `src/shared/incrementing-number.ts:17` — `readdirSync` → `max(NNN) + 1`
  → `buildNumberedFilename(number, requestId)`.
- **Measured**: with three RD agents dispatched concurrently against one session, the next free
  number was **008** for all three, and each would compute it independently — the allocation is a
  **read of the directory followed by a write**, with nothing claiming the number in between.
- **Why nothing broke, and this is the interesting half**: the filename carries the **request id**
  (`008-<rid>.md`), so the three writes land on three _different_ files and nothing is overwritten.
  The collision is on the **number**, not the path. The artifact contract enumerates requests **by
  artifact** using `requestIdFromFileName` — the 9.14 repair — so duplicate prefixes are cosmetically
  wrong and functionally harmless. **9.14's fix is what makes this a cosmetic bug instead of a
  corruption.**
- **Why it is recorded anyway**: the harmlessness is _incidental_. It depends on (a) the rid being in
  the filename, and (b) every consumer keying on the rid rather than the number. Both are true today
  and neither is asserted anywhere. A future consumer that sorts by number, or a reader that assumes
  `NNN` is unique, gets two artifacts claiming to be `008`.
- **Repair direction**: none needed if the number is understood as cosmetic. **Say so** — in
  `incrementing-number.ts`'s own header, next to the `MAX_FILENAME_LENGTH` note that already
  explains a different non-obvious constraint — so the next reader does not treat `NNN` as an
  identity. If the number _is_ meant to be an identity, it needs a claim, not a scan.

### 9.26 `fail()` discards the warnings a service produced, so the human-readable refusal drops its own diagnosis — the `--json` surface keeps it (measured 2026-10-13; open; **this item's first version over-claimed and is corrected below**) — **REPAIRED 2026-10-13**

- **Where**: the CLI's failure printer — `fail(...)` builds a fresh envelope whose `warnings` is
  **hard-coded `[]`**, so anything the service put in `warnings` on the failure path is dropped
  before it is printed. Only `nextActions` survives.
- **Measured, on the real CLI**: `peaks perf-audit run --sid <no-handoff> --rid <rid> --envelope <env> --json`
  → `code: HANDOFF_MISSING`, **top-level `warnings: []`** — while the service's own detect result
  carried _"peaks-prd handoff not found under `<dir>`"_.
- **CORRECTED 2026-10-13, and it was this item's own author who over-claimed.** The first version of
  this item read _"That sentence has therefore **never been visible to anyone** in the
  `handoff-missing` case, in the whole life of the code."_ **That is false as written, and the
  independent reviewer of 9.22 refuted it.** Under `--json` the warning **is** present, one level
  down: `data.detect.warnings` = `["peaks-prd handoff not found under .peaks\\_runtime\\…\\prd"]` —
  re-measured by the orchestrator and confirmed. What `fail()` discards is the **top-level**
  `warnings` array. So the accurate claim is narrower: **the human-readable stderr surface drops a
  warning the machine-readable surface keeps.** A person reading the refusal never sees the
  service's own diagnosis; a program parsing `--json` does.
- **The over-claim is worth more than the finding.** It was produced by the same move this file
  describes over and over — reading one field, seeing `[]`, and writing "never visible to anyone"
  instead of "not visible here". The reviewer found it by checking a surface the author did not
  think to check, which is precisely what an independent review is for and precisely what a
  self-review (which is what this slice originally had) does not do.
- **This is 9.2 recurring, one module over.** 9.2's correction reads: _"the warning is produced and
  then dropped by the caller"_ — and its repair surfaced the `warnings` array the success path
  discarded. The **failure** path was not in that repair's scope, and it discards them
  unconditionally.
- **How it was found is the point**: not by a gate, not by a test — by the reviewer of 9.22 checking
  where the load-bearing sentence could actually be read, measuring `warnings: []` on the failed
  envelope, and putting the sentence in `nextActions` instead. Confirmed independently by the
  orchestrator. **A fix that had trusted the brief's suggestion ("the `warnings[]`/`nextActions[]`
  split is the natural home") would have placed the sentence where nobody reads it and passed every
  test.**
- **Repair direction**: `fail()` should carry the caller's warnings through, or the failure printer
  should print them. Any fix must keep `warnings: []` for failures that genuinely have none, so the
  field stays meaningful. Not done in 9.22 — that slice needed the sentence **readable**, and
  `nextActions` is readable today; changing the printer is a wider blast radius than the item.

### 9.27 The machine-injected Karpathy block double-appends when the caller's copy differs by one trailing byte — and the orchestrator's first diagnosis of it was wrong (found 2026-10-13; **repaired the same day**)

- **Where**: `src/services/dispatch/karpathy-block.ts` (new, written 2026-10-13 as 9.19's executor)
  plus its call site in `src/cli/commands/dispatch-prompt-composition.ts`.
- **Measured**: dispatching with a caller prompt that **already** contains the canonical block
  (appended from the same source file, so byte-identical) produced an expanded prompt containing
  **two** copies, back to back — `grep -c 'Karpathy-guidelines context (REQUIRED' <expanded> → 2`.
  Rebuilt with the manual append removed: **1**. **The first version of this item concluded from that
  "the CLI appends unconditionally; it does not detect that the caller already complied". THAT WAS
  WRONG**, and the implementer's measurement is the correction: the CLI **does** detect, and its
  presence test was **byte-exact at the trailing boundary**. `$(cat <file>)` strips the final
  newline, so the prompt I handed the CLI contained the canonical block **minus its last byte**, and
  `includes()` read the block as absent. Confirmed by the orchestrator on 2026-10-13 with a minimal
  prompt ending in the block: `--prompt "$(cat f)"` → **2**; `--prompt "$(cat f)"$'\n'` → **1**. The
  whole difference is one byte. `hasKarpathyBlock` now normalises CRLF and tolerates the trailing
  boundary.
- **Why the correction matters more than the finding**: the wrong version made the CLI look
  **incurious** — "it never checks" — when it was in fact **over-strict**. Those are opposite
  defects with opposite repairs, and a reader who acted on the first version would have added a
  presence check that was already there. The general lesson, and it is this session's own recurring
  one: _a measurement that shows the wrong outcome does not identify the mechanism_. I had the count
  right and the cause wrong — the same shape as 9.2's "the skip is silent **because**…", written up
  in this file once already.
- **Why it is the slice's own defect**: 9.19's brief states the requirement in the implementer's own
  words — _"a caller prompt that already carries the block must be left byte-identical — no
  double-append, no reflow"_. The shipped behaviour violates the requirement the slice was written
  to satisfy, and the slice's mutation control (caller without the block → block present) **cannot
  see it**, because that control's input is the one case where double-append does not happen. This
  is 9.15's rule failing in the wild: the control was aimed at the input the _feature_ handles, not
  at the input the _constraint_ forbids.
- **How it surfaced, again**: the orchestrator read an expanded envelope for an unrelated reason and
  counted. Nothing in the tree would have caught it — no test asserted the byte-identity the brief
  required, which is 9.19's own subject matter applied to 9.19's own fix.
- **Reported to the implementer in flight** with the two `grep -c` numbers and a required
  red-direction case (caller-with-block → exactly one, byte-identical; caller-without → exactly one).

### 9.28 A latent gap recorded as "no reachable escalation" becomes reachable the moment a new caller arrives — and the record does not revisit it (found 2026-10-13, on 9.22's own fix; open)

- **Where**: `src/shared/path-safety.ts:16-29` (`isUnsafePathInput` / `hasUnsafePathShape`), and
  **9.A's own row** about it.
- **What 9.A recorded**: _"`isUnsafePathInput` does not reject whitespace/control characters (**no
  reachable escalation found**)"_ — dispositioned as _"Recorded, not changed"_. That was a correct
  measurement of the tree **at that moment**.
- **What made it false**: the fix for 9.22 added a **new call site** that interpolates a raw
  `sessionId` into text a human reads. The guard on that path was `isUnsafePathInput`, and it lets
  C0 controls through. Reproduced end to end by the independent reviewer:

  ```
  perf-audit detect --sid $'SID001\nFAKE: injected-line'
    → the refusal splits; cat -A shows a forged line: FAKE: injected-line\prd\handoff.md$
  ```

  Exit still 1, nothing written — the harm is a **forged line in a refusal**, on both audit CLIs.

- **This generalises 9.16, which is why it is its own item.** 9.16 is _"fixing a dead file can make
  latent-unsafe code executable"_ — a **repair** reviving unreachable code. This is the same failure
  with a different mechanism: **an ordinary new caller** arriving at a guard whose insufficiencies
  were recorded as harmless _because nothing called it that way_. No dead code, no revival — just a
  new edge.
- **The reusable rule**: _"no reachable escalation found"_ is a statement about **the call graph at
  the time it was measured**, not about the guard. Recording it without the date, the caller set, or
  a re-check trigger makes it read as a property of the guard — and the next slice that adds a caller
  inherits a false assurance. 9.A's row did not carry a date or a caller set.
- **Repair direction**: the sanitiser goes in (control-character stripping, following the repo's own
  `printableToken` precedent in `.husky/pipeline/contract-verdict.mjs:81`). Separately, and this is
  the part that does not fix itself: a recorded "unreachable" finding should name **what would make
  it reachable**, so the next author of a call site can recognise it.

### 9.29 A test that asserts equality with the published ceiling reds whenever a ratchet moves in its healthy direction — and it cost three agents a round each to attribute (measured 2026-10-13; open) — **REPAIRED 2026-10-13**

- **Where**: `tests/unit/lint/file-size-excess-gate-leg.test.ts` (and `file-size-hooks-seeding.test.ts`),
  which assert `expect(row.actual).toBe(gated.excessLines)` — the **published** ceiling equals the
  **live** measurement.
- **The gate does not hold that invariant.** Live, on the real tree mid-flight:
  `node .husky/peaks-gate.mjs repo` prints **`✓ file-size excess lines 22301 (ceiling 22419)`** —
  green, because a ratchet only refuses a **rise**. The tests were **green at HEAD** (verified by
  substituting HEAD's content for the four modified tracked sources, which reproduces 22419 exactly)
  and red only because uncommitted work moved the tree **118 lines below** the published value.
- **So the invariant the tests encode is "the baseline was regenerated at this revision"**, which is
  true at every committed revision and false at every mid-flight one. Equality is a _staleness
  detector_, and staleness in the safe direction is the normal state of a working tree.
- **What it cost, measured**: this session had **three independent RD agents** each report these two
  arms, each spend a round deciding they were not theirs, and each write a paragraph about it in a
  request body — plus an orchestrator attribution pass (the −116 / −1 / −1 = −118 decomposition) that
  the reviewers then had to re-derive. The reviewer of 9.21 went further and proved the census takes
  file **names** from the index but **content** from the working tree, which is the fact that makes
  the question answerable mid-flight at all.
- **The finding is not "the tests are wrong".** Equality is the honest invariant for a _committed_
  revision, and every agent's "not mine" was individually correct. The finding is that **the message
  does not distinguish the three cases** a reader must tell apart: (i) a real regression, (ii) a
  healthy descent awaiting regeneration, (iii) someone else's uncommitted work. All three print the
  same `expected 22419 to be 22301`.
- **Related, and the same shape from the other side**: `peaks-gate.mjs repo` exits 1 today with a
  trailer reading _"the ratchet moved the wrong way … Fix the regression"_, while its own row is
  **green** and its three failures are the **preflight** class (untracked files with no baseline
  row — 9.21's own repair). A remedy line naming the wrong class sends the reader to fix the wrong
  thing.
- **Repair direction**: make the failure text name which of the three it is — the gate already knows
  the direction (its row prints ✓/✗), so the test can say _"the baseline is ahead of the tree by 118
  lines, which is the safe direction; regenerate after staging"_ rather than _"expected 22419 to be
  22301"_.

### 9.30 Four independent reviews each verified "no ceiling rises" and all four were right about their own file — the global ceiling rose anyway, and only the generator saw it (measured 2026-10-13; open)

- **Where**: `.husky/peaks-gate-baseline.mjs`, run at commit time for the first time on this
  campaign's work — after three implementations and **four** independent reviews had passed.
- **What it said**:
  ```
  REFUSING to write .peaks/lint/gate-baseline.json: every ceiling may only go DOWN
    RAISED — 4 ceiling(s) above the number they are the ceiling OF:
      - eslintFindings: 1727 → 1729
      - eslintErrors: 573 → 574
      - silentWarningCatchReturnNull: 44 → 45
      - commentNarrativeLines: 22 → 25
  ```
- **Why every review missed it, and each was individually correct.** The reviewers checked the right
  thing at the wrong granularity: _"comment-hygiene narrative 7 (ceiling 22)"_, _"all 6 files inside
  caps"_, _"file-size control arm within ceiling"_ — **per-file** statements, each true. But a file
  with **no baseline row** has no per-file ceiling to breach, and its findings still land in the
  **global** total. Three new modules each adding a little produces a global rise that no per-file
  check can express.
- **The four rises decomposed to three new files**, found by the orchestrator only because the
  generator named them: one `no-control-regex` **error** in the control-character sanitiser
  (`handoff-missing-refusal.ts:52`), four warnings plus a `catch { return null }` in
  `active-dispatch-index.ts`, and three narrative lines across the new headers. **Offsets counted**:
  the new src files contributed **5 findings / 1 error**, and `dispatch-record-writer.ts` shrinking by
  116 lines _removed_ 3, for a net **+2 / +1**.
- **This is the campaign's own thesis, one layer up.** §9.23 concluded that "the orchestrator's own
  work was the least reliable part of the night" and that the value came from independent looks. Here
  the independent looks were all **correct** and the work was still about to ship a red commit — the
  gap was the **granularity of the question**, not the diligence of the askers. A review instructed
  to check each file cannot answer a question about a sum.
- **And it is the counter-example to §9.29.** 9.29 says an over-strict invariant reds on healthy
  trees and trains its reader to ignore it. This is the opposite: a ratchet that **refused to write**
  and named four exact numbers, converting a silent CI-red commit into a five-line fix. **The
  difference is that this one could explain itself.**
- **Repair direction**: give the dispatch brief's acceptance list the _global_ check, not only the
  per-file one — `node .husky/peaks-gate-baseline.mjs` refuses safely and can be run by any slice at
  any time. The orchestrator's brief said "do not run the baseline generator"; that instruction was
  correct for three _concurrent_ agents and wrong for a single one, and it is why the answer arrived
  last instead of first.

### 9.31 The orchestrator's dispatch brief told every agent in this campaign to run a command with the wrong flag — while fixing a different wrong command in the contract (found 2026-10-13 by an RD, in its own report; open) — **REPAIRED 2026-10-13**

- **Where**: `.peaks/_runtime/<sid>/sc/rd-dispatch-common.txt`, the shared preamble every RD dispatch in
  this campaign received, whose artifact table said: _"create with
  `peaks request init --role rd --rid <rid> --project . --apply`"_.
- **The CLI wants `--id`.** `request-init-command.ts:148` declares
  `.requiredOption('--id <request-id>', …)`; `--rid` is not a flag on that command at all
  (`--rid` belongs to the **audit** and **transition** verbs). Measured: the whole campaign's agents
  had to work around it, and one reported it back.
- **The uncomfortable part is what it sits next to.** The same campaign _fixed_ 9.6, whose defect was
  a contract step that could not run — and the **contract was right about this flag**: §3.3's step 1
  has always read `--role rd --id <rid>`. What 9.6 needed was the missing `--session-id`. So the
  orchestrator corrected the contract and then wrote a **different** broken command into the brief it
  handed every agent — an error that existed nowhere in the tree before.
- **Why it did no lasting damage, and why that is luck**: the agents are competent and the CLI's
  refusal names the missing option. Every one of them got their carrier created. **A brief is not
  checked by anything** — it is composed by hand, dispatched, and never validated against the CLI it
  quotes. That is 9.19's shape (a `MUST` with no executor) applied to the orchestrator's own output,
  and it is the **third** defect this session traced to that same source.
- **Repair direction**: the artifact-path table and its creation commands are exactly the kind of
  thing `peaks request init --help` can be diffed against, and a dispatch-time check could refuse a
  brief that names a flag its own quoted command does not accept.

- **RECURRED the same day, same source, one section over — and this one the orchestrator caught only
  because an RD measured it.** The shared preamble's audit paragraph read _"**The audit CLI now also
  requires `--judged <paths...>`**"_, and the definite article is the defect: it implies **both**
  audit verbs. Measured against both `--help` outputs — `security-audit run` lists
  `--judged <paths...>`; `perf-audit run` **does not list it at all** and exits `unknown option`.
  The declaration check reads **only** the security artifact. So the preamble sent every RD in this
  campaign to run a command that refuses. Corrected in place with the correction kept visible.
  **Twice now the orchestrator's brief has quoted a command the CLI does not accept, and both times a
  sub-agent — not a gate — was what caught it.** 9.31's repair direction is therefore not optional:
  a brief is composed by hand and validated by nothing.

- **THIRD occurrence, same session, found the same way.** The shared preamble's artifact table put the
  `test(` / `it(` requirement on **`qa/test-reports/<rid>.md`**, and left `qa/test-cases/<rid>.md`
  with only its heading. Verified against the table: `TEST_REPORT.mustContain` is
  `['## Test execution']` and nothing else, while `test(`/`it(` is `UNIT_TESTS.mustContainAny` — on
  **`qa/test-cases/<rid>.md`**. **Both rows were wrong**: the requirement was on the wrong artifact
  *and* missing from the right one. Found by an RD, corrected in the brief, correction kept visible.
- **The tally is the finding, not any one error.** **Three** separate false statements about this
  repository's own CLI were dispatched to every agent in this campaign, in its own shared preamble:
  a **wrong flag** (`--rid` where `request init` wants `--id`), a **wrongly-scoped requirement**
  (`--judged`, which only `security-audit run` accepts — `perf-audit run` exits `unknown option`),
  and a **requirement attached to the wrong artifact** (`test(`/`it(`). **All three were found by
  sub-agents reading the artifacts; none by any gate**, and the brief reaches every agent before
  anything can check it. This is 9.19's shape — *a `MUST` with no executor* — applied to the
  orchestrator's own output, which is the one artifact in this workflow that **no test reads**.
- **One further lesson about red-direction cases, learned from the same dispatches and worth keeping
  here.** A brief told its RD to prove a pinning test could fail by *"temporarily adding a marker to the
  table"*. That is **necessarily a green run**: if the check asserts that a surface is **generated
  from** the table, then mutating the table mutates the surface too. The RD discarded the procedure and
  built the real red by **removing the surfacing from the producer**. A mutation has to land on the
  side of the check the check cannot see; landing it on the wrong side produces a control that cannot
  fail while reading exactly like one that works — the same mis-aim 9.15 records, one level up.

- **REPAIRED 2026-10-13**, as `feat(dispatch): a dispatch prompt's quoted commands are checked against
  the CLI`. The checker extracts `peaks …` invocations from a prompt, resolves each against the
  **registered command tree** — never a list — and reports flags the resolved command or an ancestor does
  not declare. The mandatory-flag trap is documented where it was found: `option.required` is true for
  **every** option, and `option.mandatory` is the one `requiredOption` sets.
- **It warns rather than refuses, and a measured number made that call.** Over the session's real
  dispatch corpus — 147 records, 1772 invocations — there are 176 undeclared-flag findings and exactly
  **one** false positive, so the corpus is not clean. The FP is named and the check was **not narrowed**
  to remove it: it is a *correct* brief that **quotes** the wrong command inside the table documenting
  the defect. A corpus whose one near-clean record still carries an unmarked wrong quotation is exactly
  the corpus that must not be given a refusal.
- **The corpus result is sharper than the design expected**: `--rid` is the **only** undeclared flag in
  all 147 records — **147 on one injected line, 29 on a hand-written one**. The 29 are the campaign's own
  brief, and they are true positives.
- **What the checker found on its first run is 9.38** — the machine-injected dispatch block tells every
  sub-agent to run a command the CLI refuses, and accounts for **147 of the 176** findings. *A check
  built to catch a hand-written brief's errors immediately convicted the shipped one.*
- **AC-1 is two of three, stated as such.** `request init --rid` and `perf-audit run --judged` are
  reachable and exercised on real dispatched text; the third recorded instance is an **artifact-path**
  claim, unreachable by a flag-on-a-command check, and a case pins that it is out of reach rather than
  claiming it.
- **The review found a real defect the RD's own tests could not see: a quadratic inside every dispatch.**
  The scan walked to end-of-text per match, so a many-line prompt cost O(lines × length) — measured at
  **109.9 s on a 3.5 MB prompt**, synchronously inside `composeDispatchPrompt` on caller-supplied text.
  Bounded by the run limit it is **98.6 ms** for the same input (11× input, 11× time). The docstring's
  linearity claim had been written against the one shape the case file exercised. Both comment and test
  now cover the shape it was false on, and the cost stays a **measurement, not a timing assertion** —
  which would ride this repository's load-flake family.
- **Three limits are stated rather than implied**: a run past 512 characters is not read in full; a
  capitalised `Peaks` at a sentence start is not matched (**51 corpus lines prose-mention it and none is
  an invocation**, which is the measurement that decided the case-sensitivity question); and
  `--mode detached` and `--from-dag` bypass the composer, so neither is checked.

### 9.32 An unidentified gate refused three worktree commands, and it is not in this repository (found 2026-10-13, while correcting 8.1; open, and it will refuse again)

- **What was measured**: §8.1 attributed three refusals — a sub-agent's `git stash pop`, an agent's
  `git stash drop stash@{0}`, and a `peaks worktree auth grant` — to this repository's worktree gate.
  An RD then measured the premise and found it **false** (§8.1's correction): the grant command has
  no self-grant guard, and the refusal text has **zero hits** in `src/`, `dist/`, `.husky/`,
  `.claude/` and `.peaks/memory/`. The orchestrator re-ran the search and found one hit in the whole
  tree — a comment in the RD's own new module recording that search.
- **So three refusals happened and this repository cannot account for them.** The commands were
  blocked; something blocked them; it is not in the tree. The most plausible candidate is a
  `PreToolUse` hook **installed on that machine by something other than this repo's installer**.
- **Why that is the serious version of the finding, not the mundane one.** `.peaks/memory/` records a
  binding rule: any peaks-managed hook entry emitted by `peaks hooks install` **must** originate from
  `src/services/hooks/*.sh`, and _"LLM-improvised hook scripts are forbidden"_ — that rule exists
  because of the 001-bridge root cause. A gate installed outside that chain is **unreviewable by this
  repository, unremovable by its tooling, and still active**. It refused a user-authorized operation
  and produced a message that sent a reader — and this backlog — chasing a defect in the wrong code.
- **What is NOT known, and must not be guessed**: which tool installed it, whether it is a hook at
  all, or whether it persists. Nothing in the tree was looking for it, so this item is a **place to
  put the answer**, not an answer.
- **Repair direction**: on the machine where the three refusals occurred, enumerate the installed
  `PreToolUse` hooks and map each to its originating installer. If one has no `src/services/hooks/*.sh`
  ancestor, it is the gate — and that is a finding about the **installer**, not about this repo.

### 9.33 `request init` declares `--session-id` optional and then refuses without it (measured 2026-10-13; open) — **REPAIRED 2026-10-13**

- **Where**: `src/cli/commands/request-init-command.ts:150` — `.option('--session-id <session>',
INIT_SESSION_HELP)` — versus line **107** in the same file:
  `if (options.sessionId === undefined || options.sessionId.trim().length === 0) { … }` → exit 1 with
  `SESSION_ID_REQUIRED`.
- **So `--help` advertises something that does not exist.** The option's own help text reads
  _"override the default date-stamped session id"_, which asserts a default. There is none: the flag
  is enforced as required, and the command never reads `.peaks/_runtime/session.json` even when that
  file exists and holds the right id — while `peaks skill presence` resolves the same id from it.
- **This is 9.6's own root cause, one step further down.** 9.6 recorded that the contract's step 1
  omitted `--session-id` and could not run; this records **why the omission is easy to make**: the
  command's own interface says the flag is optional. `.requiredOption` versus `.option` is a
  one-word difference a reader of `--help` cannot see.
- **Repair direction**: either make it `.requiredOption` (and correct the help text), or give it the
  fallback the help text promises. Either is one line; leaving the two disagreeing is how the next
  author of a contract step omits the flag again.

### 9.34 The transition gate measures file size PER FILE while the ratchet row is a SUM — one tree, two gates, disagreeing (found 2026-10-13 by an RD, mid-repair; open) — **REPAIRED 2026-10-13**

- **What was measured**: the sanctioned generator had just reported **`CLEARED`** — every ceiling
  descending, `fileSizeExcessLines 22340 → 22275`. Minutes later, in the same tree,
  `peaks request transition --role rd --state implemented` was refused with **`FILE_SIZE_VIOLATION`**
  for `src/services/artifacts/artifact-prerequisites.ts` at **+14 lines**.
- **Both readings are correct.** The ratchet row is an aggregate over the whole census and it had
  fallen; the transition gate judges **the changed file against its own pre-change size**. One slice's
  +14 on a file that is already over cap is a violation for the second gate and invisible to the
  first, because 14 is small against a 65-line aggregate fall.
- **The consequence is a gate that contradicts the tool a reader was told to trust.** The dispatch
  brief for this campaign says _"the ratchet is the oracle — run it before you report"_, and every
  agent in it did. A green oracle plus a red transition is read as "the oracle lied", and the
  available bypass (`--allow-incomplete --reason …`) is exactly the move a gate should not teach.
  **Two of the three slices in this batch hit it**; one bypassed it, one resolved it by extracting.
- **It is not a bug in either gate — it is an unstated priority.** The per-file rule exists because an
  aggregate ceiling can absorb a single file's growth (that is 9.4's whole finding, one level down).
  The sum rule exists because the census's unit is the repository. **Nothing says which one wins when
  they disagree**, so the answer is decided by which command the reader happened to run first.
- **Repair direction**: the transition gate's refusal should say it is the **per-file** rule and that
  the aggregate ratchet may read green at the same moment — naming the other gate, so the reader does
  not conclude that one of them is broken. If the per-file rule is meant to dominate, say so where
  the ratchet is described as the oracle.

### 9.35 The artifact contract has no representation for a deliberately withdrawn slice, so the only ways past it are dishonest or unauditable (hit 2026-10-13, on 9.9's withdrawal; open)

- **What happened**: `rid-a-check-nothing-requires-you-to-rerun` was built, reviewed, repaired twice,
  reviewed again, and **reverted to HEAD** — the honest outcome, with the measurement kept. The
  implementer moved its RD request back to `spec-locked` and recorded why, rather than leaving
  `implemented` standing over reverted code. That is exactly right.
- **And it blocked the commit.** `.husky/peaks-gate-pipeline.mjs` enumerated the rid from
  `{rd,prd,qa}/requests` and refused:
  ```
  rid-a-check-nothing-requires-you-to-rerun (type bugfix) fails the artifact contract:
    - RD not ready for QA: state is "spec-locked" — must reach "qa-handoff"
    - QA not complete: state is "draft" — must reach "verdict-issued"
  ```
  **A slice that was deliberately withdrawn is indistinguishable, to this gate, from a slice that was
  abandoned half-done.** The contract's state machine has no terminal state meaning _"this was done,
  measured, and deliberately not shipped"_.
- **The two escapes are both bad, and that is the point.** _(a)_ Push the carriers to `handed-off` /
  `verdict-issued` so the gate passes — which **asserts the contract was satisfied** over work that
  was reverted, i.e. weakening a claim to make a gate stop refusing. _(b)_ Use
  `PEAKS_SKIP_PIPELINE_VERIFY=1` — which §9.A already records as **not auditable**, because the token
  can live outside git history. A gate whose only exits are a lie and an unauditable token is
  training its users to take one of them.
- **What was done instead, and it is a workaround rather than a fix**: the two carriers
  (`rd/requests/015-…`, `qa/requests/015-…`) were **moved to `rd/withdrawn/` and `qa/withdrawn/`** so
  the leg no longer enumerates the rid. The files are kept, and the durable record is this file. That
  is honest — the rid is no longer live — but it is a **convention nothing enforces**, and the next
  reader has no way to tell a withdrawal from a deletion except by looking.
- **Repair direction**: a terminal state the gate accepts, carrying a **reason** — `withdrawn` with
  the same discipline `--allow-incomplete --reason` already uses. The gate should require that a
  withdrawn rid names why, and should refuse one whose scope is missing, so the state cannot become a
  cheaper `handed-off`.

### 9.36 Every `bugfix` slice in a session shares one `rd/bug-analysis.md`, so two of them collide — and the workaround is to lie about the type (found 2026-10-13 by an RD, in its own report; open) — **REPAIRED 2026-10-13**

- **Where**: `BUG_ANALYSIS.relativePath = 'rd/bug-analysis.md'`
  (`src/services/artifacts/artifact-prerequisites.ts:105`) — the one prerequisite in the table whose
  path carries **no `<rid>` placeholder**, among siblings that are all rid-scoped
  (`rd/code-review-<rid>.md`, `rd/karpathy-review-<rid>.md`, `qa/test-cases/<rid>.md`).
- **Measured**: exactly **one** `bug-analysis.md` exists per session on disk — one each under
  `2026-10-09-session-90f47d`, `2026-10-10-session-062f74` and `2026-10-12-session-74bd69`, across
  **95** request artifacts. The artifact is **session-scoped, not rid-scoped**.
- **How it surfaced**: an RD dispatched to repair something that is plainly a **bugfix** reported that
  it had used `refactor` instead — *"because `rd/bug-analysis.md` is un-rid-templated and already
  holds another slice's analysis."* So the defect does not merely inconvenience the producer: **it
  makes the honest type unavailable.** Two `bugfix` slices in one session cannot both satisfy
  `rd:implemented`; choosing `bugfix` means the second slice's analysis overwrites the first's, or
  the gate reads another rid's evidence as this one's.
- **The workaround is the real finding.** The escape is to **declare a different type**, and the type
  is what selects the prerequisite table (9.12). So a structural collision in one artifact converts
  into a **silently lighter gate** for the slice that avoids it — the strictest-type mechanism turned
  into an incentive to pick a type you are not.
- **Family**: 9.10's shape, one level down. 9.10 is a required artifact the producer cannot satisfy
  because **it was never told the spelling**; this is a required artifact it cannot satisfy because
  **the path is not per-rid at all**. Both refuse a producer that did the work.
- **Repair direction**: give the path the `<rid>` placeholder its siblings have, with a
  `legacyRelativePath` tier so sessions already on disk keep resolving — the table's own documented
  back-compat pattern.

- **REPAIRED 2026-10-13**, as `fix(artifacts): the bug-analysis artifact is per-rid`. The path is now
  `rd/bug-analysis-<rid>.md` with a `legacyRelativePath` back-compat tier, following the pattern the
  table already uses for `AUDIT_SECURITY`, `AUDIT_PERF`, `KARPATHY_REVIEW` and `PRD_HANDOFF`. The red
  direction is built from the real input: reverting the table entry turns **9 of 13** cases red and B
  fails with `missing === ['rd/bug-analysis.md']` — B judged on A's stub body, which **is** the
  collision. This is the first slice to write the rid-scoped file through the real gate.
- **The handoff's premise was wrong, and the correction is the most useful thing the slice produced.**
  It asserted `rd/bug-analysis.md` was *"the ONLY prerequisite path carrying no `<rid>` placeholder"*.
  It is not — **seven** bare constants exist, and an independent review classified every one by the row
  that enforces it. That enumeration is filed as **9.37** and contains a live, hard-enforced, silently
  colliding instance this slice did not fix (`rd/security-review.md`, config-only). *A handoff that
  overstates the extent of a class sets the slice's scope too narrowly, and the scope decision was
  never the slice's to make silently.*
- **A reader that would have failed silently.** `final-review-evidence-sources.ts` matched a path
  **segment**, which fails by **not matching** — the shape 9.14 is about. It now carries scoped and
  legacy segments, and the positive direction is asserted by a case that goes red when the change is
  reverted. A green full run would not have been evidence here.
- **Two findings against the slice's own work, both fixed.** A comment asserted coverage in
  `tests/unit/final-review/` that lives in `tests/unit/services/artifacts/` — a true measurement
  attached to a place nobody checked, the repository's dominant failure mode. And a narrative described
  **one** red run as **two**, claiming a wrong-sided mutation had been detected and discarded; it was
  re-measured by the RD itself and **withdrawn, not softened**, with the four surviving cases named.
- **A trap the fix surfaced, worth knowing before the next comment edits the narrative ceiling.**
  The first attempt at the corrected comment cited its own test file by name and went **red**:
  `comment-hygiene-gate-leg.test.ts` counts narrative lines, and the filename's `rid-scoping` substring
  matches the `rid-id` marker. **At the `commentNarrativeLines` ceiling a src comment cannot cite a
  filename containing `rid`.** The RD re-worded rather than spelling the name around the detector —
  which is the right call, and the difference between fixing the comment and training the guard away.

### 9.37 The same session-scoped collision survives in three other prerequisite paths, and one of them is hard-enforced (measured 2026-10-13 by an independent review of 9.36's fix; **CLOSED 2026-10-19 — the hard instance was repaired `47863518`, and `THIRD_PARTY_REVIEW` is now scoped by `bedfb7af`**)

- **Where**: `artifacts/artifact-prerequisites.ts`. 9.36 gave `BUG_ANALYSIS` an `<rid>` placeholder,
  but the repair direction the handoff stated — *"the only prerequisite path with no `<rid>`"* — was
  **false**, and the review enumerated the truth. **Seven** bare `relativePath` constants exist.
- **The classification, by the row that actually enforces each**:

  | class | path | row | collision |
  |---|---|---|---|
  | live + **hard** | `rd/security-review.md` | `CONFIG_TABLE['rd:qa-handoff']` | **real, and silent** |
  | live + hard | `qa/.initiated` | feature/bugfix/refactor `rd:qa-handoff` | harmless — existence-only marker |
  | live, warn-only today | `rd/third-party-review.md` | same rows | live at `backCompatUntil` **v2.15.0** |
  | live, warn-only today | `mut/mut-report.json` | same rows | live at `backCompatUntil` **v2.14.0** |
  | no row references it | `rd/perf-baseline.md`, `qa/security-findings.md`, `qa/performance-findings.md` | — | none |

- **The live instance, and why it is worse than the one 9.36 fixed.** `rd/security-review.md` is
  **existence-only — it declares no `mustContain`** — so two `config` slices in one session write the
  same path, the second overwrites the first, and **both transitions pass**. The second slice is then
  judged by a security review of **a different diff**, and nothing in the artifact or the gate says so.
  9.36's instance at least collided on a file whose *body* was read; this one collides on a file whose
  body is never read at all.
- **One of the two warn-only cases is bare by accident, and the review said so.** `MUT_REPORT`'s own
  comment reasons the bare path through (`mutReportPath()` is bare and no producer can write a scoped
  name). **`THIRD_PARTY_REVIEW` has no such reasoning — it is bare by omission, not by argument.** When
  its `backCompatUntil` arrives the collision becomes hard, and the window will have closed on a shape
  nobody chose.
- **How this was found, which is the reusable part**: the slice fixed the instance it needed, and the
  **review was asked to answer the scope question** rather than accept the slice's boundary. That
  question — *which of the remaining bare paths are live, and which of those collide the same way?* — is
  what turned "we fixed it" into a table. A slice that fixes one instance of a class should be reviewed
  by enumerating the class, not by checking the instance.
- **Repair direction**: the same treatment 9.36 gave `BUG_ANALYSIS` — a `<rid>` placeholder plus a
  legacy tier — for `rd/security-review.md` first (it is hard and silent), then a decision for
  `THIRD_PARTY_REVIEW` before its window closes. `qa/.initiated` should be left alone and the reason
  stated, or the table will accumulate changes made to satisfy a pattern rather than a defect.

**CLOSED 2026-10-19.** Both live instances are scoped:
- `rd/security-review.md` → `rd/security-review-<rid>.md` with the bare path as the legacy tier
  (`47863518`).
- `THIRD_PARTY_REVIEW` → `rd/third-party-review-<rid>.md` with the bare path as the legacy tier
  (rid `rid-third-party-rid-scope`, `bedfb7af`). `peaks reviewer run --write` writes the scoped
  `.md` + `.json` and validates the rid against `REQUEST_ID_PATTERN` before the first `mkdir`, so the
  rid cannot escape the directory. Two rids in one session now resolve to two distinct files, and
  rid A's file does not satisfy rid B.

**The upgrade path is part of the fix, not an afterthought.** The commit-leg acceptance key follows
the declared stem, and the seed is deliberately idempotent — so a project initialized on v4.1.7
keeps the bare entry forever. `judgeClosedWindow` now accepts the row's own `legacyRelativePath` /
`legacyRelativePaths` as aliases with the same `until`, so the upgraded entry still covers the
window; the alias is one-directional and is not a wildcard (an entry naming a different artifact
still produces exactly one violation). The karpathy and code reviews independently found this gap
before the commit; QA reproduced it on a pre-repair copy (refused) and on the repaired source
(accepted).

`qa/.initiated` is deliberately left bare: it is an existence-only marker, so two slices using the
same path cannot be judged by a different diff. `MUT_REPORT` stays bare by its own stated argument
(no producer can write a scoped name). The table now changes for defects, not to satisfy the
pattern.

### 9.38 The machine-injected dispatch block tells every sub-agent to run a command the CLI refuses (measured 2026-10-13, by the checker 9.31 built; open, and it was the majority of that checker's findings) — **REPAIRED 2026-10-14**

- **Where**: `src/services/context/build-dispatch-system-prompt.ts:113`, plus its token registry at
  `BINDING_RULE_TOKENS` (`:404`) and **three mirrors under `skills/`**. The line is:

  ```
  - until then: \`peaks worktree auth grant --rid <id> --reason <text> --ttl <5m>\`
  ```

- **Measured by running the CLI, not by reading it**:
  `peaks worktree auth grant --rid foo --reason test --ttl 5m` answers
  `error: required option '--operation <op>' not specified` — and `--rid` is not a flag that command
  declares at all. **The command cannot run, and it is missing a flag the CLI marks required.**
- **Blast radius, and this is why it is not a one-liner**: the block is injected into **every dispatch**
  in this repository. Running 9.31's checker over the session's dispatch corpus (147 records, 1772
  invocations) produced **176 undeclared-flag findings — 147 of them this single line**. One wrong line
  in a machine-injected prompt is the dominant source of every CLI-misstatement warning the whole corpus
  contains.
- **Family**: exactly 9.31, one level over. 9.31 is *the orchestrator hand-writes a brief that misstates
  the CLI*; this is *the CLI's own injected block misstating the CLI* — and the brief reaches one
  campaign while this reaches **every sub-agent that will ever be dispatched**.
- **Why it should be treated as a prerequisite for 9.31 rather than a follow-up.** 9.31 ships a
  **warning**, and a warning that fires 147 times per dispatch on a single known-wrong line is a warning
  that gets ignored — the repository already has this lesson recorded
  (`a-guard-that-reddens-for-a-defensible-reason-gets-trained-away`). Until this line is fixed, 9.31's
  output is noise, and the noise is the reason nobody will read the four genuine findings underneath it.
- **Repair direction**: correct the line to a command the CLI accepts, in the source and in all three
  `skills/` mirrors, and let 9.31's checker stand as the regression test — it already fails on the old
  text, so the fix is verifiable by the tool that found it. Check whether the mirrors are byte-compared
  by a test; if they are, the fix is mechanical and pinned, and if they are not, that is its own small
  finding.

- **FULLER RECON 2026-10-13 — the line is wrong in three independent ways, not one.** Read off the
  command's real signature: `--rid` **is not a flag on `worktree auth grant` at all** (it is
  `--request-id <rid>`, and that is *optional*); `--operation <op>` is **required** and the block
  omits it; and `--ttl` is **milliseconds** (default `300000`) while the block prints `<5m>`.
  `peaks worktree spawn --rid …` is **not** affected — that command genuinely declares `--rid`, so only
  the `auth grant` line is wrong.
- **The correct form is already used everywhere else in this repository** — the CLI's own help examples
  (`worktree-auth-commands.ts:53-54`), the authorization gate's own refusal messages
  (`worktree-authorization-gate.ts:418,426,552`), the refusal-message module
  (`worktree-refusal-messages.ts:24,57`), and `skills/peaks-code/references/worktree-governance.md:42`.
  **The injected block is the only place in the tree that tells a sub-agent the wrong form — while the
  gate that will refuse that sub-agent tells it the right one.**
- **Why the existing pin did not catch it, which is the reusable part.** `BINDING_RULE_TOKENS` registers
  both wrong strings verbatim and the tests assert the assembled prompt contains **every** token. So the
  block text and the token registry are pinned to each other — and because the strings were *copied
  together from the same wrong source*, the pin confirmed a **consistent** error. **A consistency test is
  not a correctness test**: it can only ever ask whether two copies of a claim agree, never whether the
  claim is true. What ended the error was a check that **resolved the quoted command against the CLI**
  (9.31) — an oracle outside the pair.
- **Being repaired** as `rid-the-injected-block-names-a-runnable-command`, with 9.31's checker as its
  regression test: the injected block's count should go **147 → 0**, and the whole-corpus count is
  re-measured rather than assumed.

- **CORRECTED 2026-10-13, because the entry above carried the same defect it describes.** It said the
  correct form is used *"everywhere else in this repository"* and listed four sites. **Three were
  verified; the fourth was not.** `skills/peaks-code/references/worktree-governance.md:42` shows
  `--rid` with `--ttl 5m` and **no `--operation`** — it is **unrunnable too**, and the orchestrator
  wrote the claim from a grep hit that showed a multi-line form, assuming the continuation lines. *A real
  measurement attached to a site nobody checked is this file's own most-repeated defect, and the entry
  describing that defect committed it.*
- **The census, measured properly**: five sites print a **complete** invocation. Three are correct
  (`worktree-auth-commands.ts:53-54`, `worktree-authorization-gate.ts:418,426,552`,
  `worktree-refusal-messages.ts:24,57` — all carry `--operation`); **two are not** — the injected block
  with its three mirrors, and `worktree-governance.md`. The honest sentence is **three of five**, not
  "everywhere else".
- **The block has TWO unrunnable lines, and the same orchestrator error produced both.** The second is
  `peaks worktree spawn --rid <rid> --ttl <duration> --purpose <text>`: `--rid` is real, but
  `peaks worktree spawn --rid x` answers `error: required option '--role <role>' not specified`. The
  handoff **forbade touching it**, on the grounds that `--rid` exists. **Both of the orchestrator's
  errors came from checking that a flag exists and concluding that the command runs.** Those are
  different questions and only the second is the defect — so the rule for every printed invocation is
  *run it, or derive its mandatory set from the registered command*, never *check that its flags exist*.
- **A finding about the checker itself.** Pointing readers at `--help` was tried as the fix and
  rejected: 9.31's checker reports `--help` as an undeclared flag. `--help` is universally accepted by
  commander and present on every command, so that is a **false positive in the checker** — recorded here
  rather than fixed here, since widening the checker is its own slice with its own corpus measurement.

- **REPAIRED 2026-10-14**, as `fix(dispatch): the injected block names commands that run`. Both bullets
  are corrected in the block, its three mirrors, its token registry, and **two further skill docs the
  census found** (`worktree-governance.md`, `skills/peaks-code/SKILL.md`); 9.39 is closed in the same
  round. `--ttl` is **dropped** rather than re-spelled — it is optional and the documented `300000`
  default is exactly what `<5m>` meant, while `<ms>` would be a placeholder no reader can resolve.
- **What the round actually cost is the guard, and it is this item's own lesson applied to itself.** The
  first guard checked flag existence, mandatory presence and declared spelling — and a review showed it
  **could not see the defect the slice had just removed**: reintroducing `--ttl 5m` across all five
  surfaces left it **8/8 green**, while the CLI accepts that line and writes a grant with a
  **five-millisecond TTL**. The hole was precise: **`--ttl` is optional, and the arm only compared
  mandatory flags.** It is now a per-occurrence **shape walk** — each option compared against its
  registered declaration, literal values asserted to be members of the declared enum, an unconsumed
  token treated as a stray operand — with three red runs built from the pre-fix text (6/12, 4/12, 1/12).
- **Two limits are stated rather than implied**: the arms do not spawn the CLI, so a well-*shaped*
  invocation the command's own validation refuses (`--reason ""`, `--ttl 0`) still passes; and the
  extraction reads a flagless run as a prose mention.
- **The census was the highest-value part and it was not in the handoff.** It swept every printed
  worktree invocation in the repository (1410 files, 43 printed, 98 prose mentions) and found **two
  more unrunnable sites** the handoff had not named. The method — telling a printed invocation from a
  prose mention — is what made the number mean anything, and it is stated with the count.
- **The orchestrator's own handoff asserted two false premises, and both were the same error.** It said
  the correct form was used "everywhere else" (three of four listed sites were verified; the fourth was
  not, and was wrong), and it **forbade fixing the `spawn` line** because `--rid` is real — verifying
  that a **flag exists** and concluding that the **command runs**. They are different questions, and only
  the second is the defect. Both corrections are recorded beside the claims they correct.



### 9.39 The CLI's own `gc` output tells the operator to run a command that does not exist (measured 2026-10-14, by 9.38's census; **found-and-left by the slice, then fixed on review**) — **REPAIRED 2026-10-14**

- **Where**: `src/cli/commands/worktree-lease-gc-command.ts:143`, in the output block `peaks worktree gc`
  prints on every run:
  ```
  For per-lease detail, run \`peaks worktree status --lease-id <id>\`.
  ```
- **Measured**: `peaks worktree status --lease-id x` → `error: unknown command 'status'`. The registered
  subcommand is `lease-status`. A one-word typo, in an instruction printed to a human, that the human
  will paste.
- **Why it is its own item even though it is one word, and why the first judgement to leave it was
  wrong.** 9.38's census swept every printed worktree invocation in the repository and returned this as
  "named and untouched", on the reasoning that *other modules' commands belong to their own slices*.
  The reviewer drew the distinction the reasoning missed: for the **other** site the slice left
  (`cron-commands.ts:12-15`) the reasoning holds — its `--all-sessions` quote **documents a defect that
  was corrected**, so it is a record, not an instruction. Here it is the opposite: **live output the CLI
  emits at the moment an operator is looking for exactly this next step.** And no backlog entry owned
  it. *"Somebody else's module owns it" is a scope argument, not an owner, and an item with no owner is
  not filed — it is forgotten.*
- **Fixed in 9.38's repair round.** Recorded separately because the class is *a printed instruction that
  cannot run*, the same class as 9.38 — and because the sweep that found it was looking for precisely
  that and still filed it nowhere.
- **Not swept**: 9.38's census bounded itself to `worktree` invocations. Whether other verb families
  print instructions the CLI refuses is unmeasured. The oracle for that now exists (9.31's checker
  resolves a quoted command against the registered tree), so the sweep is cheap — and the reason to run
  it is that this one was found by a **hand-written** predicate that only knew to look at worktrees.

- **REPAIRED 2026-10-14** in 9.38's round: `worktree-lease-gc-command.ts:143` now names the registered
  `lease-status`, confirmed both ways — `peaks worktree status --lease-id x` answers
  `error: unknown command 'status'`, and the corrected form reaches the command and reports
  `LEASE_NOT_FOUND` for an unknown id.

### 9.40 The heading is the claim, and nothing checks it — four §9 headings asserted a decision the user had already made (measured 2026-10-14)

- **Where**: this file's headings. Nothing in the repository reads them: the citation guard's corpus is
  `['.peaks/standards', 'skills']` (9.18), so `.peaks/docs/` is outside every check.
- **Measured 2026-10-14, before this slice's edits**: `grep -c '^#' .peaks/docs/backlog.md` → **143**
  (130 `###`, 12 `##`); `grep -c "needs the user's decision"` → **4**, all `9.x` — while the RULINGS
  table at §9 recorded that *"the user decided all four decision items on 2026-10-13"*. **The heading and
  the authority in the same section disagreed, and only the heading was read.**
- **The class, swept by a stated rule**: _a heading that carries no resolution marker while its body
  already records one, and where the marker can be written without adding evidence._ Candidates were
  generated mechanically (bolded `REPAIRED|FIXED|CLOSED|RESOLVED|DELIVERED|SUPERSEDED|WITHDRAWN|WON'T FIX`
  in the body; no such marker and no `open` in the heading). **The rule returns 20, not 18**, and three of
  the 20 are not Rule-B items: `## 2.` is a **section** heading (level 2, whose "body" is the whole of §2 —
  a scope describes what the section covers, not an item's state); `2.43`'s heading already reads
  `CLOSED 2026-10-03` in plain text, so the heading test excludes it the moment it is read at word level
  rather than at bold-span level; and `9.2` is one of the four decision items, whose state is the **user's
  ruling** in §9's RULINGS table rather than a Rule-B marker. **17 were corrected mechanically**, and each
  was then read. **`1.2` was never a candidate**: its body's bold tokens (`**Fixed in-session**`,
  `**Still open**`, `**Decided by the user**`) match none of the vocabulary, so the rule cannot reach it —
  it entered the list by **reading**. So **18 = 17 mechanical + 1 read** — `1.2`, `2.11`, `2.21`–`2.24`,
  `2.27`, `2.28`, `2.32`–`2.35`, `2.39`, `2.47`, `2.50`, `2.55`, `8.1`, `8.2` — **corrected 17**,
  **left 1**.
- **Why `1.2` was left, and this is the rule's stopping condition.** Its body records a *decision* the
  user took (*"stale historical sediment should be fixed or discarded"*) plus a partial in-session fix
  (5 pointers across 3 files of 42) — **not a resolution of the item**. Writing a resolution marker on
  that heading would have required *adding* evidence, and a sweep that can add evidence is not
  reporting, it is asserting. The same rule left `2.19`–`2.26`'s siblings and every other unmarked
  heading whose body records none.
- **Disposition**: headings corrected (markers only — no body, no numbering, no ordering). **Open**: the
  PRD's deferred question — whether heading state can be checked *mechanically* — is NOT attempted here,
  and would need this file to declare each item's state in a machine-readable form, which is a much
  larger change than a sweep.

### 9.41 `peaks` on PATH is a ten-day-old compiled binary carrying the current version string (§2.36's remedy has a ten-day half-life) — measured 2026-10-14

- **Where**: `/c/Users/small/AppData/Local/Author Software/nvm/.nodejs/peaks.exe`.
- **Measured 2026-10-14**: `ls -la` → **546088** bytes, dated **Oct 4 06:37**; `peaks --version` →
  **4.1.4**; `package.json#version` → **4.1.4**. **Version equality cannot reveal the drift** — the stale
  binary carries the same number as the tree, which is exactly what §2.36 recorded and why a reinstall
  looked like a fix.
- **Measured symptom, restated from the session's record and NOT re-run here**: `sub-agent dispatch
  --prompt "@<file>"` dispatched the **literal 62-byte path** instead of a **20,734-byte** brief — no
  warning, exit 0 — and `request init` demanded `--session-id` despite **9.33** recording that as
  repaired. The dispatch symptom was not reproduced by this slice (it dispatches a sub-agent); the
  version and the binary date above **were** measured, and the two claims are separated here because
  this file keeps conflating a measurement with a mechanism.
- **Correction carried into §2.36, not as a new number**: this **is** §2.36's shape, and §2.36 was
  **CLOSED 2026-10-03 by a global reinstall** — it reopened **within ten days**. The finding is not the
  drift, which §2.36 already names: it is that **the remedy has a ten-day half-life and nothing detects
  it**, because the one signal a version check would use is the signal the drift preserves.
- **Disposition**: filed as an update to §2.36. A staleness check that does not read the version string
  (mtime, or a build id) is the possible repair; **not attempted here**.

### 9.42 `peaks job` and the artifact-contract pre-commit leg are mutually exclusive (measured 2026-10-14)

- **Where**: `.husky/pre-commit:61` → `.husky/peaks-gate-pipeline.mjs` →
  `.husky/pipeline/contract-verdict.mjs:47` (re-measured 2026-10-14: `grep -n CARRIER_DIRS .husky/pipeline/contract-verdict.mjs` → `47:`; `:46` is the last line of the preceding doc comment, and the file is unmodified since `4a5d74b4` — so this anchor was never measured rather than having rotted), whose `CARRIER_DIRS = ['rd/requests', 'prd/requests',
  'qa/requests']` are **all** walked. The refusal text is built at `contract-verdict.mjs:281`.
- **Measured**: the leg refused a commit with **`4 rid(s) short of the contract`** while the slice being
  committed verified clean (`peaks workflow verify-pipeline --rid <rid>` → `ok: true, violations: 0`).
  Session record for the count; the enumeration and the refusal path above were re-read 2026-10-14.
- **Why it is structural, not a slip**: the leg enumerates **every** rid under
  `<sid>/{rd,prd,qa}/requests/` and demands the full contract for each, so a job's **first slice cannot
  be committed while later slices exist**, even as untouched `draft` templates. It leaves two bad
  options — stub every later slice to `verdict-issued` (**a lie**) or use `PEAKS_SKIP_PIPELINE_VERIFY=1`,
  which the hook's own comment (`.husky/peaks-gate-pipeline.mjs:60-67`) records as leaving **no trace in
  git history**: *"the commit that skipped the check is indistinguishable in `git log` from one that
  passed it."*
- **The workaround used here, which belongs in the item**: create each slice's request artifacts **at
  that slice's turn**, holding pending ones outside `requests/`. It is a discipline, not a gate — nothing
  prevents the next job from staging five drafts at once and hitting this again.
- **Disposition**: **9.35's shape from the other side** — _the contract has no representation for a slice
  that has not started._

### 9.43 `peaks job checkpoint --slice-id` maps a caller-supplied label to a positional `slice-NNN`, and there is no undo verb (measured 2026-10-14)

- **Where**: `src/cli/commands/job-checkpoint-commands.ts` — `--slice-id` accepts the canonical
  `slice-NNN` **or** the slice's own label, resolved by `resolveSliceId`; an id matching no slice is
  refused `SLICE_NOT_FOUND` *before any write*. The mapping is therefore **positional on one side and
  name-keyed on the other**, and nothing reconciles the two.
- **Measured**: a checkpoint intended for **slice 2** landed on **slice-003** and left **slice-002
  `pending`**. The `peaks job` surface — `init / status / rotate-now / subagent-cleanup / checkpoint /
  block / continue / resume / progress / handoff / karpathy-cost-check / add-slice`, enumerated
  2026-10-14 from the `job-*.ts` registrations — has **no repair verb**, so the only fix was editing
  `state.json` by hand.
- **Re-measured 2026-10-14**: `.peaks/_runtime/2026-10-14-session-2f9323/job/backlog-9x-drain/state.json`
  now carries **consistent** labels (slice-001 `…9-2-mut-warnings`, slice-002 `…9-3-size-delta`,
  slice-003 `…9-4-named-exemptions`, slice-004 `…9-37-prereq-collisions`). **The hand edit removed the
  evidence of the mislabel**, which is why the *mechanism* is the finding and the file is not — and why
  an undo verb, which would have left a record, is the missing surface.
- **Why it is worse than a wrong row**: a mislabelled state transition **reads as a completed
  checkpoint**. A wrong row is visibly wrong; a transition recorded against the wrong slice is not.
- **Disposition**: same family as **9.37**'s name-keyed table and **§2.46**'s rename laundering.

### 9.44 An `rd`-shaped carrier can be placed in the `qa` slot, and there is no in-order way out (measured 2026-10-14)

- **Where**: `src/services/artifacts/request-artifact-state-helpers.ts:18-27`.
- **Measured**: `ALLOWED_STATES_PER_ROLE.qa = ['draft', 'running', 'verdict-issued', 'blocked']` — there
  is **no `qa-handoff`**. (`rd` carries six states including `qa-handoff`; `qa` never can.)
- **Consequence**: a qa artifact seeded with an rd state **cannot be walked in order**, and no repair
  verb exists — the only route is `--allow-incomplete --reason`, which at least **does** record the
  bypass in the artifact itself (unlike 9.42's env token, which records nothing).
- **Hit once this session**, by an orchestrator staging error rather than by the CLI — i.e. the CLI did
  not produce the bad state, but nothing in it could detect or reverse one that had arrived.
- **Disposition**: unfiled class. The state table is a closed list per role, so a carrier that arrives in
  the wrong shape has no in-order exit; `--allow-incomplete` is a bypass, not a repair.

### 9.45 §2.46's shadow block is triggered by nothing more exotic than adding a test file — and it fired again in this session (measured 2026-10-14; correction to §2.46)

- **Where**: `.peaks/lint/gate-baseline.json` → `shadow`.
- **Measured, this session's record**: `measuredFiles 714 → 715 → 716`, and on the second trigger
  `eslintFindings 733 → 734` **and** `eslintErrors 230 → 231`. **A third trigger is recorded in the
  message of `47863518` itself** (`measuredFiles 716 → 718`, `eslintFindings 734 → 736`,
  `eslintErrors 231 → 232`). Both readings are kept: the session's own count of triggers was **two**
  when it wrote the finding, and a third is on disk.
- **Re-measured by this slice 2026-10-14**: `shadow.measuredFiles` → **718**, `shadow.eslintFindings` →
  **736**, `shadow.eslintErrors` → **232** (read from the baseline, not inferred from the deltas).
- The generator warns each time — *"the boundary exempts it; nobody fixed it"* — **and writes anyway**.
- **The reusable part, and the reason this is a correction rather than a new item**: the trigger is
  nothing more exotic than **adding a test file**, which every session does, and the count is
  **not monotonic downward** — it moves in the direction a ratchet is supposed to forbid, silently, as a
  side effect of ordinary work. §2.46 owns the fix; this records the frequency and the trigger.
- **Disposition**: filed as a correction to **§2.46** (not a new defect number).

### 9.46 The commit path has no file-size leg for any file; the transition path enforces the same cap (measured 2026-10-14)

- **Where**: `.husky/pre-commit` runs **two** legs — `peaks-gate-staged-parity.mjs` (line 54) and
  `peaks-gate-pipeline.mjs` (line 61). Neither carries a size leg: `grep -n "fileSize"` over the parity
  leg returns **nothing**. `.husky/peaks-gate-file-size.mjs` **does exist**, but its only importer is the
  baseline *generator* (`.husky/baseline/census-leg.mjs:19`), plus a `TSX_CLI` re-export that
  `.husky/gate/comment-hygiene.mjs:18` uses — so it measures, and nothing on the commit path refuses.
- **Measured**: `node .husky/peaks-gate.mjs staged tests/unit/lint/eslint-ceiling-derivation.test.ts` →
  *"NOTHING WAS COMPARED (staged) … every one of them is OUTSIDE the lint scope"*, **exit 0**, for a
  **337-line** test file. (The session's record used a **600-line** file and got the same message; the
  size is the only difference between the two measurements, and both are kept.) Meanwhile `peaks scan
  file-size` refuses that file and refuses a *grown* file, **naming the delta**.
- **How it was found, and the disagreement that kept it unfiled.** It was found while deciding whether
  §9.4's `tests/**` cap is enforced; the answer is *"yes, at a named surface"*, so **no change was
  made**. A reviewer **disagreed with the reasoning for leaving it**: the case for rejecting an
  **un-scoped whole-tree** size leg does not license leaving the commit path with **no** size leg at all,
  and the transition path already demonstrates the **scoped per-file delta** rule that spares innocent
  commits. **That disagreement is recorded here because it was filed nowhere** — the asymmetry is the
  finding, not the cap.
- **Disposition**: filed because it was **unfiled**. The disagreement is recorded, not resolved.

### 9.47 A name-keyed prose sweep cannot see a class defined by position (measured 2026-10-14)

- **Where**: `tests/unit/services/artifacts/legacy-path-doc-contract.test.ts`, landed by `47863518`.
- **Measured**: a slice was **returned twice by QA** before it landed the right shape. The defect was
  *"a bare path presented as a current write target"*, and the first repair swept for the artifact
  **name** and the token **`rid`** — while the file that mattered,
  `skills/bee/peaks-rd/references/v2-12-fanout-collapse.md:12,15`, contained **zero** occurrences of
  `rid` at the time of that sweep. Re-measured 2026-10-14: `git show 47863518^:… | grep -c rid` → **0**,
  and `grep -c rid` on the file now → **2** (the two demoted stems carry `<rid>` after the repair).
  **Both readings are kept**: the same grep that found nothing then matches now, and the number moved
  because the repair landed — not because the finding was wrong.
- **The closing check, and why it is a different shape**: it **derives** the demoted stems from
  `artifact-prerequisites.ts` and reads write direction off **one line**. It **cites no reported site,
  no rid and no session id**, and it fires on a tree it never saw — which is the difference between
  closing a class and re-sweeping it next session.
- **This is 9.15's rule generalised**: the control arm must be built from **the side the check reads**,
  and the *class* must be keyed on the **property**, not on the names the instances happen to carry.
- **Disposition**: filed as the generalised rule; the instance itself is closed by `47863518`.

### 9.48 The artifact-contract pre-commit leg resolves the ACTIVE session, so committing a resumed job's slice from a different session verifies nothing — and the pass is deliberate (measured 2026-10-14)

- **Where**: `.husky/pipeline/contract-verdict.mjs:173` `enumerateScope` → `:177`
  `getSessionIdCanonical(projectRoot)`; the vacuous branch is `:275`. The hook binds that
  resolver at `.husky/peaks-gate-pipeline.mjs:107` and `:159`.
- **What the resolver reads, measured 2026-10-14**: `src/services/session/session-manager.ts:558` —
  `resolveCallerBoundSession(projectRoot)`, then `readSessionFileCanonical(projectRoot)` →
  `.peaks/_runtime/session.json`. **There is no session override on this path.** `PEAKS_SESSION_ID`
  is read by five CLI commands (`dispatch-commands.ts:87`, `contract-write-command.ts:118`,
  `container-command-shared.ts:91`, `dispatch-dag-preflight.ts:38`, `job-cost-check-command.ts:23`)
  and by **neither** `session-manager.ts` nor the hook — so the leg cannot be pointed at another
  session by configuration. The hypothesis that the env var would serve as the escape hatch was
  **falsified by this grep**, not set aside.
- **Measured symptom**: slice 6 of job `backlog-9x-drain` was committed from session
  `2026-10-14-session-3cb9bc` while the work and all six rid carriers live under
  `2026-10-14-session-2f9323`. The leg printed
  `peaks-gate-pipeline: no rid to verify — session 2026-10-14-session-3cb9bc; 0 rid(s) under
  rd/requests, prd/requests, qa/requests. Nothing was refused.` and exited 0. Under the session
  that produced the work the same leg prints `artifact contract satisfied for 6 rid(s) — session
  2026-10-14-session-2f9323`, as commits 4 and 5 of the same job did. **Both sentences are true;
  only one of them is a check.**
- **Not an oversight — a decision, and the item is about the decision's blind spot.** The leg's own
  header says *"ZERO RIDS IS A PASS, LOUDLY. A session with no rid … passes and names the scope it
  found empty; refusing there would block every commit from the first one, which is how a gate dies
  and gets bypassed."* That rationale is sound for a **fresh** session. The unanticipated case is a
  session whose binding is live, valid and **someone else's** — where zero is not "nothing to check"
  but "checked the wrong place". The leg cannot tell the two apart: both are `carriers.size === 0`.
- **Why it is worse than 9.42.** 9.42 is the same leg being too **broad** — it demands the full
  contract for every rid it can see, so a job's first slice cannot be committed. 9.42's failure is
  loud and blocks. This one is silent and permits, and its closing sentence — *"Nothing was
  refused"* — is exactly what a reader skims as "nothing was wrong".
- **The trigger is the documented resume flow, so it will recur.** `RESUME-SLICE-6.md` says *"reuse
  this id, do not start a new one"* **because** the gates enumerate per bound session, and it names
  the *artifact* consequence. It does not name the *commit* consequence: the same property that makes
  a new session read the slice as never started also makes the commit leg read the session as having
  no slices at all. Whoever resumes the next job from a fresh session hits this, and nothing warns.
- **The verification that did happen, and how it was obtained**: `peaks workflow verify-pipeline
  --rid <rid> --project . --session-id <sid>` → `complete: true`, `violations: 0`, all eight gates
  passed (`rd-request-exists`, `prd-handoff`, `code-review`, `security-review`, `perf-baseline`,
  `qa-request-exists`, `test-cases`, `test-report`). **Passing `--session-id` explicitly is what
  makes it real** — the flag's own help says *"When omitted, no skip-state is consulted"*, and the
  same active-session binding applies to the default. So the pipeline **was** followed; the hook
  simply did not check it.
- **Disposition**: unfiled class, recorded the day it was walked into. Candidate repairs, neither
  attempted: (a) refuse when the bound session's carriers are empty **while** the project holds other
  session directories that carry rids — fail-closed, and it converts today's silent permit into a
  refusal; (b) have the leg read the session the contract's own carriers name, which is a larger
  change than a guard. (a) carries the false-refusal risk the header's rationale warns about, and
  measuring that risk is the first step of any repair rather than an argument against it.

### 9.49 9.48's redirect ships with three findings it recorded rather than fixed — and one of them is the orchestrator's own (measured 2026-10-14)

- **Where**: `.husky/pipeline/session-redirect.mjs` (new, landed as `f9091db3`),
  `.husky/pipeline/contract-verdict.mjs` (297 of its 300-line hooks cap), `.husky/peaks-gate-pipeline.mjs`,
  `tests/unit/hooks/pipeline-contract-gate-redirect.test.ts`.
- **What 9.48's fix is, in one line**: the artifact-contract pre-commit leg now **redirects** to the newest
  sibling session directory that carries rid carriers instead of permitting the commit on an empty bound
  session. Not a refusal — that design was measured and rejected (six of eleven session directories carry
  zero carriers, and refusing would block every docs / chore / memory commit from them).
- **The three findings, all tightening-only** — none can convert a refusal into a pass, which QA verified
  by differential (HEAD's leg replayed against the same inputs, plus 90 randomized real trees; old-refused /
  new-passed = **0** in every run):
  1. **The tie-break belongs to the caller, not the module.** `session-redirect.mjs:97` uses `>=`, so
     last-in-enumeration wins; the header's *"a tie keeps the greater session id … never depends on
     enumeration order"* is true **only because `discoverSessions` sorts by sessionId**
     (`reconcile-service.ts:78`) — this module does not supply it, and the module's own test stub returns raw
     `readdirSync` order, so nothing pins it. Measured by QA, worse than filed: two carrier siblings at an
     identical mtime resolve to `…-0109` fed ascending and `…-0102` fed descending — same tree, different
     target. One-line fix: sort the candidates here, or move the claim out of this module's header.
  2. **An unreadable sibling is dropped silently.** `session-redirect.mjs:83` keeps a candidate only when
     `carriers.size > 0`, so `collectRids`' `failures` are discarded — while the bound scope **refuses** on
     the identical posture. Built by QA: with the newest sibling's `rd/requests` replaced by a file
     (ENOTDIR), the leg verified the **older** session and printed *"the newest of 1 rid-carrying session(s);
     0 NOT verified"* — a whole session dropped and the sentence denies it. **This is 9.48's own shape, one
     layer down**: a silent wrong scope, caused by a silent exclusion rather than by a wrong binding.
  3. **A comment's numbers are request-file counts, not rids — and the error is the ORCHESTRATOR's.**
     `session-redirect.mjs:21` reads *"87 + 47 + 19 + 18 + 14 rids"*; those five figures are **request-file**
     counts from an `ls | wc -l`. The real enumeration is **65 rids (22/18/14/6/4/1)** across 6 rid-carrying
     sessions. The unbounded argument stands; its number overstates ~3×. The RD cited the PRD handoff
     **correctly** — the handoff states *"five carry rid carriers (87, 47, 19, 18, 14)"*, which is where the
     conflation entered, and being sha256-locked it cannot be corrected (**9.13**). This entry is the only
     place that correction can live.
- **Why they were recorded rather than fixed in the same commit**, and this is the reusable part: fixing any
  judged path invalidates the security artifact's sha256 judged-path declaration, which requires re-running
  the audit **and** re-running a verification whose verdict the edit would have invalidated anyway —
  **9.9's shape**. A repair that cannot be verified without re-verifying everything it already verified is
  not a cheap repair. A slice that ships a known non-blocking finding **with its adjudication** is not the
  same thing as a slice that hides one.
- **The residual false-refusal surface, as a number rather than a worry**: of the five carrier-bearing
  sessions, `90f47d` is 14 rids short of its contracts, `062f74` 17, `5ac396` 4; `74bd69` and `2f9323` are
  complete. The newest today (`2f9323`) is complete, so the surface **does not fire today**; it fires only
  when the newest rid-carrying session is one of the incomplete three, and it then refuses naming the
  session and the rid rather than passing silently.
- **Disposition**: three follow-ups, each with a one-line fix, filed here because the commit that shipped
  them recorded them and nothing else would have.
- **All three were then fixed** (rid `2026-10-14-gate-redirect-followups`, `15def424`), together with the
  re-audit the parent entry said the repair would cost. What that slice produced, and what it did **not**
  close — recorded here rather than only in its commit message, because the next reader of *this* entry is
  the one who needs to know whether the three are still open:
  - **F1 was fixed as a construction, not a patch.** The tie-break is now `better()` — a max over the total
    order (mtime, then session id) — so it is order-independent **by construction** rather than by the
    caller's sort. Verified by exhausting the input: all six permutations of three siblings tied at one
    carrier mtime give **one** distinct target, against **three** under the pre-repair module. The
    distinction matters because the two fixes are not equivalent: sorting the entries would have satisfied
    G1 only for as long as the seam's caller kept sorting.
  - **F3's numbers were cut rather than corrected**, and that is the durable part: the rid population
    **moves whenever a request is filed** (65 at QA's measurement, 66 at the RD's, hours apart), so no
    value is permanently reproducible and *any* pinned number would have been the same defect again. A
    number that cannot be reproduced on demand is not a measurement.
  - **The repair's own residuals, each named so they are not lost.** (a) The `unreadable` list is
    `push`-ordered, so a caller that does not sort can reorder the **names** inside `1 unreadable (…)` —
    cosmetic: no target and no exit-code movement. (b) Arms 12 and 13 of the redirect test file assert
    **rendered text**, never `findRedirectScope`'s return value, so an implementation emitting identical
    words from the caller would pass them; the RD flagged 13 and QA found 12 is identical in kind. Closing
    it needs the injectable seam's return asserted directly. (c) `pipeline-contract-gate.test.ts` is **533
    lines against the 500 `tests/**` cap and unchanged** — that is **9.4**'s already-ruled documentary cap,
    not a new instance.
  - **One finding was raised and deliberately NOT sent back.** The auditor broke the module on the posture
    *no readable sibling + at least one unreadable one*, where the leg prints *"no rid to verify … Nothing
    was refused"* while the module's own comment calls that sibling count UNKNOWN. QA reproduced it
    verbatim and adjudicated it **weaker than the module's knowledge, not false**, because the printed line
    narrows its own claim in the same sentence — *"no **readable** sibling carries a request; 1 unreadable
    (…)"* — so no reader sees the headline without the disclosure. **The condition that flips it is worth
    keeping**: drop the word "readable", or move the disclosure off that line, and the sentence becomes
    false. QA also priced the repair the auditor did not: arm 13's `toContain('no rid to verify')` pins
    that exact wording, so "fixing" the sentence is not the cheap change it looks like.

### 9.50 CI went red on `main` for five pushes because 125 commits had never been pushed — both causes fixed in the tree, **AC-6 CLOSED 2026-10-19 — the macOS job is green** (measured 2026-10-14, second cause 2026-10-15)

- **How it was found**: while releasing 4.1.5, and **not** by the pre-flight checklist, whose first item is "CI is green on the latest `main` push". `origin/main` was **125 commits** behind the local tree, so CI had never seen any of that work. The first push turned `ci` red on `main` for five consecutive runs (`2e8c8b6a`, `f50210ef`, `889eb709`, `15def424`, `c8dd42f0`), and the last green was `b3468ac5`. **Local green and CI red held at the same time**, because they are different SETS of checks: the format ratchet runs only on push, `tests/integration/**` is outside the default vitest config, and CI additionally runs `npx vitest` with `TZ: UTC` after its own build and ratchet jobs.
- **Both causes were in `vitest + build`, on all three platforms — and they were two, not one.**
- **Cause 1, FIXED (`bbffa584`)** — `tests/unit/cli/commands/request-init-session-resolution.test.ts`. Two of its seven arms failed on every platform with `expect(envelope.ok).toBe(true)` receiving `false`. The failing arms are the **success**-path arms; the four that pass are refusal arms, and they return early inside `resolveInitSessionId`, so the tests that get further are the ones that break. Past that point: `resolveInitCallerId` (`request-init-command.ts:152`) → `resolveCallerId` (`resolve-caller-id.ts:118`), whose chain is `--caller-id` → `PEAKS_CALLER_ID` → IDE adapter. With neither supplied it reaches the claude-code adapter, which reads `PEAKS_CALLER_ID` then `CLAUDE_CODE_SESSION_ID` and throws `PEAKS_CALLER_NOT_RESOLVED` when both are absent → `CallerIdError(EX_USAGE)` → `CALLER_ID_INVALID`, exit 64. **A developer machine inside Claude Code has `CLAUDE_CODE_SESSION_ID`; CI does not.** The product is not wrong — requiring a caller id is the D1–D5 contract and no fallback was added. The test now supplies one in the shared `runInit` helper. Reproduced locally with `env -u CLAUDE_CODE_SESSION_ID -u PEAKS_CALLER_ID pnpm exec vitest run <file>`: **2 failed | 5 passed before, 7 passed after**, and still 7 passed with the signal present. Windows and ubuntu went green.
- **Cause 2, FIXED (rid `2026-10-15-macos-ledger-reaper`, measured 2026-10-15 — the `macos-latest` job on the closing push is the remaining gate, AC-6).** `tests/unit/services/dispatch/ledger-reaper.test.ts`, **4 scenarios**, failing with `expected 'queued' to be 'no-execution'` and `expected [ Array(1) ] to deeply equal []`. Measured on both sides: it failed **before** the caller-id fix as well, so it is **pre-existing and independent** — macOS had two failing files and now has one. `windows-latest` and `ubuntu-latest` both pass it, and it is **not** a member of §7.1's load-flake family. **The cause is a path ALIAS, not a timing one — and the timing reading is RETRACTED, kept here only so it cannot be re-inherited.** The shape was first written up as *"a timing/scheduling difference in the reaper"*; that is **REFUTED**. The reaper runs, on every row, on every platform, and reaches a decision — what differed was the path **spelling** it judged. `assertSafeDispatchRecordPath` (`src/services/security/safe-settings-path.ts`) compared `relative(resolve(projectRoot, '.peaks', '_sub_agents'), recordPath)` on the two **raw** strings, while `writeInitialDispatchRecord` keys the index and returns the path under the guard's own canonicalized spelling (`/private/var/...`), leaving `projectRoot` on the caller's (`/var/...`). The two share no leading segment, `relative()` walks to the project root, and the guard refuses a legitimate record: on macOS for free, because `os.tmpdir()` hands out `/var/...` while the kernel resolves that tree to `/private/var/...`, and on this Windows host with one elevation-free `symlinkSync(real, alias, 'junction')` — the alias is the input, not a macOS kernel behaviour. **The row is DROPPED, not left present.** `readStatusGuarded` maps the throw to `UNUSABLE_ROW`, `decideRow` maps that sentinel to `'drop'`, and `dropRow` unregisters the row with a terminal status — deleting a live dispatch's row while **never touching its record**, which is why the record still read `queued`. The deletion is what produces the second assertion shape: a `reaped` array of **length 1** where the test demands 0. **The fix** canonicalizes both sides of that one comparison through the in-tree `stablePath` (`src/shared/path-utils.ts:76-94`), so the guard judges the directory rather than how the caller spelled it. `stablePath` is **not** "the primitive `projectRootCompareKey` is built from" (**corrected in repair round 3** — code review F1): that key is built from `stableRealPath` (`src/shared/path-utils.ts:72`, `:135-148`), a **sibling** with different behaviour — `stablePath` walks up to the deepest existing ancestor and re-appends the missing segments (exactly what a not-yet-created record path needs), while `stableRealPath` does not walk up and `projectRootCompareKey` adds separator folding and Windows-only case folding on top. The decision survives; only the justification was wrong. The `queued` state is §9.5's. **Repair round 1 (measured 2026-10-15) corrected two claims this paragraph made.** (1) _The widening is **not** alias-tolerance alone._ Five outcome deltas are declared in the RD artifact: a lexically-outside path that resolves **into** the ledger is now ADMITTED, and an in-repo `<sid>`, `.peaks` or `_sub_agents` symlink — and, QA-measured in repair round 2, a record **leaf** that is a file symlink pointing out of the project — is now REFUSED; refusal classes this paragraph never weighed. The `_sub_agents` variant was **undeclared until repair round 3** (security's finding): measured on both sides there, `_sub_agents` → an in-repo sibling was **ADMITTED** at HEAD (returning `<root>/shadow2/<sid>/x.json`) and is **REFUSED** after, which is what makes the delta set **five**, not four. Tolerating the `.peaks` alias was measured and rejected — **but on the corrected reason (repair round 2)**. The earlier wording here claimed *"the only way to tolerate it is to resolve both sides"*; that **is false**, and QA refuted it by building the narrow variant (`alt-narrow`) that resolves *only* the `.peaks` component, which **admits the in-repo `.peaks` alias while still refusing a `_sub_agents` link pointing outside the project**. The measured reason the refusal is still kept: **every _simple_ tolerance leaks somewhere** — `alt-narrow` leaks a `.peaks`-to-outside alias, and the wide variant admits a record path whose `_sub_agents` link points **outside the project** — so the leak-free variant needs the additional *"the ledger still resolves inside the project root"* check. Keeping the refusal is therefore **conservative, not a hole**, and the refusal itself is deliberate. (2) _"Each refusal is pinned in the same file" was not true as written._ One of the three `..` refusal arms was a **vacuous control** — its row key normalized inside the ledger and did not name the file it asserted on, so it stayed GREEN under every mutation that disabled the check it claimed to pin (QA's, reproduced). It is replaced by two arms, and the raw `..` pre-check now goes RED under its own mutation. A refusal arm that survives the removal of the refusal it names is not a control.
- **The class, searched and bounded, because the second instance matters more than the first.** Only two `tests/unit` files invoke a caller-id-resolving command; this one now supplies the id, and `tests/unit/cli/workflow-init-session-binding.test.ts` already did via `withEnv('PEAKS_CALLER_ID','ci-runner')`. Measured rather than read: **28 caller-id-mentioning unit files (296 tests) and `pnpm test:e2e` (16 tests) all exit 0** under the scrubbed environment. **But the shape does exist in `tests/integration/**`** — CI-only spawners pass no caller id, e.g. `tests/integration/workflow/ac8-empirical.test.ts` — and it is **masked twice**: a job-wide `PEAKS_CALLER_ID: ci-runner` at `ci.yml:390`, and locally the machine's `CLAUDE_CODE_SESSION_ID`. `ci.yml:381-394` **already documents this exact failure mode**; the main `Test` step (`ci.yml:160-166`) carries only `TZ: UTC`, which is why `tests/unit` is the exposed population and the integration mitigation never reached it. That half was **not executed** (integration is excluded from the default config) and is a static finding.
- **The reusable rule, sedimented to `.peaks/memory/local-only-commits-hide-ci-only-gates.md`**: any gate that runs only on push has a coverage inversely proportional to how often you push. **125 commits unpushed is 125 commits unmeasured.** Check CI before releasing, not after.
- **Disposition**: cause 1 fixed and verified on two platforms; cause 2 fixed in `src/` with the RED→GREEN evidence attached (the `macos-latest` job is the remaining gate); the integration-shaped class recorded but not acted on.
- **AC-6 CLOSED 2026-10-19 — the macOS gate is green.** CI run `39258473501` (head `858f8cf5`, the 4.1.9 release commit) reports `vitest + build (macos-latest, 24.x)` **success**, as do the intervening runs since the ledger-reaper fix. The remaining gate this entry named is satisfied; nothing else in the entry is claimed closed.

### 9.A Recorded, not fixed — the session's accepted risks, smaller items, and open U-questions

Carried rather than re-litigated. Each was **named** by the session, which is the standard this file holds;
none is claimed closed.

| #       | Item                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Where                                                    | Disposition / why left                                                                                                                                                 |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **U-A** | Should the per-task prose trace be **tracked**? Today it is gitignored; tracking it makes gate 2 end-to-end verifiable, at the cost of a permanently growing run-trace in the repository.                                                                                                                                                                                                                                                                                                                                                          | `.peaks/_runtime/<sid>/…`                                | **Design decision for the user.** A and B are the two coherent options; the cost of B is stated, not hidden.                                                           |
| **U-B** | Is `>=10` the final value? Rule-of-three puts the failure-rate upper bound at **≈26 %**; dropping to `>=6` gives **≈39 %**.                                                                                                                                                                                                                                                                                                                                                                                                                        | `src/services/race/gate2-policy.ts`                      | **Decision for the user**, with the trade named. Neither bound is tight on today's sample.                                                                             |
| **U-C** | Who has the authority to set `missedRiskSurface`? It needs after-the-fact review, and **no such procedure exists today**.                                                                                                                                                                                                                                                                                                                                                                                                                          | pilot gate-2 policy                                      | Open — a role/process question, not a code change.                                                                                                                     |
| **U-E** | `8c1f5247` (exit-2 coverage, user-named fast lane) has **no §7.2 record** ⇒ the recording requirement **missed one case**, and `taskCount` is therefore **4, not 5**.                                                                                                                                                                                                                                                                                                                                                                              | `.peaks/race/pilot-gate.json`                            | **Deliberately not back-filled** — there is not enough evidence to author the row. Recorded as a gap in the record, not papered over.                                  |
| —       | `pilot-gate.json`'s rows carry **no provenance credential**: 10 forged `src/` landed rows + 1 escalated ⇒ `pass`.                                                                                                                                                                                                                                                                                                                                                                                                                                  | `.peaks/race/pilot-gate.json`                            | **Accepted, declared in three places** (the file's own note, the guard file's header, the PRD). The compensating control is human review on tracked-change boundaries. |
| —       | The slice's own **D1**: the prose lane table and the marker line had **no binding** — editing the sentence while leaving the marker made `tests/unit/skills/` **105 tests green, exit 0**, i.e. one prose edit could flip a whole lane with zero evidence. Root cause: the PRD kept a prose table **and** pinned only the marker — two sources of truth, one pinned.                                                                                                                                                                               | `skills/peaks-audit/SKILL.md`                            | Fixed by repair round 1; **kept here** because it is the instance that motivates 9.1's carrier argument.                                                               |
| —       | The slice's own **D2**: the guard's **parse leg had no mutation control** — stubbing `parseRaceLanePhase` to always return `name-only` while flipping the real marker left **6/6 green**.                                                                                                                                                                                                                                                                                                                                                          | `tests/unit/skills/race-lane-phase-gate.test.ts`         | Fixed in repair round 1; the _shape_ is 9.15's rule.                                                                                                                   |
| —       | **`_register.ts` eagerly imports every command module**, so the 6 modules added by gate-2 are loaded on **every `peaks` invocation** (tsx transpile ≈105 ms against a full registration graph of ≈2129 ms, ≈5 %, under the +10 % alert band; the cost disappears in compiled output).                                                                                                                                                                                                                                                              | `src/cli/commands/_register.ts`                          | Recorded, not changed. Worth knowing before adding more command modules.                                                                                               |
| —       | The artifact-contract pre-commit leg **passes `MUT_REPORT`** (9.2), so that leg is **not complete enforcement** — and forging the file is forbidden rather than done.                                                                                                                                                                                                                                                                                                                                                                              | `.husky/peaks-gate-pipeline.mjs`                         | Recorded explicitly by the session so no later reader mistakes the leg for total coverage.                                                                             |
| —       | `THIRD_PARTY_REVIEW` **self-skips**; `verifyPipeline` **rescans every session directory per rid** (pre-existing design); the exemption token `PEAKS_SKIP_PIPELINE_VERIFY=1` can live **outside git history**, so it is not auditable (a commit-subject token would need a `commit-msg` hook).                                                                                                                                                                                                                                                      | `.husky/pipeline/contract-verdict.mjs`, `verifyPipeline` | Recorded, not fixed — each is either by design or a separate slice.                                                                                                    |
| —       | `isUnsafePathInput` does not reject whitespace/control characters — **"no reachable escalation found" was FALSE by 2026-10-13; this row is superseded by 9.28**, where 9.22's fix made it reachable and reproduced a forged line in a refusal. Kept here because the stale reading is the lesson; `policyVersion` is **reported but not validated**; 4 new test files do not satisfy the repository's **strict AST BDD reader** — and a measured baseline shows **392 / 446** existing test files do not either, so it is not this slice's defect. | `src/services/…`, `tests/unit/…`                         | Recorded, not changed; the baseline measurement is why the last one is not treated as debt.                                                                            |

### 9.B Repairs that landed — carried so the _corrections_ are not lost

These are fixed. They are here because each fixed something this file previously got **wrong**, or because
the fix's own measurement is the reusable part. Commits are as recorded by the session.

| Item                                                            | What was wrong                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Landed                                                                                                                                                                                                                                                                                                                                                                         |
| --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **The ESM `require()` pattern** (S-2)                           | `require('node:fs')` inside a `"type": "module"` package throws `require is not defined`. Delivery doc §2.15 recorded **one** site (`src/services/loop/monotonic-runner.ts:153` _(pre-fix position)_); a full sweep found **16 sites across 14 files** (`src/` 13 + `scripts/` 1), the other three audit-CLI sites being `security-audit-service.ts:391`, `perf-audit-service.ts:393` and `perf-audit-commands.ts:63` _(all three pre-fix positions)_ — those three wrote a `.tmp` and then threw at the rename, leaving a `.tmp` and no `.md`. **Re-measured 2026-10-13: `grep -n "require("` at all four paths now returns nothing**, because this repair is what removed them — the anchors record where the defect _was_. | **Fixed** — 16 → 0, plus a **dynamic-discovery** guard (target zero, not a ratchet). 4 `eslint-disable`s and 5 lazy-require justification comments were deleted as **falsified by the change** — 2 of the reasons were themselves wrong. **§2.15 was a pattern, not an isolate.**                                                                                              |
| **The gate and final-review disagreed on paths** (S-5)          | `src/services/final-review/final-review-evidence-sources.ts` pointed `rd-code-review` at `rd/code-review.md` and `rd-security-review` at `rd/security-review.md`, while the writers used `rd/code-review-<rid>.md` and `audit/security-<rid>.md`. The transition gate had already moved to rid-scoped + legacy fallback, **and said why in a comment** — so the gate accepted paths the consumer never read.                                                                                                                                                                                                                                                                                                                  | **Fixed** using the file's own existing `legacySegments` mechanism. This is the **real root cause of §2.14**, of which the delivery doc had recorded only half.                                                                                                                                                                                                                |
| **The staged/worktree divergence** (S-16)                       | `git commit` commits the **index**, and nothing warned when index ≠ worktree. Measured: a repair round's edits were **not re-staged**, so the staged guard was the **pre-repair, weaker** version (22 cases / 16004 B, without `SHIM_REQUIRE_OBJECTS`) while the worktree held 28 cases / 24168 B — committing would have shipped the weak guard, and the worktree **and the reviewer** both looked green. Found by QA.                                                                                                                                                                                                                                                                                                       | **Fixed** — `.husky/peaks-gate-staged-parity.mjs` refuses staged ≠ worktree **through git's filters** (`git hash-object --stdin-paths`), not raw bytes. It caught a real divergence on the spot: `.peaks/lint/gate-baseline.json` byte-identical at 237823 B on both sides but **different hashes** — which the hand-rolled `wc -c` loop would have called equal.              |
| **The flake family is six, not five** (S-19)                    | §7.1's correction landed the family at six; the session's **memory** still said five, and the sixth member is `tests/unit/standards/no-mcp-source-import.test.ts`, which fails by **ENOENT** (a concurrent test deletes `tests/fixtures/bdd-reporter-tmp/`) rather than by timeout — so the timeout-based discriminator misses it.                                                                                                                                                                                                                                                                                                                                                                                            | **Corrected** in §7.1 and in the assistant's own cross-session auto-memory (which lives **outside this repository** — it is **not** a `.peaks/memory/` file; verified 2026-10-13 that `.peaks/memory/full-suite-load-flakes.md` does **not** exist, so this row previously cited a path that was never there). The general discriminator is **"does it pass when run alone"**. |
| **The three counts in §2.12** (U-F)                             | `.peaks/race/pilot-gate.json` holds **5** task rows, not 4 (re-measured 2026-10-13: `tasks: 5`); "only 1 of 4 pressed the core capability" is **3** under the reproducible definition; and the "1" descends from a task set that is not the seeded one, so its provenance is **unrecoverable**.                                                                                                                                                                                                                                                                                                                                                                                                                               | **Corrected** in the delivery doc and carried into 7.12.                                                                                                                                                                                                                                                                                                                       |
| **`skills/peaks-final-review/SKILL.md`'s two false statements** | `--session-id` was documented as having a default when it is **required** — and the error code cited was **`MISSING_REQUIRED_OPTION`**, copied between documents, where the code returns **`MISSING_REQUIRED_FLAG`**. Separately, "the real provider is unreachable" was **false** (measured reachable).                                                                                                                                                                                                                                                                                                                                                                                                                      | **Corrected** — the error code was wrong in two documents because nobody read the code.                                                                                                                                                                                                                                                                                        |
| **`bdd-test-style-verifier`'s arity assumption**                | `getCallbackBlock` read `arguments[1]` unconditionally, so `it(name, { timeout }, fn)` was misjudged.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | **Fixed** — the callback is now located as the last arrow / function-expression. Corpus: **451 files / 64 ok / 230 + 157** (58 ok before); **26 files changed verdict — 4 to green, and 22 exposing real violations the misjudgement had masked**.                                                                                                                             |
| **The format ratchet bites only in CI**                         | Two commits in that session (`4a5d74b4`, and a later new file) shipped **unformatted**, so they were **red in CI's `format-check` job while green locally** — the ratchet is CI-only.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Both repaired; the **class** is 9.11.                                                                                                                                                                                                                                                                                                                                          |
