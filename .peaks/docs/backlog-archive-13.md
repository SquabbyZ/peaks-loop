## 10. Drained from the 2026-10-15 session — a host that cannot loop back, three escapes closed, and four gate frictions one small slice walked into (2026-10-15)

The session's slice was `rid 2026-10-15-macos-ledger-reaper` (§9.50 cause 2). **It is a small slice — twelve lines of production logic — and it is the reason the items below exist: the friction is proportional to the process, not to the diff.** Recorded here so the next reader inherits the diagnosis rather than re-deriving it.

**Heading discipline (§9.40 applies to this section too).** Every disposition below is the one actually reached on 2026-10-15. Nothing here is marked closed that was not closed.

### 10.1 The seven `web` test files that fail on this host fail because **the host's loopback TCP is broken** — not load, not a stale `dist`, not the product (found and diagnosed 2026-10-15; **environmental, not a repository defect — recorded so it cannot be re-inherited as a load flake**)

- **The measurement.** `pnpm test:unit` on this host gives `7 failed | 476 passed (483)` / `29 failed | 5162 passed | 3 skipped (5194)`, 878 s. All seven failing files are the web daemon: `services/web/web-daemon-race.test.ts`, `web-daemon-service`, `web-daemon-health-oracle`, `web-daemon-browser-teardown`, `web-status-report`, `cli/commands/web-commands`, `web-lifecycle-commands`.
- **The two readings that are WRONG, both of which were tried first.** (a) *Load.* The project's own discriminator is "does it pass alone?" — and these **fail alone too**, so "flake" is refuted. (b) *A stale `dist/`* — CI runs `npm run build` before `npx vitest run` and this host does not, which is a real difference; it is refuted because `web-daemon-service.test.ts` **imports the source directly** (`../../../../src/services/web/…`) and drives a real `node:http` server — no `dist/`, no spawned CLI. `grep -rlE 'bin/peaks|dist/cli|src/cli/index' tests/unit/services/web/` returns **nothing**.
- **The actual cause.** The failures are `TypeError: fetch failed` → `connect ETIMEDOUT 127.0.0.1:<port>`. Both sides use the **literal** `127.0.0.1`, so it is not an IPv4/IPv6 mismatch (`localhost` *does* resolve to `::1` first on this host, but nothing in the failing path uses it). Minimal reproduction, **no peaks-loop code involved**:
  ```bash
  node -e 'const http=require("node:http");const s=http.createServer((q,r)=>r.end("ok"));
  s.listen(0,"127.0.0.1",async()=>{const p=s.address().port;
  try{await fetch("http://127.0.0.1:"+p+"/");console.log("OK");}
  catch(e){console.log("FAIL",(e.cause&&e.cause.code)||e.message);}s.close();});'
  # -> FAIL ETIMEDOUT
  ```
  It is **system-wide, not Node-specific**: PowerShell's `TcpClient.Connect("127.0.0.1", …)` fails identically at the full 21 s timeout. And `ping 127.0.0.1` returns **"General failure" / 100 % loss** — which does not happen on a healthy Windows stack — while the route table is correct (`127.0.0.0/8 → On-link 127.0.0.1`) and `netsh winsock show catalog` holds **no third-party LSP**.
- **The conclusion CI already provides.** `vitest + build (windows-latest, 24.x)` is **green** on the tip. The same files pass on a fresh runner, so this is the host and not the tree. **Do not open a repair slice for these seven files on the strength of a local red.**
- **The environmental suspect, named so the next session does not re-scan for it.** 腾讯电脑管家 (Tencent PC Manager): `QQPCRTP` (real-time protection) is running, and **every** loaded non-Microsoft kernel driver is its own (`QMUdisk`, `QQSysMonX64`, `TSSysKit`, `TcHardWare`). An `AstarVPN` adapter exists but its **driver is not loaded** — a leftover, not the cause. `QQPCRTP` reports **`CanStop: False`** (self-protected) and an agent session is **not elevated**, so this is not fixable from inside a session: it needs the user to exit 电脑管家 from its tray UI and/or disable its 网络防护 module, with Defender's 网络保护 as the fallback suspect.
- **Why it is a backlog item and not a note to self.** The pre-push gate runs `pnpm test:changed`, and `scripts/test-changed-classify.mjs` treats `/^\.peaks\//` as a `FULL_FALLBACK_TRIGGER` (10.7). So **on this host, any diff touching `.peaks/**` or `docs/**` cannot be pushed at all** — the gate runs the whole unit suite, which contains these seven files. A reader who does not know 10.1 will read that red as a code signal.

### 10.2 The guard repair **closed three pre-existing path escapes**, one of which HEAD admitted — the delta is not pure widening (measured 2026-10-15 by the independent security audit; **recorded here because §9.50 states the refusals without stating that they are closes**)

The security role ran the HEAD guard and the shipped guard side by side over ~28 shapes. Three shapes were **ADMITTED at HEAD and are REFUSED now**:

| shape | HEAD | after |
| --- | --- | --- |
| a `_sub_agents` link pointing outside the project, **with the session dir not yet created** | **ADMIT** (a path resolving outside the ledger) | REFUSE |
| an in-repo sibling junction for `<sid>` | ADMIT | REFUSE |
| an **existing leaf file-symlink** pointing out of the project | ADMIT | REFUSE |

The first is a genuine escape, not a spelling difference: at HEAD the guard's canonicalizing fallback branch could admit a path that resolves outside `.peaks/_sub_agents/`, and it is closed only because the comparison now runs on canonical spellings on **both** sides. **§9.50 records the five outcome deltas but frames them as refusals; this row exists so a reader does not read "five deltas" as "the fix is wider than the bug and bought nothing."** Measured widening is bounded to the intended alias tolerance plus one declared "lexically outside, resolves in" case; no shape admitted after the fix resolves outside `<root>/.peaks/_sub_agents`.

### 10.3 Two prerequisites share the path `qa/test-cases/<rid>.md` with different requirements, and the refusal reports an **existing** file as *missing* (found 2026-10-15; **FIXED 2026-10-19 — rid `rid-prereq-unmet-discriminator`, uncommitted at the time of writing**)

`TEST_CASES` requires `mustContain: ['## Test cases']`. `UNIT_TESTS` — at the **same** `relativePath` — additionally requires `mustContainAny: ['test(', 'it(']` (`src/services/artifacts/artifact-prerequisites.ts`). A test-case artifact that satisfies the first and not the second produces:

> `PREREQUISITES_MISSING: Cannot transition rd to qa-handoff: 1 required artifact missing`

for a file that **exists and satisfies one of the two entries at its path**. The message names a path, not the unsatisfied requirement, so the producer is told a file is absent when it is present. Under `mustContainAny: ['test(', 'it(']` the honest way through is to **name the test arms as `it('…')`** — which is legitimate content for a test-case artifact, but it is also the "pass by mentioning" idiom the field's own contract comment says it exists to prevent. Worth a ruling: split the two entries onto distinct paths, or make the refusal name the unmet `mustContain`/`mustContainAny`.

**FIXED 2026-10-19 (rid `rid-prereq-unmet-discriminator`).** The prose half had already changed
before this slice — the refusal says "N unmet requirement(s)" and the CLI says
`Satisfy <path>: <description>` — but the machine-readable shape still called a present file `missing`.
Each entry now carries `kind: 'absent' | 'body'`, and the message splits the counts
(`1 missing artifact`, `1 present but invalid`, or both). Measured: heading-only → 1 `body`;
neither marker → 2 entries, same path, **distinct** requirements (heading vs idiom); both → `[]`.
`UNIT_TESTS.mustContain` was **kept** because `TEST_CASES` does not own that path at
`rd:qa-handoff`; splitting the two paths was rejected as a producer-contract change. Mutation controls
(force-all-absent, absent→body, builder absent=0) each red 2 of the 11 arms. `PREREQUISITES_MISSING`,
`path`, `description` and `--allow-incomplete` are unchanged. The baseline was regenerated after
staging the new test (`measuredFiles` 752 → 754, no ceiling rose).

### 10.4 `qa/.initiated` is only produced by `peaks request init --role qa`, which **refuses when the request artifact already exists** — so a QA role that writes its artifact first has no in-order way to create the marker (found 2026-10-15; **FIXED 2026-10-19 — rid `rid-qa-initiated-marker`**)

`request-artifact-service.ts` writes the marker as a side effect of `role === 'qa'`. `request init` then refuses with `REQUEST_INIT_FAILED: A request artifact with id "…" already exists in …/qa/requests. Remove it before re-running`. Any workflow in which the QA role writes `qa/requests/<rid>.md` before `request init --role qa` runs is therefore stuck, and the only ways out are dishonest (delete a real artifact) or unrecorded (hand-create the marker — what this session did). **This is §9.44's class: a carrier can reach a slot there is no in-order way out of.** A `peaks request mark-qa-initiated` verb, or making the marker idempotent rather than init-coupled, would close it.

**FIXED 2026-10-19 (rid `rid-qa-initiated-marker`).** A new
`peaks request mark-qa-initiated <request-id>` verb resolves the QA artifact, then creates
`.peaks/_runtime/<sid>/qa/.initiated` with a single `O_EXCL` write. It is idempotent (`created: false`
on a repeat, existing bytes preserved), never writes under `qa/requests/`, and an absent artifact is
`QA_ARTIFACT_MISSING` naming `request init`. `createRequestArtifact` delegates its success-path marker
write to the same service. Measured: artifact present + marker absent → `request init` still refuses,
the new verb succeeds, the artifact's sha256 is byte-identical, and `checkPrerequisites` no longer
reports the marker; two concurrent processes yield exactly one `created: true`.

### 10.5 A `- state:` line that is **absent**, or that carries a **parenthetical**, fails the transition closed — two instances in one slice, both machine-read fields holding human prose (found 2026-10-15; **FIXED 2026-10-19 — parenthetical half by `rid-type-state-lint-validation`, absent half by `rid-lint-absent-state`**)

The RD artifact held `- state: implemented (see the AC-by-AC verdict for the two rows this role cannot close)` → `STATE_ORDER_UNREADABLE`. The QA artifact held **no `- state:` line at all** → `STATE_ORDER_UNREADABLE` for a different reason. The gate fails closed and says so (that part is right), but the producer cannot know: nothing validates the field when the artifact is written, and the state machines define different vocabularies per role (`qa` accepts `draft | running | verdict-issued | blocked`; passing `handed-off` to `--role qa` gives `UNHANDLED_ERROR`, which is a crash rather than a refusal). **Same class as §9.10** — a required artifact blocked by its own spelling — with the addition that *absence* is now a second way in. A `peaks request lint` leg over `- state:` per role would catch both at author time. **2026-10-19:** that leg now exists (`rid-type-state-lint-validation`, §14.6) and catches the **parenthetical** half; the **absent** half is still not flagged, so this item remains open on that axis. The crash on an unknown role state (`UNHANDLED_ERROR`) is unchanged.

**ABSENT HALF FIXED 2026-10-19 (rid `rid-lint-absent-state`).** `lintRequestArtifact` now reports one error when no `- state:` line is present, naming the role's allowed states; it uses the reader's own `locateArtifactState`, so the lint and the transition's fail-closed `STATE_ORDER_UNREADABLE` agree. A valid value passes and a malformed value still yields one error. A scan of 37 session request artifacts found none without a state line. The transition, the state machine and the reader's `unknown` behavior are unchanged.

### 10.6 The `--judged` content-hash binding invalidates an audit on **any** later edit, including a comment — and no artifact states where the loop terminates (found 2026-10-15; **recorded as a discipline, not a defect**)

`security-audit run --judged <paths…>` records each path's content hash and the `rd:qa-handoff` gate re-hashes and refuses a stale binding. This is **correct and load-bearing** — it is what §9.9 asked for. Its consequence is that a **comment-only** edit to `src/services/security/safe-settings-path.ts` (verified comment-only by three independent methods, `sha256` unchanged in code) invalidated the audit and required a re-run, which produced a new finding, which required an edit, which invalidated the audit again. The slice spent **two** full security audits on comment text. **The termination condition is a decision, not a rule:** freeze `src/` first, run the audit **last**, and record its remaining findings as accepted residuals. Nothing in the CLI or the SKILL.md says this, and a session that does not work it out will loop. Worth stating in `skills/bee/peaks-security-audit/SKILL.md`.

### 10.7 A `.peaks/**` or `docs/**` change makes the push gate run the **full** unit suite, so a docs-only slice pays for the whole suite — and on this host it cannot be paid at all (found 2026-10-15; **open, by design — the cost is now measured**)

`.husky/pre-push` leg 3 is `pnpm test:changed -- origin/main`; `scripts/test-changed-classify.mjs` lists `/^\.peaks\//` in `FULL_FALLBACK_TRIGGERS` with `FULL_FALLBACK_EXEMPT` holding only `.peaks/lint/gate-baseline.json`. The header documents the choice. The measured consequence this session: **the AC-8 requirement to update §9.50 is itself what made the slice unpushable from this host**, because §9.50 lives under `.peaks/`. The two effects compose with 10.1 — the fallback runs the suite, and seven of that suite's files fail here for an environmental reason. Neither half is wrong; together they mean **a documentation fix carries the cost of a full test run**, which is the opposite of the proportionality the rest of the gate design aims at.

### 10.8 The slice produced **five** "claim stronger than measurement" defects, and one of them was introduced by the round whose job was to fix that class (measured 2026-10-15; **recorded so the class is not read as closed**)

Three independent reviewers (code review, security, karpathy) each found a **different** instance inside the same file's comments: `stablePath` named as the primitive `projectRootCompareKey` is built from (it is `stableRealPath` — wrong in the `src/` comment **and** in this file, §9.50); a new comment claiming the alias tolerance "is the canonical comparison above" (true for the main comparison, false for the fallback branch); and a `canonicalSpelling` docstring asserting the swallow "is fail-closed (a one-sided throw can only shrink the admitted set)" — **falsified by measurement: a throw GROWS the admitted set for the recordPath call.** Plus a §9.50 heading reading *"both causes fixed"* while AC-6 was open, which is §9.40 exactly. The fifth: the RD's claim that at HEAD the writer "could have written **through** the leaf link" is unsupported — every record write is `writeAtomic` (tmp + `renameSync`), and `rename` replaces the link rather than writing through it.

**The instance that matters is the third.** It was written by repair round 3, whose brief was to correct claims stronger than measurement — and it was caught by the next independent reader. §9.40 named this class; naming it did not prevent its recurrence inside the same file, three times, in one slice. The reusable reading is not "prose drifts" but **"a comment asserting a property is a claim, and a claim needs the same measurement a behaviour does."**

### 10.A Recorded, not fixed — this session's accepted residues

| # | Item | Where | Disposition |
| --- | --- | --- | --- |
| — | The guard's **fallback branch** still compares raw spellings, so the alias defect survives there (fail-closed; unreachable through either caller today). The security role's named one-liner `fallback = canonicalSpelling(projectRoot)` was **measured and rejected**: it refuses the writer's first write for a session under an alias — the macOS CI shape this slice exists to fix — and the root-only reading doubles the path elsewhere. Only the symmetric form is correct, and it is an unmotivated admission widening. | `src/services/security/safe-settings-path.ts` | **Accepted residual.** Ships as-is, with the branch described accurately in the comment. |
| — | The reaper **discards the guard's return value** and then reads and finalizes the **raw** path, so the checked path and the used path can differ (narrow: needs a concurrent ledger-dir swap). | `src/services/dispatch/ledger-reaper.ts:110` | **Accepted residual** (security's worst remaining finding, LOW). |
| — | `:90` uses `rel.startsWith('..')` where `:124`/`:134` correctly use `rel.startsWith('..' + sep)`, so a sibling named `..foo` false-positives. Pre-existing; it is the line whose operands this diff rewrote. | `src/services/security/safe-settings-path.ts` | **Recorded, not fixed** — outside this slice's request (Karpathy §3). |
| — | The test file is at **494** of a **500**-line cap. The arms added are 18–19 lines each, so the **next arm lands near 513 and the ratchet refuses it**. | `tests/unit/services/dispatch/ledger-reaper.test.ts` | **Recorded** — this slice has spent the file's remaining budget; a further arm here needs a compensating trim. |
| — | `.peaks/docs/backlog.md` fails `prettier --check` **at HEAD too** (178 lines, `*x*` → `_x_`), so it is not any session's regression. It is outside the format ratchet's globs (`src`, `tests`, `packages`, `scripts`), which is why nothing has bitten. | `.peaks/docs/backlog.md` | **Recorded, deliberately not `--write`** — a `prettier --write` would fold 178 unrelated lines into the next slice's diff. |
