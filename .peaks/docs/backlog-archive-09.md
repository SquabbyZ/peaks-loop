## 2.20 `repo-citation-integrity` strips `:NN`, so a line-anchored citation can be wrong and green (found 2026-10-01, C wave 5)

The guard resolves the file and the symbol, then discards the line number before comparing. So a
claim of the form "`X.ts:330` is `isTestFile`" passes whenever `X.ts` exists and mentions
`isTestFile` anywhere — and it passed while the cited line was already wrong (the symbol sat at
361, measured by the wave-5 planning pass).

C wave 5 then moved `isTestFile` into a new sibling
(`src/services/slice/cross-pass-edge-static-scan-support.ts:132`), which is the sharper case: the
citation now names a file that no longer contains the symbol at all, and the check that is supposed
to catch dangling references still reports 33/33. Existence is not accuracy.

Not fixed here. A real fix has to decide what the guard is for — either it asserts the line, in
which case every line-anchored claim in `.peaks/docs` needs re-measuring and the guard needs a
positive control that a moved line turns it red (the `vitest-worker-cap.test.ts` shape: strip the
cap → the guard goes red), or it asserts existence only, in which case the docs must stop writing
`:NN` as if it were checked, because a reader will trust a precision the guard does not provide.
C wave 5's record is written with both the old and the new locations for exactly that reason.

### 2.21 `EXEC_TIMEOUT_MS` is 5 hours, not 5 minutes — a hung cron task is never reaped (found 2026-10-01) — **RESOLVED 2026-10-01 (rid `2026-10-01-cron-exec-timeout-01`)**

`src/cli/commands/cron-commands.ts` computes the per-task exec timeout as

```
const EXEC_TIMEOUT_MS = 5 * MINUTES_PER_HOUR * SECONDS_PER_MINUTE * MS_PER_SECOND;
```

`MINUTES_PER_HOUR * SECONDS_PER_MINUTE * MS_PER_SECOND` is one **hour**, so the value is 18,000,000 ms
= 5 hours, while the name and the surrounding comments mean five minutes. `runTask()` passes this
straight to `execSync(…, { timeout })`, so a task child that blocks — which is what happens to a full
CLI start when the host is out of memory — is left alive for five hours rather than reaped in minutes.
That is the accumulation shape measured in
`diagnosis-2026-10-01-worktree-list-population.md` §1: 385 identical `peaks worktree "list"` node
processes holding 4.4 GB, then draining within ~10 minutes once the load that slowed them ended.

Not the emitter (that is still unidentified) but the amplifier: any burst of `runTask` children
becomes a multi-hour memory outage on a 15.75 GB box. Fix is a constant — `5 * 60_000` — plus a test
that asserts the value is 300000 and that a task exceeding it is killed, so the unit cannot silently
return. Test first: today no test reads `EXEC_TIMEOUT_MS` at all.

**RESOLVED 2026-10-01 (rid `2026-10-01-cron-exec-timeout-01`, test-first).** `EXEC_TIMEOUT_MS` is now
`5 * SECONDS_PER_MINUTE * MS_PER_SECOND` = **300,000 ms (5 minutes)** — the arithmetic no longer mixes
`MINUTES_PER_HOUR` into a per-minute value, and `MINUTES_PER_HOUR` was dropped from the import so it is
not left unused. It is also `export`ed and `runTask` gained a defaulted test seam
(`timeoutMs: number = EXEC_TIMEOUT_MS`) so the timeout can be proven — production callers pass nothing
and are byte-identical; this is NOT the deferred per-entry `timeoutMs` and is not read from config.

Evidence — written red first, then green:

- Red (before the constant change), `tests/unit/cli/commands/cron-exec-timeout.test.ts`:
  `AssertionError: expected 18000000 to be 300000` — the guard measured the buggy 5-hour value.
- Green (after): 6/6 pass. The guard asserts (a) `EXEC_TIMEOUT_MS === 300000` and `!== 5 h`; (b) a real
  `execSync` child that outlives a short injected timeout is reported `ETIMEDOUT`/killed; (c) `runTask`
  with a short injected timeout records a non-zero exit (does not return success); (d) **positive
  control** — the same task with a generous timeout exits 0, so (c) cannot pass by the child never
  running.
- Whole-repo ratchet held: `node .husky/peaks-gate.mjs repo` exit 0 with eslintFindings 2803 /
  eslintErrors 997 / fileSizeOverCap 166 **unchanged** (the constant keeps exactly its one baseline
  `no-magic-numbers` warning on the `5`; the new test file carries 0 findings). `pnpm test:unit` exit 0:
  331 files / 3620 passed / 3 skipped (baseline 330 / 3614 / 3, +this file / +6 tests). `pnpm build` exit 0.

**This closes the AMPLIFIER only.** The _emitter_ — what spawns the `peaks worktree list` burst in the
first place — remains unidentified (`.peaks/docs/diagnosis-2026-10-01-worktree-list-population.md` §8);
a shorter timeout reaps a stalled child faster, it does not stop the spawn. The leak watcher stays armed.

**Deliberately deferred (recorded follow-up, not this slice):** a per-entry `timeoutMs` on
`ScheduleEntry` (or config) so a legitimately long task can opt out of the 5-minute ceiling. Honoring
five minutes is safe today — the only built-in task (`lease-gc-daily` → `peaks worktree list`) completes
in 745–767 ms — but a downstream consumer with a >5-minute task would need this knob, and it belongs in
its own slice rather than smuggled in behind a constant fix.

### 2.22 `cron-commands.ts`'s header comment describes a task the code does not register (found 2026-10-01) — **RESOLVED 2026-10-01 (rid `2026-10-01-cron-exec-timeout-01`, comment-only)**

**RESOLVED 2026-10-01 (rid `2026-10-01-cron-exec-timeout-01`, comment-only).** The header was corrected
to describe what `cron-commands-schedule.ts` actually registers: `lease-gc-daily` runs `peaks worktree
list` (a daily LISTING that refreshes the alive-lease set; operators prune a stale lease manually with
`peaks worktree gc --lease-id <id>`), not `peaks worktree gc --all-sessions`. No intent had to be
guessed — the registered `command:'worktree', args:['list']` and the entry's own `name`
("Daily lease listing …") both say `list`, so the header was simply stale and was made to match the
code. No behavior changed.

The file header says the built-in `lease-gc-daily` "runs `peaks worktree gc --all-sessions`";
`cron-commands-schedule.ts:164` registers `command: 'worktree'`, `args: ['list']`. The shipped 4.0.54
build matches the **code**, so this is a stale comment rather than a packaging divergence — I asserted
a source-versus-shipped divergence from the comment and was wrong.

It matters beyond tidiness: during the leak investigation the comment was the reason a wrong hypothesis
survived an extra round of testing, because "gc" and "list" imply different lifetimes and different
side effects. A comment that describes a different command than the one it registers is a misleading
index into the very code path being debugged. Fix: correct the comment, or change the task to `gc
--all-sessions` if that was the intent — but decide it, do not leave the two disagreeing.

### 2.21a Correction to §2.21 — the constant is right, the accumulation is NOT bounded (measured 2026-10-01)

The fix landed (`822b13ef`): `EXEC_TIMEOUT_MS` is now `5 * SECONDS_PER_MINUTE * MS_PER_SECOND` = 300,000 ms.
But the commit message and the original §2.21 text both claim the change means a stalled task child is
**reaped** in minutes rather than hours. An independent review probed it and the orchestrator re-measured
it: **that is false.** `execSync`'s `timeout` kills the shell it spawned, not the grandchild, so the task
process survives its own parent's death. The prose was written from the arithmetic, not from the behavior,
and the arithmetic was the thing I was confident about.

Measured, same options `runTask` uses (`timeout`, `stdio: 'ignore'`, `windowsHide`), 2026-10-01:

```
{"caught":true,"code":"ETIMEDOUT","signal":"SIGTERM","elapsed_ms":1519}
{"after_ms":0,   "survivors_of_the_killed_task":1}
{"after_ms":3000, "survivors_of_the_killed_task":1}
{"after_ms":6000, "survivors_of_the_killed_task":1}
```

The task was `node -e "setTimeout(…, 60000)"` with a 1500 ms timeout. The parent gave up at 1519 ms with
ETIMEDOUT; the node child was still alive at +6 s and would have run its full 60 s. So the constant's unit
error is closed, and the _reaping_ property never existed. What the fix actually buys is that a blocked
`runTask` caller is released after five minutes instead of five hours — the parent stops waiting, the
child keeps running.

### 2.23 `runTask` orphans its task child on timeout (found 2026-10-01, §2.21a measured it) — **RESOLVED 2026-10-01 (rid `2026-10-01-cron-task-tree-kill-01`)**

`execSync(cmd, { timeout })` sends SIGTERM to the shell. On Windows the shell is `cmd.exe`, and the node
process it launched is not in that kill set — it is orphaned and finishes on its own. Consequence: any
task that stalls leaves a live grandchild that nothing owns, and the history record reports
`exitCode 1` / `stderr ''` (status is null on a timed-out `execSync`) while the real work is still
running and may still succeed. The history therefore lies about a task it did not finish.

A fix must kill the whole tree (e.g. `spawn` with `detached:false` and kill by pid, or Windows
`taskkill /T /F /PID`, or a `timeout`-aware wrapper), and must mark a timed-out record distinctly — say
`killed: true` or a dedicated exit sentinel — instead of collapsing it to "failed with exit 1". Test first,
with a positive control proving the child would otherwise have survived.

**RESOLVED 2026-10-01 (rid `2026-10-01-cron-task-tree-kill-01`, test-first).** `runTask` no longer runs a
shell. It spawns `process.execPath` + the CLI's JS `bin/peaks.js` with an **argv array**
(`spawnSync(…, { timeout, killSignal: 'SIGKILL', windowsHide: true })`), the same shape
`slice-check-service.ts` / `npx-resolver.ts` settled on after measuring the `.cmd`-shim EINVAL, so the
timeout now acts on the task process itself instead of on an intermediate `cmd.exe`. There is no
platform-branched kill to get wrong: no shell, no `taskkill` call site, and the entry lookup **fails
closed** — a candidate `bin/peaks.js` is used only when its package is BUILT (the shim imports
`../dist/cli/index.js` relative to ITSELF, so an unbuilt checkout or worktree has the file without the
build), the running package's own entry takes the task when the project root is not a built peaks
package — which is what the pre-fix PATH `peaks` shim resolved to — and a root where neither can boot
records a non-zero run naming the reason, never a silently skipped task (F1, repair cycle 1 of this rid).

**§2.23's own requirement, "A fix must kill the whole tree", is met for the TASK PROCESS only.** Nothing
in the fix asks for a descendant kill — no `taskkill /T`, no job object, no process group, and on POSIX
the same call signals one pid. Descendants were observed to die with their parent on win32 (an
independent reviewer's four probes of `runTask`'s exact options each saw the marked process family go
2 → 0, every zero backed by a live count of 2 taken just before the kill, including an
`execFileSync('git')` shape and a non-node holder), but the mechanism is unidentified, so **tree reaping
is not a guarantee** and no committed arm asserts it.

Evidence — every survivor number below is a count of OS processes read from the process table
(`Get-CimInstance Win32_Process` on win32, `ps` on POSIX), for processes whose **argv carries a per-run
UUID marker** the fixture writes; nothing is counted by a path fragment (diagnosis §5). A failed
enumeration throws, so "did not run" can never be read as "zero survivors".

- Red, measured against today's `runTask` (`tests/unit/cli/commands/cron-task-tree-kill.test.ts`,
  `assertion: expected { immediate: 1, settled: 1 } to deeply equal { immediate: 0, settled: 0 }`): one
  node task process survived, at the check point and again 1.5 s later, and the record written for that
  run was `{"exitCode":1,"stderr":""}` while the task still held for 30 s.
- Green: `survivorCommandLineCount=0`, record
  `{"exitCode":1,"stderr":"killed: task exceeded its 1500 ms exec timeout and its process was killed","killed":true}`,
  10/10 arms pass (9 in the first cycle, +1 entry arm in repair cycle 1). Positive control included — the
  same fake entry under a generous timeout exits 0 and its own argv dump proves the child really started,
  so the kill arm cannot pass by the child never running.
- Entry selection (repair cycle 1, review F1): `bin/peaks.js` imports `../dist/cli/index.js` relative to
  ITSELF, so an unbuilt checkout or worktree has the entry without the build. Red against the pre-repair
  rule, in the suite: `AssertionError: expected true to be false` on `existsSync(<ws>/argv.json)` — the
  task really was scheduled into the unbootable entry. Green: that entry is never spawned; the task runs
  the running package's own built entry instead (the arm's `peaks --version` exits 0), and if neither
  package is built the same arm expects the fail-closed record naming `task not run`.
- Descendants: measured separately (a task that spawns its own 20 s node child, proven by a provenance
  line from each pid) — survivor count 0 on win32 across three runs. That is **observed, not implemented:
  no code here asks for a descendant kill**, so it is not asserted by the suite and no claim is made
  about other platforms.
- Argv integrity: an argument containing a space and one containing a `"` arrive as single argv elements
  (`expect(argvDump).toEqual([command, 'two words', 'say "hi"', marker])`).
- `node .husky/peaks-gate.mjs repo` exit 0, 1442 files, ceilings byte-identical (2803 / 997 / 166 /
  41 / 59, everything else 0); `cron-commands.ts` keeps its one baseline `no-magic-numbers` warning and
  the two edited/new files carry 0 findings. `pnpm test:unit` exit 0: 332 files / 3630 passed / 3 skipped
  (baseline 331 / 3620 / 3 → +this file / +10). `pnpm build` exit 0. `pnpm test:integration` exit 0: 93
  files / 472 passed / 2 skipped.
- Re-measured in repair cycle 1 (after F1 / F2 / F5 / F6), each with its real exit code: the two cron test
  files together exit 0 (2 files / 16 passed, 21.7 s); `pnpm build` exit 0 (`build-integrity: OK`,
  dist-stamp 892 files); `node .husky/peaks-gate.mjs repo` exit 0 at **1442** files with 2803 / 997 / 166 /
  41 / 59 and every other ceiling 0; `pnpm test:unit` exit 0: 332 files / 3630 passed / 3 skipped. The
  1442 is the count the staged `.peaks/lint/gate-baseline.json` carries (the new test file entering
  `git ls-files` made 1441 → 1442); `pnpm test:integration` was **not** re-run in the repair cycle.

What this does **not** close: §2.24 below (the rate half), and the unidentified emitter of the
2026-09-30/10-01 population (diagnosis §9). See the §9 addendum for what changes for that population.

### 2.24 The scheduler's `tick()` never persists `lastRunAt`, so a due task re-fires every tick (read 2026-10-01) — **FIXED 2026-10-01 (rid `2026-10-01-cron-last-run-at-01`)**

`src/cli/commands/cron-scheduler-commands.ts` — the daemon tick:

```ts
const tick = (): void => {
  const due = listDueTasks(args.projectRoot);
  for (const task of due) {
    runTask(args.projectRoot, task); // record discarded, writeSchedule never called
  }
};
```

and `run-once` (:299-300) does `due.map((t) => runTask(projectRoot, t))` and prints the records without
writing the schedule back. Only the `peaks cron run` action persists `lastRunAt`
(`cron-commands-actions.ts` writes the updated entries). So a 24 h task under a daemon stays
**permanently due** and is re-spawned every 60-second tick; combined with §2.23 each stalled spawn leaves
another orphan. This is the strongest accumulation mechanism found in the whole investigation and it is a
plausible answer to the "who repeats it" question that the diagnosis document still records as open —
though note that no scheduler daemon, no `scheduler.pid` and no `.peaks/cron` directory exists anywhere
within the searched depth on this machine, so it is a mechanism without a confirmed instance.

Fix: persist `lastRunAt` after every task in both paths (write the schedule inside the tick), with a test
that a 24 h task fires once across N ticks. Order matters: §2.24 controls the rate, §2.23 controls what a
single slow invocation leaves behind; both are needed before a burst is bounded.

**STILL OPEN (read 2026-10-01).** §2.23 was fixed the same day (rid `2026-10-01-cron-task-tree-kill-01`),
which changed what this entry costs but not what it does: a due task is still re-spawned every 60-second
tick and the record is still discarded, but a stalled fire now dies with its own timeout instead of
leaving a survivor behind it. Read together with §2.23, the burst is bounded in _size_ (only the fires
still in flight at any moment) and still unbounded in _rate_. Deliberately not fixed in §2.23's slice:
the two have independent tests and conflating them makes either one ambiguous.

**FIXED 2026-10-01** (rid `2026-10-01-cron-last-run-at-01`, repair cycle 1 same day). The tick now keeps the
records its runs produced and folds them into `schedule.json` through `persistLastRunAt`
(`src/cli/commands/cron-scheduler-persist.ts`, the file that holds the rule; new and eslint-clean outright);
`run-once` calls the same function with the `records` it was already printing, and — the repair — so does
`peaks cron run`, which is what makes the rule one rule instead of two.

Measured before/after by counting `runTask` invocations across ticks
(`tests/unit/cli/commands/cron-last-run-at.test.ts`, 9 arms after the repair, 6 before — `readSchedule` /
`listDueTasks` / `writeSchedule` stay the real fs-backed ones and only `runTask` is replaced, so a unit arm
can count fires without booting a CLI per fire):

- **before: 6 `runTask` invocations across 6 ticks** for one entry with `intervalMs` 86,400,000 at the
  60,000 ms daemon period — the tick arm's own failure line reads `AssertionError: expected 6 to be 1`.
  `run-once` fired on both of two consecutive invocations (`AssertionError: expected 1 to be +0` on its
  `ran` field), which is why §2.24 named it as sharing the defect.
- **after: 1 invocation across the same 6 ticks**, `lastRunAt` equals the record's `finishedAt`, and
  `listDueTasks(project, finishedAt + 60_000)` returns 0 entries — the second tick's due list is empty
  because the first tick wrote the file.
- **a killed run is deliberately not stamped — in every writer.** A record carrying `killed: true` leaves
  `lastRunAt` null, so work cut off mid-flight is not counted as a day's work: across 3 ticks it fired 3 times
  and `lastRunAt` stayed null. The retry rate is bounded by `runTask` itself — it blocks in `spawnSync` until
  the child is gone (`cron-commands.ts:226`) and a timed-out child is killed at `EXEC_TIMEOUT_MS` =
  300,000 ms (`cron-commands.ts:74`) — **and that bound is now measured, not argued** (`tests/unit/cli/commands/cron-exec-timeout.test.ts`,
  "a killed fire is spaced by the injected timeout, not by the tick", 2 arms): an injected 3,000 ms
  timeout cost its caller **3,019 ms and 3,020 ms** of wall clock (its positive control
  concludes the same wiring in 67 ms and 71 ms), so a permanently stuck entry costs at
  most 3,600,000 / 300,000 = 12 fires per hour instead of one per 60,000 ms tick. It is
  the _timeout_ class only: on win32 a child killed from outside came back `exitCode 1`
  with no `killed` key in 383 ms and 410 ms (419 ms in review F3's probe), takes the
  concluded branch and IS stamped. Repair cycle 1 also
  removed the cross-command split — at `9badd1ac` `peaks cron run` stamped killed runs
  (`cron-commands-actions.ts:174` of that commit) while the scheduler path did not, so one killed fire was
  due under the daemon and silent for a full `intervalMs` under `cron run`; all three writers now fold through
  `persistLastRunAt`, and an arm drives the same killed fire through both entry points and asserts ONE
  resulting schedule (`cron-last-run-at.test.ts`, "when the same killed fire runs through the daemon tick and
  through peaks cron run, should leave one identical schedule"; the byte-for-byte assertion is
  `readFileSync(schedule.json)` of the two projects against each other). A run with a definite exit code (0 or non-zero) IS stamped to `finishedAt`, so it goes
  quiet for exactly its own `intervalMs` (asserted at `finishedAt + DAY_MS - 1` not due, `finishedAt + DAY_MS`
  due).
- **every entry the schedule file holds survives the write.** Parsed entries are re-written from a schedule
  RE-READ at write time instead of taken from the tick's earlier snapshot: an arm adds a second task while the
  first is "still running" and asserts both entries are on disk and the added one is field-for-field what the
  operator wrote. Repair cycle 1 closed two holes in that sentence. (1) F5: entries `toScheduleEntry`
  (`cron-commands-schedule.ts:129-150`) rejects were silently **deleted** by the daemon's first write — the
  chosen behavior is to carry their raw JSON through, so a hand-edited entry with a missing field survives
  (arm: "…an entry the schedule reader rejects…"), the one exception being an unparseable entry that reuses a
  parsed entry's `id`. (2) F4: `peaks cron run` read the schedule before its runs, which block up to
  300,000 ms per task, and rewrote the whole file from that snapshot — reverting a stamp the daemon had landed
  back to `null`, i.e. re-opening this very entry; it calls `persistLastRunAt` now, and an arm lands a write
  mid-fire and asserts the revert is gone. **No file lock is implemented** — `writeSchedule` is a plain
  `writeFileSync` (`cron-commands-schedule.ts:170-174`) — so a concurrent writer that lands between this
  re-read and this write can still be clobbered, and last-writer-wins on the value remains; that needs the
  locking / atomic-write framework this slice does not take on.

What this does **not** close: the emitter of the 2026-09-30/10-01 process population is still unnamed.
§2.24 was a mechanism without a confirmed instance, and this slice closes the rate half of the mechanism,
not the hunt (diagnosis §9.2).

### 2.25 `peaks request init` prefixes request artifacts with a year that is not this year (found 2026-10-01; **CLOSED 2026-10-19 — already fixed by the `NUMBERED_PREFIX_RE` family**)

On 2026-10-01, two `peaks request init --role qa --id 2026-…` calls wrote artifacts named
`2027-2026-10-01-cron-exec-timeout-01.md` and `2028-2026-10-01-cron-task-tree-kill-01.md`. The prefix is
not the current year, and it incremented between the two calls, which is the signature of a counter
being read as a year (or a year derived from a value that advances). The `--id` the caller passed is
preserved in the body and in `requestId`, so the artifact is findable, but the filename is wrong in a
way that breaks the single-scope-axis convention this repo states in every SKILL.md — a request should
be addressable by its rid, and `2028-` reads like a date that has not happened.

Why it matters beyond tidiness: the QA record is the file `request transition --role qa` lints, and its
name is what an operator greps for when a transition fails. A filename that looks like a future date
invites exactly the kind of "is this stale / from another run?" misjudgement this campaign keeps
recording. Not fixed here: it is a naming bug in the init path, it needs a test that asserts the written
filename equals the rid, and that test must fail against today's behavior before anything changes.

**MECHANISM PROVEN 2026-10-02, and it is not a year.** `src/shared/incrementing-number.ts:23–30` takes
`/^(\d+)-/` over every `.md` in the requests dir and returns `Math.max(...numbers) + 1`. A dated artifact
(`2026-10-02-x.md`) therefore contributes **2026** as a sequence number, so the first numbered sibling of any
rid in that directory is `2027-`, and each further `request init` increments. This predicted the observed
`2027 … 2038` exactly — the counter is real, it is just fed dates as integers. See
`.peaks/docs/diagnosis-2026-10-02-cli-build-drift-recheck.md`.

**CLOSED 2026-10-19 — the fix is already in the tree.** `src/shared/incrementing-number.ts` defines
`NUMBERED_PREFIX_RE = /^(\d{3})-/`; a four-digit year is out of family by construction, so
`getNextNumber` ignores `2026-10-01-…` names and answers 1 rather than 2027.
`tests/unit/shared/incrementing-number-prefix-family.test.ts` pins the exact case ("when a directory
holds only date-shaped names, should answer 1 and not the year") and passes 12/12. **No code change
was made by the 2026-10-19 run.** The mechanism block above records the defect; the constant records
the closure.

### 2.26 The request-record placeholder lint flags real shell syntax, and `LINT_GATE_FAILED` never says which artifact (found 2026-10-01, C wave 6; **second half FIXED 2026-10-19 — rid `rid-lint-gate-artifact-path`; first half narrowed, not a defect**)

`peaks request transition --role rd --state implemented` refused C wave 6 with **"6 lint error(s)
found in artifact"** and no path. `peaks request lint --role rd` on the same rid reported **ok:true**,
which is how it was traced: the two commands do not lint the same set, and the refusing one names
nothing. The six findings were the literal instruction **`git show HEAD:<path>`** — text a brief author
writes to tell a leaf how to get HEAD content — being reported as "Contains an unfilled `<placeholder>`
token". Two separate defects, both cheap to describe and neither fixed here:

1. **The placeholder heuristic cannot tell a template slot from shell/CLI syntax.** Any honest envelope
   that quotes a command with a metavariable (`HEAD:<path>`, `--project <path>`, `--files <list>`) is
   now a lint error, so the more precisely an implementer documents what it ran, the more likely the
   gate refuses it. Reproduce: put `` `git show HEAD:<path>` `` in any `rd/requests/*.md` for a fresh rid
   and attempt `implemented`.
2. **A refusal that names no artifact is undiagnosable from the user's side.** The envelope should carry
   the path it linted (and the sibling set it covered) — otherwise the only way to find out is to
   grep every file in the session dir for `<`, which is what happened here.

**NARROWED + HALF CONFIRMED 2026-10-02 (re-check pass).** The heuristic strips **inline code spans** before
applying its rules (`src/services/artifacts/artifact-lint-service.ts:75–77`), measured with a probe artifact
carrying both forms: a backticked `` `git show HEAD:<path>` `` produced **no** finding, a bare `<percent>`
produced one — on both the repo build and the installed one. So half 1 is not "documenting what you ran is
punished"; it is "a metavariable outside a code span is punished", and the remedy is the code-span convention.
Half 2 is confirmed in current source: `src/services/artifacts/request-artifact-state-helpers.ts:75–76` builds
"…6 lint error(s) found in artifact." with no path, while `request lint`'s own envelope does carry `path`.

**SECOND HALF FIXED 2026-10-19 (rid `rid-lint-gate-artifact-path`).** `LintGateError` now takes the
linted artifact's `path`, names it in the message (`N lint error(s) found in <path>.`), and carries it
in the CLI `data` envelope; the throw site passes `lintReport.path`. Measured on a temp artifact:
before, the message said "found in artifact" and `data` had no path; after, both name the exact path,
with `role` / `newState` / `errorCount` / `findings` unchanged. `request lint`, a clean transition, and
`--allow-incomplete` are unchanged. The first half remains a convention, not a defect: the heuristic
strips inline code spans, so a backticked `git show HEAD:<path>` is clean.

### 2.27 `peaks-gate-baseline.mjs` has no monotonicity check — it raised `prettierUnformatted` 0 → 7 and wrote it (found 2026-10-01, C wave 7 convergence) — **CLOSED 2026-10-02 (rid `2026-10-02-baseline-monotonicity`)**

§5 and the artifact's own `note` both say _"Every ceiling may only go DOWN — if a regeneration raises
one, that is a regression to fix, not a number to commit."_ The generator does not implement that. It
diffed nothing: after C wave 7 staged 29 new files, seven of which were not prettier-formatted,
`node .husky/peaks-gate-baseline.mjs` exited 0 and wrote `prettierUnformatted: 7` over the previous 0.
`gate repo` then reported "all thirteen ceilings held", because the ceiling had absorbed the
regression it was supposed to refuse.

Caught only because the orchestrator diffed the new ceilings against HEAD's as a habit:

```
{"diff":["eslintFindings 2780->2768","eslintErrors 978->971",
         "prettierUnformatted 0->7","fileSizeOverCap 166->162","fileSizeExcessLines 60271->54318"],
 "raised":["prettierUnformatted"]}
```

The prose in the file (`Ratchet baseline … may only go DOWN`, and four "Nothing has been written"
refusal paths) is about **measurement failure**, not about a raised ceiling — grep confirms no code path
compares new ceilings to the previous artifact. So the ratchet is currently one command away from
self-erasing: any wave that regresses a formatted/linted metric can regenerate it away.

Fix: before writing, read the existing baseline and **refuse to raise any key**, naming the key and
both values and leaving the file untouched — the same "fails closed, writes nothing" shape the leg
already uses when the census cannot run. Needs a test with a positive control (raise one value in a
temp baseline → the generator exits 1 and the artifact is byte-identical afterwards), because the
current state passes every existing test.

**CLOSED 2026-10-02, rid `2026-10-02-baseline-monotonicity` (C wave 8).** The comparison lives in
`.husky/peaks-gate-baseline-monotonic.mjs` (`RAISED` / `CLEARED` / `NEWLY SEEDED`) and the generator calls it
before `writeFileSync`. The positive control was run against the real repository, not only the fixture:
lowering `fileSizeExcessLines` in the artifact from 54,318 to 54,317 made the next measurement a raise, and
the generator exited **1**, named `fileSizeExcessLines: 54317 → 54318`, and left the bytes identical
(`sha1sum -c` OK). See `.peaks/docs/lint-gate.md` §4n for the decision table and the two arms that must still
write. **The closing is partial, and §2.33 is the remainder:** the previous side is read from the _working
tree_, so the artifact itself is still the trust anchor for a weakening — measured by an out-of-band reviewer
in isolated fixtures, deleting a row there turns a raise into `NEWLY SEEDED` (exit 0) and inflating a row
turns it into `CLEARED` (exit 0).

### 2.28 A source-text guard lost 86% of its subject in a split and still passed (introduced by C wave 7 `w7-2`, found at convergence 2026-10-01) — **CLOSED 2026-10-02 (rid `2026-10-02-guard-covers-module-set`)**

`tests/unit/final-review/final-review-service-fact-states-and-guard.test.ts:286` reads
`src/services/final-review/final-review-service.ts` as **text** and asserts the delivery invariant over
it — "only `isDelivered` may decide delivery; every other function must ASK it" — with a deliberate
anti-deletion arm so the guard cannot be satisfied by removing the judgement.

C wave 7 moved ten cohesive regions of that 1,858-line service into twelve siblings. The parent is now
273 lines. The guard reads only the parent, so it now examines **273 of 1,858 lines (15%)** and its
anti-deletion arm still passes because `isDelivered` itself stayed put. It is green, and it is blind.

Why no gate caught it: this is §4c's "two pins that read source TEXT, not behaviour" hazard and the
same class as §4b row 2's path-keyed swallow census — an assertion about a _file_, so splitting the file
shrinks what is examined without changing any count the suite reports. The leaf itself named it in its
report ("its source-table check now covers 1-of-10 entries") and handed it to another leaf; neither
fixed it, which is the expected outcome when an inherited gap has no artifact of its own. Two rules
come out of it, and they are this campaign's shape, not a style preference:

1. A guard that reads one file's source text must read the **module set** after a split — parent plus
   siblings it delegates to — and the fix is mechanical once the split names them.
2. Any such guard needs an arm that **fails when the subject shrinks**: assert the byte count or the
   symbol census it read, not only the invariant over what it happened to read. A guard whose coverage is
   itself unmeasured will be silently amputated by the next refactor.

Not fixed here: it is a test-semantics change with its own acceptance criteria (make the guard cover all
thirteen modules, add the shrink arm, prove the arm red-then-green), and leaving it as a green-but-blind
guard while shipping the split is honest only if it is written down somewhere. It is now.

**CLOSED 2026-10-02, rid `2026-10-02-guard-covers-module-set` (C wave 8).** Guard C now enumerates
`src/services/final-review/*.ts` at run time and scans all **16** modules — 66 named functions against the 8
its parent-only subject reached, 7.9 % measured in characters, so "86 % of its subject lost" understated it.
The two rules above are both implemented: the read set is asserted equal to the enumerated set (no hard-coded
list can shrink again), and a per-name oracle census fails when a module stops being scanned. Red-then-green
was run against the old guard first: a proxy planted in `final-review-gates.ts` scored `[]` under the
parent-only subject and is now caught by name, with a parent-plant and a plant-removed control either side.
`RENDER_ONLY` is unchanged at exactly one entry and is pinned by its own arm. Widening the scanner found two
shape holes that were blind even before the split — constructors, and unbound module-scope function-likes —
both closed with no new offenders. The item said "thirteen modules"; the directory is sixteen, counted by
`readdirSync` in the test and by `ls | wc -l` here, both agreeing.

### 2.29 `peaks job subagent-cleanup` reports `cleaned: true` while removing nothing, because its pending set lives in the dispatching process's memory (found 2026-10-02, C wave 7 closure; **FIXED 2026-10-19 — rid `rid-subagent-cleanup-ledger`**)

C wave 7's closure step ran `peaks job subagent-cleanup --job-id 2026-10-01-c-wave7-excess --batch-id <uuid>
--json` for all five leaf batches plus the `file-size-excess-row` batch. All six returned
`{"cleaned": true}`. Measured afterwards: `find .peaks/_sub_agents/<sessionId>/ -type f -mmin -10` was
**empty** (no file in the ledger had been touched), and `active-dispatches.json` still held **38** entries
including all six.

The cause is in the wiring, not in a corner case: `src/services/job/subagent-job-wrapper.ts:32` keeps
`dispatchedBatches` as an **in-memory `Map<jobId, Set<batchId>>`**, and `src/cli/commands/job-commands.ts:449`
constructs a _new_ wrapper for every CLI invocation. A fresh process therefore always reaches
`subagent-job-wrapper.ts:65` — `if (!set?.has(input.batchId)) return { cleaned: true }` — so the success
response _is_ the "this process never dispatched anything" path. `--force` is declared
(`job-commands.ts:445`) and never read by `cleanup()`, and the injected `JobStateStore` is unused there.

What actually works is `peaks sub-agent finalize --batch <uuid> --outcome done`, which is disk-backed: the
same six batches took the ledger from 38 → 32 active entries and flipped their dispatch records from
`queued` to `done` (both re-measured after the command, not taken from its envelope).

Why it matters: a hygiene command whose only output is a self-vouch is worse than no command, because the
orchestrator records it as done. Two acceptance items for whoever fixes it — (1) the pending set must be
read from the on-disk ledger so a CLI invocation observes what the dispatching run left there; (2) `cleaned`
must be `false` (or the command must fail) when the named batch is absent from the ledger, so "nothing to
clean" is distinguishable from "cleaned it".

**FIXED 2026-10-19 (rid `rid-subagent-cleanup-ledger`).** `cleanup()` now reads
`.peaks/_sub_agents/<sid>/active-dispatches.json` and finalizes matching `queued` rows via
`markCompleted` — the same effect `sub-agent finalize --batch` has — and `cleaned: true` requires at
least one finalized row. An absent batch returns `cleaned: false` and the CLI exits 1 with
`BATCH_NOT_CLEANED`; `--force` is now read and extends the clean to non-`queued` rows, but never
rescues an absent batch. The in-memory map is kept for same-process callers and covered by an arm.
Measured on a temp ledger: before — exit 0, `cleaned: true`, ledger byte-identical; after — present:
index 1→0 rows and the record `done`; absent: exit 1, ledger unchanged. The integration assertion that
pinned `cleaned: true` was corrected, and that file's line count is unchanged.

### 2.30 ~~The request state machine refuses real shell syntax but accepts an unfilled template~~ (found 2026-10-02; **central claim retracted 2026-10-02** — see the note at the end of this entry; extends §2.25 and §2.26)

§2.26 recorded `request transition` refusing an honest envelope over the literal token
`` `git show HEAD:<path>` ``. It now has a mirror-image counterpart, and the pair together says the lint is
aimed at the wrong thing: `2030-2026-10-01-c-wave6-mlpf` was moved to **`implemented`** while its body was
still the generator's 55-line template — `grep -cE "<[a-z-]+>|TBD"` returns **6** unfilled tokens in that
file, and `2027`/`2028`/`2029`/`2031` carry **5** each and are still sitting at `draft`.

So the gate that blocks a record describing what was actually run does not block a record that says nothing.
The fix is not to loosen the placeholder heuristic (§2.26 already asks for that separately) but to make
`implemented` require _this_ artifact's own `peaks request lint` to pass on the file being transitioned, and
to have `request init --apply` refuse to mint a second artifact for a rid that already has a hand-authored
record — the `20NN-` counter prefix in §2.25 is what created the duplicate in the first place.

**Four more instances, deliberately left unfilled (2026-10-02).** C wave 8 and its repair cycle minted
`2033`–`2036`, all still template bodies sitting at `draft`, because the evidence for those four slices lives
in the leaf-authored records (`2026-10-02-baseline-monotonicity.md`,
`2026-10-02-guard-covers-module-set.md`, `2026-10-02-monotonicity-head-anchor.md` — the last one
orchestrator-authored, since that leaf died at the turn limit — and `2026-10-02-guard-scope-teeth.md`) plus
`.peaks/docs/lint-gate.md` §4n and §4o. Filling four duplicate bodies to advance four state machines would
manufacture exactly the artifact this entry calls a stub; the de-duplication fix above is what should land
instead. `2031`/`2032` were filled the same day and show the intended shape: their bodies cite the
hand-authored records by path (the 239-line row-slice record, the five `…-w7-N.md` leaf records) rather than
copying them, so the numbered artifact is an index with ceilings, not a second version of the evidence.

**CENTRAL CLAIM RETRACTED 2026-10-02 (re-check pass).** The state machine did not accept a placeholder body:
`request-commands.ts:790–798` calls `lintRequestArtifact` on transition, `2030`'s own note records
`LINT_GATE_FAILED … 6 findings`, and _I_ moved it to `implemented` with `--allow-incomplete`. I blamed the gate
for my own bypass. Also already implemented, not outstanding: `request init` refuses to mint a second artifact
for a rid that exists (`request-artifact-service.ts:230–247`, verified by dry-run) — the duplicates I
documented were minted through the stale 2026-09-24 build (§2.36). What survives of this entry is the
duplication itself (one rid, a numbered artifact and a hand-authored record, both listed by `request list`) and
the `20NN-` prefix mechanism proven in §2.25.

### 2.31 Leaf stderr scratch reached the repo root and was committed at convergence (introduced by C wave 7 `w7-1`, found 2026-10-02)

`git show --stat 78f764cb` listed, among the 29 source and test files, five zero-byte files **at the
repository root**: `final-review-service-{delivery-judgement,evidence-budget,fact-states-and-guard,
provider-budget,whole-or-nothing}.err`. Their names match w7-1's five new sibling suites exactly — they are
`2> name.err` captures from per-file test runs, redirected relative to cwd.

Nothing in the tree or the gates noticed: `git status` was clean (they were _tracked_), the file-size census
does not read `.err`, and eslint does not lint them. The only reason they surfaced is that the convergence
audit listed root-level tracked files. They are removed by the commit that adds this entry.

Two rules, both cheap: (1) a wave's convergence audit must sweep for scratch by **shape** (root-level files
whose basename matches a leaf's target, 0-byte tracked files) and not only by `git status`; (2) a leaf's
brief must pin scratch destinations to an absolute path under the session's runtime dir — a redirect that
depends on cwd is a leak waiting for the next `cd`.

### 2.32 `.husky/` is capped by nothing (half 1 of this entry — "the CLI reports a flattering number" — was a **stale install**, corrected below; found 2026-10-02, C wave 8) — **CLOSED 2026-10-02 (half 2, rid `2026-10-02-hooks-size-rows`)**

The file-size policy measures four directories (`src`, `tests`, `packages`, `scripts`) over seven extensions.
`policyCapFor` (`src/services/scan/file-size-scan.ts:171`) returns `null` for anything outside that set, and
`null` is a verdict: the path "is neither under the cap nor over it" and lands in `outOfScopeFiles`. So the
gate machinery that this campaign has been hardening — the thing that grew from 456 to **533** raw lines in C
wave 8, plus a new 265-line module — is measured by **no ceiling row at all**. `fileSizeOverCap` and
`fileSizeExcessLines` cannot see it; the baseline's `files` table has no entry for it; and the 800-line
transition leg the docs still describe as a blanket cap does not apply either, because that leg takes its
threshold from the same policy. This is §4b's "enforcement without a ratchet and without a descent path"
again, mirrored: it is a ratchet with no enforcement, which is the quieter half of the same defect.

The reason nobody noticed while writing the brief is worse than the gap. Asked directly, the CLI answers
with a number that hides it:

```
peaks scan file-size --project . --json
  → checkedFiles: 7, exemptFiles: [.peaks/lint/gate-baseline.json], violations: []
```

while the service it wraps, on the same tree, returns

```
scanFileSize() → checkedFiles: 5, outOfScopeFiles: [.husky/peaks-gate-baseline-monotonic.mjs,
                                                  .husky/peaks-gate-baseline.mjs]
```

The CLI's envelope has no `outOfScopeFiles` field at all, so "considered" is printed as "checked" and the
two files that nothing measures are indistinguishable from the five that are. An operator reading the CLI
output would conclude the `.husky` growth was bounded; an operator reading the service would not. That is the
same shape as §2.29 (a command whose success field is its "nothing to do" branch) and §2.27 (a note asserting
a rule no code implements): the measurement surface reports the safe answer by construction.

Two fixes, both small, neither in this backlog entry's remit: (1) the CLI's file-size envelope should carry
`outOfScopeFiles` (and `checkedFiles` should count only files a cap was decided for), with an arm that fails
if a path appears in neither `checked`, `exempt`, `deleted`, nor `outOfScope`; (2) decide in daylight whether
`.husky/` belongs in the policy's measured set — it holds the ratchet itself, so a growth there is a growth in
the guard, which is the one place a cap is not optional.

**CLOSED 2026-10-02 (half 2), rid `2026-10-02-hooks-size-rows`.** `.husky` was NOT folded into the main scope —
that would have raised `fileSizeOverCap`, which is the rule this file is built around. It got two rows of its
own instead, `fileSizeHooksOverCap` **4** and `fileSizeHooksExcessLines` **1701**, seeded from a new `hooks`
block in the census envelope and bound to their own cap / dirs / extensions / convention exactly like the main
pair, so `peaks-gate.mjs` 1019 (+719), `-baseline.mjs` 799 (+499), `-baseline-monotonic.mjs` 672 (+372) and
`-file-size.mjs` 411 (+111) are now a descending schedule rather than an unmeasured directory. Across the whole
change `fileSizeOverCap` stayed **162** and `fileSizeExcessLines` stayed **54,318**, and the disjointness of the
two scopes is asserted by an arm rather than by prose. See `.peaks/docs/lint-gate.md` §4q for the three repair
cycles this needed, including why a seeded-but-uncommitted ceiling row makes "HEAD equals the canonical list"
temporarily false by design (§2.35's property, now exercised for real: the generator was run twice before the
commit and both runs exited 0).

**COMPLETE 2026-10-02 (wave 9, four slices: `…-wave9-gate-entry-split`, `…-monotonic-split`,
`…-generator-split` + two repairs, `…-file-size-split`).** `.husky/` went from **4 files / 1,701 excess
lines** to **33 files / 0**, 24 new modules each inside cap 300, while `fileSizeOverCap` (162) and
`fileSizeExcessLines` (54,318) never moved at any of the four convergence runs — the two main rows did not
notice the wave at all, which is what giving the guard its own rows instead of widening the main scope was
supposed to buy (widening would have moved them to 165 / 55,834). These are the first rows in this ratchet
sitting at zero, and `tests/unit/lint/file-size-hooks-zero-floor.test.ts` proves they can only be broken by
new debt rather than assuming it: seeded to a measured 0 the leg holds green, one over-cap `.husky` file
reddens it (`1 > ceiling 0 (+1)`, exit 1), removal restores green; staged through the existing walk, no file
list edited.

Two residue facts from the same wave, recorded where a future reader will meet them: the shape-changing slice's
equivalence harness was specified against `git show HEAD:` and self-destructed on the commit that introduced it
(pinned to a sha with self-check arms in `f0c42d57`); and committing a copy of the pre-split generator as a
fixture was rejected on price — a 799-line `.mjs` under `tests/` is inside the census scope at cap 500, so the
fixture would have added 299 excess lines to the very row the wave was descending.

### 2.33 The monotonicity guard's previous side is the file it guards, so the artifact is still the trust anchor for a weakening (found 2026-10-02 by out-of-band review of C wave 8) — **CLOSED 2026-10-02 (rid `2026-10-02-monotonicity-head-anchor`)**

`.husky/peaks-gate-baseline.mjs:436–449` reads `OUT_PATH` — the same path it writes at `:484` — and
`:126–137` of the new module arbitrates `added` vs `raised` purely by **key presence** in that read. So the
guard compares the measurement against whatever the working-tree artifact currently says, and the working-tree
artifact is the file a weakening would actually be edited in. Four attacks, run by the reviewer in isolated
fixture copies under OS temp (never in the repo), against a generator that really measures
`prettierUnformatted: 2`:

| previous artifact     | generator behavior                                                                            | verdict                                         |
| --------------------- | --------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| row present at `1`    | `exit 1`, REFUSING, bytes untouched                                                           | control — the guard works                       |
| row **deleted**       | `exit 0`, prints `NEWLY SEEDED`, writes ceiling 2                                             | a raise laundered as a new row                  |
| row inflated to `999` | `exit 0`, prints `CLEARED — 1 ceiling(s) went DOWN`                                           | a raise laundered as progress                   |
| `"ceilings": {}`      | `exit 0`, all thirteen rows re-seeded; the `--seed` trip never fires, because the JSON parses | the whole ratchet erased by emptying one object |

The loop closes worse downstream: a deleted ceiling row _does_ fail the push leg (`node .husky/peaks-gate.mjs
silent-warning` with that ceiling removed → `exit 1`, "the baseline has no ceiling for
silentWarningEmptyCatch"), and the remedy that refusal prints — `.husky/peaks-gate.mjs:653`,
`.husky/peaks-gate-file-size.mjs:155` — is `Regenerate it: node .husky/peaks-gate-baseline.mjs`, which is
exactly the first attack. An operator following the gate's own instruction performs the weakening.

Why the shipped tests do not catch it: `tests/unit/lint/baseline-monotonicity.test.ts:177–189` **blesses** the
`added` branch on purpose (that is how `fileSizeExcessLines` was legitimately seeded on 2026-10-01), and
`:120–122` drops every non-numeric entry before comparing while `:140` asserts `>= 13`, so a junk or
string-valued row in the published artifact vanishes from the comparison instead of reddening it. Nothing
outside the docs names a single ceiling key (`grep -rn "eslintNotLintedFiles\|prettierUnparsableFiles"
tests/ scripts/ src/` → no hits), so a fourteenth or renamed row is accepted by construction.

Fix direction, in order of preference: compare the previous side against **`git show
HEAD:.peaks/lint/gate-baseline.json`** rather than the working copy (the committed artifact is the anchor; a
working-tree edit then cannot lower what is being ratcheted); or, if the working copy must stay the input,
refuse any `added` key that exists in HEAD's artifact, refuse when the working-tree ceilings differ from HEAD's
by lifting a number or dropping a row, and export one canonical key list compared by sorted equality on both
sides. A re-case that leaves the old row in place is already caught (measured: `exit 1`, names `REMOVED`).

**CLOSED 2026-10-02, rid `2026-10-02-monotonicity-head-anchor` (repair cycle 1).** The anchor is now
`git show HEAD:.peaks/lint/gate-baseline.json`, and the on-disk artifact is a _second, independent_ trip: the
generator refuses when the working copy has been moved away from HEAD by lifting a row or dropping one, and
explicitly allows a lowering ("a stricter request, not an attack, so this run measures and the measurement
decides the number"). The thirteen key names live in one exported `CEILING_KEYS`, compared by sorted set
equality against both sides. Re-measured by the orchestrator against the shipped module, not from the leaf's
envelope: control (working == HEAD) → `refusal: null`; delete `prettierUnformatted` → refused; inflate
`fileSizeExcessLines` to 999,999 → refused; `"ceilings": {}` → refused; `CEILING_KEYS` sorted-equal to HEAD's
key set, 13 rows. The happy path is idempotent on the real repository — two consecutive regenerations exit 0
with identical ceilings and identical `files` tables. What the fix does NOT yet cover is in §2.35.

### 2.34 Guard C's widened subject has four holes of its own, all found by attacking it (C wave 8, 2026-10-02) — **CLOSED 2026-10-02 (rid `2026-10-02-guard-scope-teeth`)**

The §2.28 fix is real and measured — 16 modules, 66 named functions against 8, every HEAD case present, moved
scanner bodies byte-identical except the two disclosed coverage extensions — and it still has these residues,
each confirmed green-by-attack in an isolated copy of the tree:

1. **The walk is a flat, non-recursive `.ts` listing of one hard-coded directory.**
   `tests/unit/final-review/final-review-guard-c-scan.ts:180–183` (`dirent.isFile() && name.endsWith('.ts')`),
   and the shrink arm's own enumerator (`final-review-guard-scope.test.ts:231–233`) plus its oracle (`:64–67`)
   repeat the same rule — so the arm that exists to detect a shrinking subject cannot see a subject that was
   never wide: a proxy-bearing module under `final-review/delivery/`, and a `final-review-legacy-bridge.mts`,
   both leave all 16 arms green. `.mts` is not hypothetical: the baseline artifact's own
   `scope.extensions` is `ts, tsx, mts, cts, mjs, cjs, js`. Fix: assert no subdirectory exists in the walked
   directory (or recurse), and take the extension rule from `file-size-policy` instead of a second literal.
2. **Guard C's own call site is unobserved.** Inserting `.filter((m) => m.module !== 'final-review-gates.ts')`
   at `final-review-service-fact-states-and-guard.test.ts:188–189` leaves all 18 arms green — the
   subject-pinning arm lives in the sibling file and validates `scanModuleSet`, not what the guard does with
   its output. Fix: assert the enumerated equality inside guard C's own `describe`.
3. **The guarded directory is spelled twice** (`final-review-service-fact-states-and-guard.test.ts:171`,
   `final-review-guard-scope.test.ts:37`) with no identity assertion — the second-copy shape this campaign has
   filed repeatedly. Fix: export it once from the shared module.
4. **"Exactly one home" is per-module for the predicate.** `definitionCount` is asserted for the allow-list
   names (`final-review-service-fact-states-and-guard.test.ts:207–220`) but not for `DELIVERY_PREDICATE`
   itself; a second, independently-deciding `isDelivered` shadowed inside the parent's own body stays green. A
   duplicate in a _sibling_ is caught (measured: `expected [...] to have a length of 1 but got 2`), so the fix
   is the one-line `expect(definitionCount(MODULES, DELIVERY_PREDICATE)).toBe(1)`.

Separately, and pre-existing rather than introduced: the scanner records function-likes only, so a delivery
decision written at module top level is not an offender. Either scan module-level initialisers or state that
limit beside the `PROXIES` comment at `final-review-guard-c-scan.ts:110–116`, which already admits a narrower
blindness.

**CLOSED 2026-10-02, rid `2026-10-02-guard-scope-teeth` (repair cycle 1).** All four are armed. The walk now takes its extension set from the shared policy (`FILE_SIZE_SCOPE_EXTENSIONS`) and recurses, so a `.mts` module and a module under `final-review/delivery/` are both scanned — and the choice is enforced by a fixture with a real subdirectory, not by an assertion that none exists, because a non-recursion assertion would make the guard's coverage hostage to a layout fact any legitimate split can change. Guard C's own `describe` now audits the module set it consumed, so a `.filter` inserted at its call site reddens the guard instead of shrinking it quietly; the guarded directory is constructed in exactly one place; and `definitionCount(MODULES, DELIVERY_PREDICATE) === 1` plus `predicateHomeViolations` close the shadowed-predicate hole. Module-level delivery decisions are now scanned and labelled `top-level:…` so the allow-list can never match them, with a measurement arm for the residue. One premise of this entry was wrong, measured by the leaf: the scanner already recorded a nested _named_ predicate at `3b3bb00c`, so the gap was only the missing assertion, not blindness to the shape. Cases 85 → 96 in `tests/unit/final-review`, no original arm name lost.

### 2.35 The HEAD-anchor repair refuses a legitimately seeded ceiling row after the first regeneration, and its printed remedy would delete it (found 2026-10-02 while probing §2.33's fix) — **CLOSED 2026-10-02 (rid `2026-10-02-added-row-seeding-path`)**

`workingCopyTrip` treats any working-copy difference from HEAD as suspect unless it is a **lowering**, so a
row that the generator itself legitimately measured and wrote is, from then until the commit, an `ADDED` row
relative to HEAD — and the next regeneration refuses it:

```
ADDED — rows the artifact on disk carries that the anchor never had:
  - brandNewRow (the working copy): the working copy carries 7 under a key HEAD does not have,
    so the row would be seeded as if this run had invented it

Restore it instead of arguing with it: git checkout HEAD -- .peaks/lint/gate-baseline.json
```

Measured directly (`node -e` against the shipped module, HEAD's real ceilings plus one synthetic key): the
refusal fires, and **`--seed` does not clear it** (`seedRun: true` → same refusal). So the workflow this
blocks is the one C wave 7 actually used: a slice adds a ceiling row, regenerates, then regenerates again
after adding more files before committing — the second run refuses. Worse, the remedy the message prints
(`git checkout HEAD -- .peaks/lint/gate-baseline.json`) silently discards the legitimately-added row, which
is the same class of trap as §2.33's "Regenerate it" instruction: a refusal whose documented repair performs a
different weakening.

Two properties the fix must keep, so it does not re-open §2.33: an `ADDED` key the **measurement does not
produce** is still hand-typed and must stay refused; and a key the measurement _does_ produce is the
generator agreeing with itself, which is what the row-seeding path in `compareCeilings` already blesses. The
narrow rule is therefore: consult the measurement before tripping on `ADDED`, and if the measured run yields
that key, allow it and label it `NEWLY SEEDED` as before. The printed remedy must also stop telling an
operator to `git checkout` the artifact unless the difference is really an attack — a lower row's remedy is
"the measurement decides", not "restore the file".

**Still unclosed, and worse by one slice.** §2.35's own fix grew the two files this entry says nothing
measures: `.husky/peaks-gate-baseline.mjs` 456 → 718 → **750** raw lines (+64 % on the day) and
`.husky/peaks-gate-baseline-monotonic.mjs` 265 → 536 → **662** (+150 %), a 96 % combined growth in the ratchet's
own body with no ceiling row, no eslint entry, and no prettier check able to see it — the artifact's `files`
table has no `.husky/` key at all, and `scanFileSize()` puts both paths in `outOfScopeFiles`. The drift is
already visible: `pnpm exec prettier --check .husky/peaks-gate-baseline.mjs` reports
`Code style issues found in the above file`, while `prettierUnformatted` stays **0** because that leg only
counts the four policy directories. An unmeasured directory does not fail; it quietly diverges.

Not fixed here because it needs its own acceptance criteria (red on the double-regeneration flow, green on
the hand-typed-row flow, plus a fixture where the measurement and the artifact disagree about a key's
existence), and because the workaround is documented: when a slice introduces a ceiling row, regenerate
**once** and stage the artifact immediately.

**CLOSED 2026-10-02, rid `2026-10-02-added-row-seeding-path`.** The working-copy trip is now split by what the
measurement thinks. Lifted, dropped and non-integer rows still refuse up front — before any measuring, so a
real attack costs nothing to catch — while an `ADDED`-only difference is _deferred_ and settled afterwards by
`settleDeferredAdded`: the measurement produces the same value → permitted and still labelled `NEWLY SEEDED`;
the run measures no such key → refused as hand-typed, and that is the only new text that may advise
`git checkout HEAD -- <artifact>`; the run measures the key at a different value → refused naming
`disk 7 → measured by this run 3` and the measurement, with **no** restore wording, because following it there
would delete a real row. Re-measured by the orchestrator against the shipped module on the real HEAD anchor:
the three §2.33 attacks still refuse; `ADDED` defers with `deferred=["waveNineMetric"]`; the three settle
outcomes come out permitted / refused-with-advice / refused-naming-both as specified; `CEILING_KEYS` still 13.
Unit 349/3708 → **350 files / 3715 passed / 3 skipped** (+7 = the seven arms the new file adds), and
`node .husky/peaks-gate.mjs repo` exit 0 with all thirteen rows held and ceilings byte-identical to HEAD.

Bought tradeoff, stated by the leaf and accepted: an `ADDED` row now costs one full measurement pass before its
verdict (~0.6 s in the fixture, minutes on the real repository for a hand-typed row) in exchange for not
refusing a legitimate seeding. Two residues it reported rather than folding in: the non-integer block's side
label can read "measured by this run" for a disk-side problem, and three lines of the generator (206/222/247)
are prettier-dirty from repair cycle 1 — outside every prettier scope, so no row moves, but they belong to the
§2.32 decision rather than to this slice.

**Exercised for real 2026-10-02 (rid `2026-10-02-hooks-size-rows`).** This was not left as a claimed property:
that slice seeded `fileSizeHooksOverCap` and `fileSizeHooksExcessLines` and the generator was run **twice** in
a row against the real repository before committing. Both runs exited 0, both printed the rows under
`NEWLY SEEDED`, and the ceilings and `files` tables were byte-identical between them. Had §2.35 still been
open, the second run would have refused and told the operator to `git checkout` the artifact — i.e. to delete
the two rows the first run had legitimately measured.

**CORRECTED 2026-10-02 — the CLI half of this entry was my instrument, and the correction is bigger than the
entry.** I wrote above that `peaks scan file-size --json` reports `checkedFiles: 7` while `scanFileSize()`
returns `5 + outOfScopeFiles`. Both readings are real, but they are not two views of one program: `peaks` on
this machine is `C:\nvm4w\nodejs\node_modules\peaks-loop`, a **plain directory installed 2026-09-24 02:13**
whose `dist/services/scan/file-size-scan.js` contains **zero** occurrences of `outOfScopeFiles`, while the
repository's own build (mtime 2026-10-02 00:44) contains it and prints it. The field and its semantics landed
in `src` at `c7771069` (2026-10-01 10:02, "refuse a subset as if it were the whole tree"), and it is already
pinned — `grep -rn outOfScopeFiles tests/` returns 7 hits. So remedy (1) of this entry is not outstanding
work; it was shipped the day before I measured it as missing, and I read a stale binary. Verified side by side
on the same tree: `node bin/peaks.js scan file-size --project . --json` prints `"outOfScopeFiles": []`,
`peaks scan file-size --project . --json` prints no such key at all. What remains true here is remedy (2):
`.husky/` is measured by nothing (the repo's own service puts both gate files in `outOfScopeFiles`), and the
gate body has grown 456/265 → 750/662 raw lines today under no ceiling row. Joining it is not free: at cap 300
the four `.husky` files are 1004 / 750 / 662 / 293, so `fileSizeOverCap` would go 162 → 165 and
`fileSizeExcessLines` 54,318 → 55,834 (+1,516) — raises that the monotonicity guard built three slices ago
refuses by design. The extension therefore requires splitting the three gate files first, and 11 test files
name those paths (`peaks-gate-baseline.mjs` in 9 of them, `peaks-gate.mjs` in 6), so it is a wave with a wide
pin surface, not a one-line scope edit. See §2.36 for what the stale install means for everything else I
measured today.

### 2.36 The globally installed CLI is eight days behind `src` while carrying the current version number (found 2026-10-02) — **CLOSED 2026-10-03 by the owner-approved global reinstall; see §2.52 for what the reinstall itself revealed.**

`C:\nvm4w\nodejs\node_modules\peaks-loop\package.json` says **4.0.54**; `D:/peaks-loop/package.json` says
**4.0.54**. The installed tree's mtimes are 2026-09-24 02:13, and `strict-remediation-abc` is ~90 commits and
eight days ahead of that build. So the version number does not evidence the artifact: two different programs
answer to `peaks --version 4.0.54`, and one of them is the one every skill, hook and orchestrator in this
campaign calls.

Consequences, measured today rather than argued:

- **A shipped fix looked like an open defect.** §2.32 was filed partly from `peaks scan file-size` output that
  current `src` no longer produces. Any finding phrased as "the CLI does X" in this session's backlog is
  suspect until re-read against `node bin/peaks.js`.
- **The "CLI drift" bucket needs re-triage.** Several items recorded as flag drift (`--project` required by
  `workspace init` / `request list`, `skill presence:set` needing `PEAKS_CALLER_ID`, `request init` not
  resolving the active session, `session list` having no `--project`) may be properties of the 09-24 build
  rather than of current source. §2.25 is a live example of the ambiguity: the numbered `20NN-` filename
  prefix I attributed to `request init` does not appear in `src/cli/commands/request-commands.ts` as a year
  computation, but that file does join a **bypass counter** root from `--session-id` (`:365–370`, `:444`),
  which is a plausible mechanism for a counter being read as a year. That is a hypothesis, explicitly
  unverified, and §2.25 stays open until it is tested against the repo build rather than the installed one.
- **`subagent-cleanup` (§2.29) survives the re-check.** Its diagnosis was read from repository source
  (`src/services/job/subagent-job-wrapper.ts:32` in-process `Map`, `src/cli/commands/job-commands.ts:449`
  constructing a fresh wrapper per invocation) and its behavior was measured as a _disk_ effect — six
  `cleaned: true` returns and `find -mmin -10` empty — so it is not an artifact-of-the-stale-build finding.

Fix shape, not chosen here because it is a release-process decision: the installed copy must either be a
symlink/junction to the working tree during development, or the version must be bumped by the same commit that
changes `src` (and a guard should refuse to publish when `dist` does not match `src`, which is the failure this
entry just cost a day of measurements). The minimum immediate step is a re-check pass: re-run each
CLI-shaped backlog claim against `node bin/peaks.js` and mark which ones evaporate.

### 2.37 The gate's own modules cannot be parsed by the gate's own eslint, and that hole shipped a ReferenceError (found 2026-10-02, wave 9 slice 1)

`.husky/` is now measured by two ceiling rows (§4q/§4r), but it is still invisible to the lint half of the
ratchet. All nine gate modules — the entry plus `.husky/gate/*.mjs` — fail to parse under the gate's own
invocation:

```
pnpm exec eslint --config config/eslint/.peaks-rules.cjs --no-ignore --format json   .husky/peaks-gate.mjs .husky/gate/*.mjs
→ files: 9 | with fatal: 9
  Parsing error: "parserOptions.project" has been provided for @typescript-eslint/parser.
```

Measured 2026-10-02, reproduced above. And this is not covered by the artifact's own exclusion classes:
`eslintCoverageGapFiles = 0`, `eslintSyntaxErrorFiles = 0`, `eslintNotLintedFiles = 0` all stay green because
the gate's file list comes from `git ls-files` filtered to the four policy dirs, so `.husky` is never _asked
about_ — it is not in the population that could be reported as a gap. The rows I added yesterday count its
lines and nothing reads its code.

That hole is not theoretical. Wave 9 slice 1 hoisted `stagedMode` into `.husky/gate/modes.mjs` with an import
list missing `inScope` and `reportEmpty`; `node .husky/peaks-gate.mjs staged <in-scope path>` threw
`ReferenceError`, i.e. the commit hook would have failed on the next real commit. No test catches it —
`lint-staged` runs `staged` mode only inside a live commit, and no leg spawns it with an in-scope path — and no
linter would have caught it, because of the above. A leaf ran a syntactic `no-undef` pass by hand (because I
had asked for a "0 findings" number that was unobtainable) and found it. `tsc` does not help either: `.husky` is
not in the tsconfig include set, so these files are outside the type layer as well as the lint layer.

Fixes, in ascending cost, none of them a ceiling edit: (1) make the wave's acceptance contract always run
`staged` mode against a real in-scope path — cheap, and it is now recorded in `lint-gate.md` §4r as the mode the
hook actually uses; (2) add `.husky` to an eslint project (its own tsconfig with `allowJs`, or extend
`config/eslint/.peaks-rules.cjs`'s project list) so the nine files are parseable and become a counted class
rather than a silent one; (3) run a syntactic-only eslint pass over the hooks scope inside `repo` mode and give
it its own ceiling row, mirroring what §4q did for size. (2) and (3) change the _population_, so like every
other scope decision in this file they need a daylight call — the difference from 2026-09-30 is that the
ceiling-side blindness is now fixed and the lint-side one is documented with a reproduction.

**SCOPE DECISION 2026-10-02 (a user correction, measured before it was accepted).** Option (2) as written — add
`.husky` to an eslint project — is the wide reading, and it was rejected: not every file in the repository
should be linted or size-capped, and an example scene, a benchmark harness and a git hook are three different
kinds of thing. The scoping question is not _which directory_ but **whether the code is executed**. Measured on
`43701fca`: 59 tracked JS/TS files live outside the four policy dirs — 33 under `.husky/` (run by `git commit`
itself), 2 in `bin/` (the CLI entry, run on every dogfood), 14 under `examples/video-demo/`, 2 under
`benchmarks/`, the rest root configs — and the **35 executed ones already carry 0 findings and 0 warnings**:

```
git ls-files | grep -E "^(.husky/.*|bin/.*)[.](mjs|cjs|js|ts)$" | wc -l     -> 35
eslint --no-ignore --no-eslintrc --env es2022,node   --parser-options=ecmaVersion:2022,sourceType:module   --rule '{"no-undef":"error","no-unused-vars":"warn","no-dupe-keys":"error","no-redeclare":"error"}' <those 35>
  -> exit 0, no output
```

So the cheap fix is option **(3), not (2)**: a syntactic-only leg over the _executed set_, seeded at 0, which is
precisely what three separate leaves had to remember to run by hand this week — and it drags in no examples, no
benchmarks and no type-aware backlog. `examples/` and `benchmarks/` staying out is then a written decision with a
reason, not an accident of where the directories happen to sit. One caveat from measuring it, filed as §2.41:
without `--no-ignore` the same command printed 33 `File ignored by default` warnings and exited 0, so the leg
must assert the size of the population it looked at, or "0 findings" and "nothing checked" stay indistinguishable.

_The extension filter used to count those 35 is itself the kind of boundary this entry is about:_ `.husky/pre-commit`
and `.husky/pre-push` run on every commit and every push, have no extension, and so appear in no size row, no
lint row and not in that 35-file set. An executed-code leg worth building has to enumerate **what the hooks actually
invoke** (`.git/hooks/*` and the scripts they call), not files matching an extension list — otherwise it recreates
the same blind spot one layer up, on exactly the files most able to break a commit.

**Status 2026-10-03: the option-(3) leg is DECLINED by the owner, and the decline is priced.** Offered as
「最小被执行代码腿」 with the measurements in hand — 35 `.husky`/`bin` code files under
`{no-undef, no-unused-vars, no-dupe-keys, no-redeclare}` → **0 findings, 0 warnings, exit 0**, and
`bash -n` exit 0 on both extension-less hooks — the answer was 「只需要对 …\src 和 packages/*/src
这些目录下的文件做 eslint 严格检查」, i.e. the strict legs belong to the product code and the gate's own
directory does not get a new one. See §2.42 for the criterion change that came out of that, and
`lint-gate.md` §4w for the number the decline costs (nothing, today, because the population is already
clean). The `parserOptions.project` hole itself (the 9 gate modules that cannot be parsed by the gate's
own config) is **not** closed by this — it is simply no longer scheduled to be closed by a new leg.

### 2.38 `peaks job` cannot grow a job's slice list after init, so an incrementally-planned wave cannot be recorded truthfully (found 2026-10-02, wave 9; **CLOSED 2026-10-19 — `peaks job add-slice` appends to an existing ledger**)

`peaks job init --job-id 2026-10-02-c-wave9 --slice-list <one id>` created the wave ledger with `total: 1`.
Recording slice 2's completion then failed by name:

```
peaks job checkpoint --job-id 2026-10-02-c-wave9 --slice-id 2026-10-02-wave9-monotonic-split --state done --commit-sha 36e8bb53
  → ok:false  code:SLICE_NOT_FOUND
peaks job progress --job-id 2026-10-02-c-wave9 → {done: 1, total: 1, currentSlice: "slice-2", lastCommitSha: "5ec45df7"}
```

The subcommand set is `init / status / rotate-now / subagent-cleanup / checkpoint / block / continue / resume /
progress / handoff / karpathy-cost-check`, and none of them adds a slice to an existing job. So a wave that is
discovered one slice at a time — which is what §4r/§4s describe, since each split's findings shape the next —
either under-reports its own ledger or gets a separate job per slice, which is what I did for the single-slice
rids (`2026-10-02-file-size-excess-row`, `2026-10-02-added-row-seeding`). Note also that `currentSlice` reads
`slice-2` on a job whose only registered slice is done: the progress mirror's label does not follow the
checkpoint it just accepted, so nothing in that artifact should be read as evidence about the tree.

Two fixes, both small: an `add-slice` (or `init --extend`) that appends to `state.json`, and a checkpoint that
records an unknown slice id rather than refusing, since the campaign's own rule is that the ledger is a log of
checkpoints and not evidence about the repository. The workaround for now: one job per slice, and treat
`job progress` as advisory.

**Reproduced from scratch by the orchestrator 2026-10-03 (rid `2026-10-03-job-ledger-truthfulness`), on HEAD
`1c0f51aa`, in a `mktemp` repo with one real commit — and the third defect is not a stale label, it is the
cause of the first.** Commands run and exit codes captured to files, never through a pipe; measured with
`node bin/peaks.js`, not the PATH install (§2.36 — though that one is now current):

```
peaks job init --job-id probe --slice-list slice-1 --session-id s1                    → exit 0   (id stored as slice-001)
peaks job checkpoint --slice-id slice-2 --state done --commit-sha 0b79886 --session-id s1
    → exit 1   SLICE_NOT_FOUND: no slice "slice-2" in job probe; valid ids: slice-001 (slice-1)
peaks job checkpoint --slice-id slice-1 --state done --commit-sha c6de09a9 --session-id s1
    → exit 0   ← ACCEPTED. `git cat-file -e c6de09a9^{commit}` → "Not a valid object name"
peaks job progress --job-id probe --session-id s1 → exit 0
    { "done": 1, "total": 1, "currentSlice": "slice-2", "lastCommitSha": "c6de09a9" }
    next: Next: slice #2 of 1 (slice-2)
```

Three things this pins down, and the third one changes what "fixed" means:

1. **D1 is real**: an undeclared slice cannot be recorded, and nothing adds one.
2. **D2 is real and worse than "not validated"**: the bogus sha is not merely accepted, it is echoed back as
   the job's `lastCommitSha` — so the ledger's own output points at an object that does not exist, which is
   the one thing a ledger must never do.
3. **D3 is the mechanism behind D1, not a cosmetic label.** `progress` synthesises `currentSlice` as
   `slice-<done+1>` and prefixes it with `Next:`. `slice-2` was never registered; a user doing exactly what
   the tool advises gets the `SLICE_NOT_FOUND` above. The pair of messages contradicts itself in one round
   trip — `checkpoint` says the only valid id is `slice-001`, `progress` says the next one is `slice-2` — and
   `slice #2 of 1` is self-contradictory arithmetic.

**Retracted, on the strength of the above: this entry's own earlier proposal to make `checkpoint` "record an
unknown slice id rather than refusing" is wrong** — refusing an id that was never declared is correct
behaviour and the ledger's only defence. Delete that idea; the bug is `progress` **inventing** ids, and the
entry above is the second case this week where a fix written into the backlog in the same breath as a finding
turned out to point the wrong way once the thing was run.

**Acceptance criteria for the slice (all three, as one behaviour, not three patches):** (a) a slice can be
appended to an existing job, idempotently, refusing empty/duplicate labels; (b) `checkpoint --commit-sha`
verifies the sha resolves before writing, and refuses without touching the ledger; (c) `progress` reports
**only** registered slices and, when there is no next one, says "no further slice is registered — run
`job add-slice`" instead of naming an id that does not exist. The regression that proves the coupling is
(c)+(a) together: after a refusal like the one above, following the tool's own `Next:` line must reach a
command that succeeds.

**CLOSED 2026-10-19 — `peaks job add-slice` exists and appends.** The subcommand set this entry
enumerated is stale. `peaks job add-slice --job-id <jid> --slice-label <label>` registers one more
slice on an existing job, is idempotent for a label the job already carries, and re-mirrors
`progress.json` so `total` follows the ledger (`src/cli/commands/job-add-slice-command.ts`).
Measured against the source CLI on a scratch job: `job init --slice-list slice-1` reported
`sliceCount: 1`, then `job add-slice --slice-label slice-2` returned `added: true, total: 2`. The
second half of the proposed fix — "a checkpoint that records an unknown slice id rather than
refusing" — was **not** adopted; the ledger remains strict and a caller must add the slice first.
That is a design choice, not a regression, and the workaround this entry names (one job per slice)
is no longer necessary.

### 2.39 A killed leaf left a comment in the shipped source claiming a proof no test performs (wave 9 slice 3, aborted by quota 2026-10-02) — **CLOSED 2026-10-02 (rid `2026-10-02-wave9-generator-split-repair1`)**

Slice 3 (`.husky/peaks-gate-baseline.mjs`, 799 raw, +499) died from **daily usage quota**, not the turn limit:
121 tool calls, 72 minutes, and unlike the turn-limit deaths it produced **no envelope at all**. Its tree was
substantial and mostly sound — a 96-line entry plus ten siblings (largest 205, all ≤ 300), 19 changed files,
+1,297/−765 — and because a shape-change split was the honest option here (the file is a top-level-`await`
script), the multiset line-diff shows what that costs: 24 lines with no home and 274 added, all of them imports,
`const ROOT`-style bindings and wrapper functions, i.e. **not** the clean 648/648 verbatim result slices 1 and 2
got. So the load-bearing evidence had to be behavioral equivalence against `git show HEAD:` of the same
generator, run over one fixture state, comparing produced artifact bytes and stderr.

It is in the source, in the entry's own header comment:

```
Proven behaviourally in a fixture repo against
`git show HEAD:.husky/peaks-gate-baseline.mjs`: same artifact bytes and same
stderr for the seed path and for all three §2.33 attacks.
```

**No such arm exists.** `tests/unit/lint/baseline-split.test.ts` (204 raw, the file it did write) has seven
arms, and every one is structural: exactly one module carries the ceiling rows, a PLANT arm refusing a second
copy, indentation-tolerance of an anchor, walked staging that "grows when a module appears with no list edited",
and that every sibling the entry imports loads. Grepping it for `git show`, `HEAD:`, `byte`, `identical`,
`stderr` returns one hit, and it is the `HEAD_REF` path constant, not an assertion. Either that proof lived in a
scratch script that died with the session, or it was never run — my sequencing put G2/G3 last, which is the
order that gets cut off.

The independent check I could still run found one hard defect the leaf never reached:
`pnpm exec tsc -p tsconfig.json --noEmit` → exit 2, one error in its own test file
(`baseline-split.test.ts:73` — a `.map()` producing `(string | undefined)[]` where `string[]` is declared).

Why the comment is the finding, not the tsc error: this is §2.27's shape one layer down. A generator wrote "every
ceiling may only go DOWN" into an artifact no code enforced; now a source header states _"Proven behaviourally"_
about a claim no test makes, and it will be read as evidence by the next person, who will not re-run a proof
they believe was run. Prose inside a shipped file asserting verification is the most durable kind of unverified
claim, because it survives the session that could have disproved it.

**State and how to resume.** Nothing was committed. The whole slice is preserved twice —
`.peaks/_runtime/2026-09-29-session-b7cf21/rd/scratch/w9-slice3.patch` (113,553 bytes, `git apply`-able,
verified by a clean `--check --reverse` against the tree it was cut from) and a 12-file copy under
`…/scratch/w9-slice3-files/` — and the working tree was restored to `36e8bb53` and re-verified green
(`file-size` leg exit 0 with hooks at their slice-2 values 2 / 610, `tsc` exit 0). To finish it: apply the patch,
fix the one type error, then **write the equivalence arm red-first** (fixture repo, HEAD's generator vs the split
one, same state, artifact bytes equal except `generatedAt`, stderr equal for the seed path and for each of the
three §2.33 attacks) before any of it is trusted or committed. Rule taken from it: a leaf's claim that something
was proven is accepted only as a test that exists and runs; a comment saying so is treated as the assertion to be
tested, never as its evidence.

**CLOSED 2026-10-02 (repair cycle 1, rid `2026-10-02-wave9-generator-split-repair1`).** The claim was made
true before anything was trusted. `tests/unit/lint/baseline-split-equivalence.test.ts` (476 raw, 11 arms) runs
two fixture repos with identical inputs — one the generator from `git show HEAD:.husky/peaks-gate-baseline.mjs`
plus its real dependency closure (`-file-size.mjs`, `-baseline-monotonic.mjs`, `.husky/monotonic/*`), one the
split entry plus `.husky/baseline/*` — with byte-identical stubs for eslint/tsc/detector/census and real
prettier, comparing exit code, artifact bytes modulo `generatedAt`, stdout and stderr across five states: the
seed path, the legitimate second run, and the three §2.33 attacks. Each arm carries an explicit reference-side
verdict so two crashes cannot agree their way to green. Three mutation controls prove it able to fail: dropping
a refusal in `anchor.mjs` reddens exit code and bytes, reflowing the refusal sentence in `paths.mjs` reddens
**only** stderr, changing one word of a note in `artifact.mjs` reddens **only** bytes — each restored in
`finally` under a byte-equality assertion, plus an out-of-band working-tree mutation that went red (3 failed /
2 passed) and came back to sha256 `7992c749e185ef3b…`. The header comment now cites that file, and the one clause
that could not be measured was measured instead of trusted (`FS_CEILING_KEY`: one hit at HEAD:64, absent from the
whole generator set).

Two inherited defects the repair found, neither visible to any check that existed. The slice was **not green**:
8 arms red, 7 of them because `baseline-monotonicity-seeding.test.ts` injects a seeded ceiling row computed from
`scope.length`, while after the split the rows are assembled in `buildCeilings(…)`, which never binds `scope` —
`ReferenceError: scope is not defined` at `.husky/baseline/artifact.mjs:80`, reachable only through a fixture
path no gate runs. And the same edit pushed a leg to five parameters where HEAD had four, which would have moved
`eslintFindings` 2768 → 2769 at convergence. Both fixed; `tsc` exits 0, the two affected directories are
**283/283** after seeding. The guard then caught a third thing by itself: `prettierUnformatted 0 → 1` from one
un-formatted helper (`tests/unit/standards/_file-size-cap-scan.ts`) — this entry's own failure mode, now
refused rather than committed.

### 2.41 eslint ignores dot-directories by default, so a hand-run lint over `.husky/` reports success having checked nothing (found 2026-10-02 while scoping §2.37; **FIXED 2026-10-19 — rid `rid-lint-population-report`**)

```
eslint --no-eslintrc … .husky/peaks-gate.mjs …            → 33 warnings "File ignored by default", exit 0
eslint --no-ignore --no-eslintrc … the same 35 files      → exit 0, no output (0 findings, genuinely checked)
```

Two facts in that pair. The first is a silent no-op: a maintainer trying to check the gate's own code gets a
green-looking run that examined nothing, because eslint skips dot-paths unless told otherwise — and the repo's
gate code lives entirely in one (`.husky/`). The second is that the real problem set is small and currently
empty, so the check costs nothing to keep at zero.

Why the ratchet did not see the first: `eslintNotLintedFiles = 0` and `eslintCoverageGapFiles = 0` are computed
over the gate's own `git ls-files` list, filtered to the four policy dirs. A file outside that list is not
"unlinted", it is **unasked**, and no ceiling can distinguish a clean population from an empty one. This is the
same hole the file-size rows had before §4q (an over-cap `.husky` file was not "under the cap", it was never
counted) and the same one §2.32's CLI finding was about (`checkedFiles` conflated considered with measured).

Fix shape, once, generic: **any leg that reports a count of findings must also report the size of the population
it looked at, and refuse when that population is 0 without an explicit opt-in.** The census already does this
(`scope.countedFiles`, plus a refusal for an empty or missing hooks dir); the lint legs do not. Apply it to the
proposed executed-code leg the day it is written, and to `peaks lint check`'s per-directory summaries if the
next audit finds a directory that can vanish from them.

**FIXED 2026-10-19 (rid `rid-lint-population-report`).** A requested dot-path scope now adds
`--no-ignore` (and `config/eslint/tsconfig.lint.json` includes `.husky/**/*`), so `.husky` is examined:
`checkedFiles` 57 for the directory and 1 for the single-file probe, `ignoredFiles` 0. The lint result
carries `checkedFiles` / `ignoredFiles`; an examined population of 0 refuses with `EMPTY_SCOPE` unless
`--allow-empty`, and `lint baseline` refuses before writing. An "ignored" message is a skip, not a
finding. The default scope is unchanged. Baseline regen: `eslintFindings` 1704 → 1703 (a descent),
`eslintErrors` held, with new rows for `eslint-report.ts` and `lint-baseline-command.ts`. The RD's
first version raised the ceiling; QA sent it back, and the repair extracted the over-long functions.

### 2.42 The lint scope itself was narrower-proof than the ratchet: a rescope lowers every ceiling with zero work done, and the missing-row rule makes the exempted files _stricter_ (owner decision 2026-10-03; CLOSED 2026-10-03, rids `2026-10-03-w10-rescope-a` + `…-repair1`)

The owner replaced the criterion. What gets strict checking is now "the code that is the product":
`src/**` plus `packages/*/src/**` (943 files), not "the four policy dirs" (1,495). Verbatim:
「只需要对 …\src 和 packages/peaks-loop-internal-runtime/src 和 packages/peaks-loop-mut/src 和
packages/peaks-loop-shared/src 和 packages/peaks-loop-shared-channel/src 这些目录下的文件做 eslint
严格检查，tscheck，prettier 格式化，push 的时候做单元测试检查就行」, preceded by
「整体看下，不是使用文都需要 lint 等检查的」.

Measured consequence on `d4613a62`, partitioned from the artifact's own per-file rows:

| row                   | now   | in scope | leaves the enforced view     |
| --------------------- | ----- | -------- | ---------------------------- |
| `eslintFindings`      | 2768  | 2130     | 638 (tests 567 / scripts 71) |
| `eslintErrors`        | 971   | 812      | 159                          |
| `fileSizeOverCap`     | 162   | 127      | 35 files                     |
| `fileSizeExcessLines` | 54318 | 40761    | 13557 lines                  |
| files measured        | 1495  | 943      | 552                          |

Two defects this exposes in the machinery, neither of which is the owner's call:

1. **The monotonicity guard compares values and is blind to the population that produced them**
   (§2.27's shape through a new door). A regeneration after a scope edit reports
   `2768 → 2130` as an improvement, is allowed by the guard because it is a _decrease_, and re-anchors.
   Required: the anchor comparison reads `scope.dirs` + the measured-file count as well as the
   ceilings; a scope change refuses without an explicit `--rescope`; with it, the out-of-scope totals
   are carried as **shadow rows** (measured and printed, never in `CEILING_KEYS`).
2. **`.husky/gate/ratchet.mjs:46` reads "no baseline row" as "NEW FILE, must be clean outright".** So
   dropping 552 rows without moving `inScope` in the same step converts every commit that touches a test
   file into a false red. `inScope` → `scopeDirs()` → `baseline.scope.dirs`, so the two do share one
   file, and the exemption must be **printed** (a silent skip is §2.41's hole re-opened).
3. Six spellings of the scope rule exist (`.husky/baseline/paths.mjs:23`,
   `scripts/lint/lint-file-list.mjs:48`, `src/services/scan/file-size-policy.ts:56`, and three copies
   inside tests, two of them observed by nothing). The rule must end up editable in one place, with
   `lint-file-list-parity.test.ts` extended to observe it, and with an arm proving a _new_
   `packages/<x>/src/` file joins the scope without anyone editing a constant.

Also resolved by this entry, as decisions rather than oversights: **§2.37's executed-code syntactic leg
is declined** (price measured before declining: 35 files, 0 findings, 0 warnings; `bash -n` 0 on both
shell hooks; `shellcheck` absent). The `.husky` size rows **stay** at 0/0 — wave 9's only remaining
guard, and it costs nothing. The `tsc` leg **stays** as `tsconfig.json` (src ∪ tests, ceiling 0):
narrowing it saves nothing today and would remove type checking from 497 files vitest never type-checks.

**What the boundary move actually cost, measured on the tree at 04:00Z** (first leaf killed by the
150-turn ceiling, 191 tool uses / 50 min, no envelope; `…-repair1` continuing it). The machinery landed —
29 modified + 7 new files, artifact regenerated to 943 rows with
`scope.rule: "src/** + packages/*/src/**"`, ceilings `2130 / 812 / 127 / 40761`, a `shadow` block of
`{measuredFiles: 552, eslintFindings: 643, eslintErrors: 164, fileSizeOverCap: 35, fileSizeExcessLines:
13557}`, and `gate repo` holding every row while printing three scope sentences (the 943 it checks, the
1495 the census still counts on purpose, and the `out-of-scope (not gated, owner decision 2026-10-03)`
line). Two costs showed up only by running things:

1. **A pre-existing invariant assumed one population.**
   `tests/unit/standards/file-size-cap.test.ts`'s `one scope, counted four ways` and
   `records a baseline entry for every file the census counts (F4)` both encoded
   _census population == artifact population_; with 1495 vs 943 they fail with a 552-path message.
   Deleting them would be clearing a gate by surrender. The replacement is stricter, because it also
   constrains the accounting: every in-scope file has a row, **and** the rowless files are exactly the
   population `shadow` claims (count `== shadow.measuredFiles`, each rooted in `shadow.scopeDirs`, and
   `rows + shadow.measuredFiles === census.scope.countedFiles`). An omission is legal only when it is
   paid for in the shadow. Controls both directions, or the arm is decoration.
2. **The first debt the shadow caught was created by the slice that created the shadow.** Summing the
   pre-rescope artifact over the same 552 files gives 638 / 159; the new shadow reads 643 / 164. The +5
   is `@typescript-eslint/unbound-method` × 5, all in files the implementing leaf edited —
   `file-size-excess-gate-leg.test.ts` (3, @171/@301/@305), `file-size-gate-leg.test.ts` (1, @265),
   `file-size-hooks-seeding.test.ts` (1, @330) — every one of which carried `0` in HEAD's artifact, and
   **no ceiling can now see them**. That is not an objection to the owner's ruling; it is exactly why the
   exempt population has to stay measured and printed rather than merely unenforced.

**Both landed the same day** (`…-repair1`, and the orchestrator re-ran each of them). Item 1: the two arms
now demand the stricter accounting — `inScopeMissing` / `unaccounted` / `countProblem` as three distinct
kinds, with planted-defect controls in `tests/unit/standards/scope-shadow-coverage.test.ts` (an in-scope
row dropped → red; an omission the shadow does not claim → red; the same omission classified differently
when the boundary flips; an absent-or-malformed `shadow` block throws rather than reading as zero) and the
real repository held to `rows + shadow.measuredFiles === census.scope.countedFiles` (943 + 552 = 1495).
Item 2: the 5 findings were **paid** (method references typed as property signatures at the three destructure
sites), eslint over those files → exit 0 with no output, and the artifact regenerated through
`--rescope` so `shadow` reads exactly **638 / 159 / 35 / 13557** — identical to the independent partition.
What remains true is the residue, not the number: five findings appeared in an unenforced population within
a single slice, and the only reason anyone saw them is that the shadow row exists.

### 2.43 `silent-warning` has only ever scanned `src/`, so 17 swallows in the shipped `packages/*/src` were never counted, and admitting them raises two ceilings (found 2026-10-03 while mapping the owner's scope; CLOSED 2026-10-03)

The leg prints its own population, which is why this is knowable at all: `905 file(s) scanned`. The
owner's scope is 943. The missing 38 are exactly `packages/*/src` (17 + 11 + 5 + 5), and measuring them
with the same detector, same day:

```
node .husky/peaks-gate.mjs silent-warning <the 38 packages/*/src files>
  silent-warn return-null   8   (ceiling 41)
  silent-warn empty-catch   9   (ceiling 59)
```

So the repo-wide rows are 41/59 while the shipped code contains 49/68. Fixing this _raises_ ceilings,
which the monotonicity guard exists to refuse, so it cannot ride along with §2.42's narrowing — it needs
`--rescope` to exist first, so that "this number moved because the boundary moved" is a different,
stated event from "this number moved because the code did". Order: land §2.42, then widen this leg and
name the 17 sites, then descend them as ordinary debt.

**CLOSED 2026-10-03 (`2026-10-03-silent-warning-scope` + `…-repair1`), and the widening is not what the
entry should be remembered for.** Three things came out of it:

1. **The fix is not `SCAN_ROOTS = ['src', 'packages/…/src']`.** The leg now receives the _same tracked list_
   every other leg receives (`.husky/peaks-gate-silent-warning.mjs`, fed from
   `scripts/lint/lint-file-list.mjs`), because a filesystem walk of a directory list can see untracked files
   and cannot see that it disagrees with the gate; the `905 vs 943` footnote became a population-equality
   **refusal**, and the leg prints `… 943 file(s) scanned, == the enforced scope`. The artifact records how
   that number was produced — `scope.silentWarning: {source: "git ls-files <scope dirs>", scannedFiles: 943}`
   — a count with its source, per §2.41.
2. **A ceiling rise was made attributable to a boundary rather than to code.** `scopeTrip` used to compare
   `scope.dirs`; that cannot express "one _leg_'s population moved", so the guard was extended to the whole
   `scope` block (`.husky/baseline/leg-scope.mjs`), with an absent prior population read as **unknown, never
   zero**. With that in place 41 → 49 and 59 → 68 went through `--rescope` and through nothing else: the
   no-flag run exits 1, names the leg and both counts (`unknown → 943`), ties the two-row rise to it, and
   leaves the artifact byte-identical (`sha256 85e8534…884f` before and after).
3. **§2.46's new warning paid for itself on its first day.** The same run reported
   `shadow.measuredFiles 558 → 561`, and the +3 traced exactly to the three `tests/unit/lint` files the
   _previous_ commit (`a20dcd7e`) had added to the index — the staleness §2.46 was written about, reproducing
   one commit later and being caught by the mechanism built for it. Every other shadow row and all thirteen
   unrelated ceilings came out byte-identical; `CEILING_KEYS` is still fifteen.

The descent list, unchanged and deliberately unfixed: 16 of the 17 in
`packages/peaks-loop-mut/src/services/agent/ecc-cache-service.ts` (lines 145, 204, 292, 320, 430, 459, 491,
500, 545, 576, 646, 702, 718, 733, 816, 832) and one in
`packages/peaks-loop-internal-runtime/src/vendor/progress-line.ts:67`. The first is also the only `packages`
file over the size cap (837 raw, +537), so the wave that takes it apart owes both rows at once — that is a
wave 11 target, not a loose end.

_Two premises in my own brief were wrong and the leaf corrected them, which is the only reason they are not
in the shipped text: arrival was 16 modified + 4 untracked files, not "12 + 4"; and the unknown-vs-zero
posture I attributed to a `shadowBlock()` in `_rescope-projection.ts` actually lives in `legScopeMoves`
(a `from === null` record is a move, never "equal")._

### 2.44 A doc that describes a gate is not the gate: `lint-gate.md` §2 described a push hook that had not existed for ten days (found 2026-10-03) **WON’T FIX — frozen 2026-10-03 by the owner (meta layer closed; see lint-gate.md STATUS).**

`.peaks/docs/lint-gate.md` §2 said `pre-push` runs `peaks-gate.mjs repo` then `pnpm test:unit`, and that
`tsc` "runs on push". `.husky/pre-push` has since slice B5 (2026-09-23) run `peaks-gate.mjs changed` then
`pnpm test:changed`, and `repo` mode (the only place the whole-program `tsc` lives) runs in CI. The hook
file itself carried the correction _and the measurements_; the doc carried the stale version, and the
campaign's own §4n/§4p/§4q sections cited §2 as the design description. Corrected by hand today.

Candidate fix, and note the direction, because §2.28 is the cautionary tale for this exact shape: the pin
must read **doc → hook**, i.e. extract the command lines from `.husky/pre-commit` and `.husky/pre-push`
and assert the doc's table names each of them, so the authoritative artifact is the source of truth and
the prose is the thing on trial. The reverse pin (a hook asserting a sentence in a doc) is what §2.28
found to be 86% blind, and would be worse than nothing here.

### 2.45 The cap-wiring guard identifies "who enforces the file-size cap" by FILENAME, so a rename evades it and honest files get renamed to dodge it (measured by `…-repair1` 2026-10-03, verified by the orchestrator the same day) **WON’T FIX — frozen 2026-10-03 by the owner (meta layer closed; see lint-gate.md STATUS).**

`tests/unit/standards/file-size-cap.test.ts:197` — `defines the cap in one file: no second copy, and every
cap-enforcer reads it` — picks its subject set with:

```
_file-size-cap-scan.ts:79   const CAP_ENFORCING_NAME = /file-size|size-cap/;
                    :78     /** A file whose name says it enforces the file-size cap must READ the policy. */
                    :289    "The file set is the walk filtered by NAME, not a hand-maintained list"
```

Both failure directions are live today:

1. **Evaded by naming.** The defect this arm was written to prevent was a second copy of a size threshold
   in `src/services/scan/file-size-scan.ts` (`DEFAULT_FILE_SIZE_THRESHOLD = 800`). A file that copies the
   cap and is named `linecount-scan.ts`, `big-file-check.ts` or `size-guard.ts` is not in the arm's
   population at all — it is not "an enforcer that failed to read the policy", it is an enforcer the arm
   never asks about. §2.41's sentence applies verbatim: over a name-filtered population, "clean" and
   "unasked" are the same output.
2. **It is already constraining honest files.** `rid 2026-10-03-w10-rescope-a-repair1` hit it (log
   `02-r1-arms-and-controls.txt`, exit 1 on its own new control file) and recorded the workaround as a
   deviation instead of swallowing it: a file enforcing the new **two-population** rule _through the
   gate's own partition module_ is reported as "a file-size-cap file that does not import the policy", so
   the wave's control modules were named to avoid the regex. **A guard that changes what an unrelated file
   is called has been used as a proxy** — §2.28's class, one layer down, and the reason the repo now
   contains `_scope-shadow-coverage.ts` where `file-size-shadow-coverage.ts` would have been the honest name.

Fix shape, with precedent in this repo's own history: select subjects by **what the file does**, not by
what it is called — the same move the wave-5 task graph used when it grepped `readdirSync` + `length`
comparisons to find counted directories. The population should be every in-scope file containing a numeric
literal compared against a line/size count, or reading any `FILE_SIZE_*` symbol from anywhere; the arm then
asks the ordinary question of _that_ set — does it import the policy module. A copy of `300` must be caught
whether or not the file has a suggestive name.

Cost, stated rather than hidden: the name filter is cheap and deterministic; the behavioural filter yields
candidates a maintainer must classify, some of which will be innocent (that is what the `readdirSync`
sweep produced too). The alternative is a guard whose entire blind spot is "call it something else", and
this entry is the second time this campaign has found a guard keyed on a proxy rather than on the thing.

### 2.46 The `shadow` block has no ratchet, no staleness guard, and its own number was six files short the day it shipped (found 2026-10-03 by re-running the generator after the rescope commit)

Re-running `.husky/peaks-gate-baseline.mjs` on the freshly committed tree — same tree, nothing edited but
the commit itself — moved three numbers and **only** three:

```
"measuredFiles": 552 -> 558    "eslintFindings": 638 -> 639    "eslintErrors": 159 -> 160
(no ceiling line moved; `gate repo` still exit 0)
```

Two facts, one benign-but-hidden and one structural:

1. **The artifact is measured against the INDEX, so it is always a snapshot of the pre-commit tree.** The
   six missing files are this slice's own six new `tests/unit/**` modules: at the 04:19 generation they
   existed on disk but were untracked, and `git ls-files` does not list what is not in the index. For the
   _enforced_ rows the campaign already pays for this — §2.35's `settleDeferredAdded` exists precisely
   because an ADDED file's row could not be judged before it was committed. Nothing equivalent was built
   for the shadow, so the number the world reads for "what the boundary stopped watching" was understated
   on arrival, and the regeneration that corrects it is not the artifact anyone reviewed.
2. **The shadow can never be laundered, and can therefore also never be refused — which is by design and
   so needs a voice.** Shadow keys sit deliberately outside `CEILING_KEYS` (and the canonical-key check is
   set equality, so they cannot leak into the ratchet), because the owner's 2026-10-03 ruling means 558
   exempt files are measured, not gated. The consequence stated plainly: the exempt population may grow by
   any amount forever and the only signal is a diff nobody is obliged to read. §2.41's sentence applies —
   a reported number with no reaction attached is one step from an unreported one.

Fix shape — **announce, do not gate** (gating would contradict the owner's decision; silence is what §2.41
warns about). When the shadow rises between `HEAD` and the current run, the generator prints a distinct
warning line naming each moved key and its delta (`shadow moved up: eslintFindings 638 -> 639 — the
boundary exempts it; nobody fixed it`), keeps the exit code it would have had anyway, and writes nothing
extra. Arms: a fixture planting a shadow rise → the sentence appears **and** the exit code is unchanged (so
the warning cannot rot into an accidental refusal); a fixture planting a shadow fall → no warning. Rider,
one arm and cheap: `generatedAt` is the only field that is _supposed_ to move when the generator is
re-run on a clean tree, so assert exactly that in the rescope-guard test — and note that this single arm
is what would have caught fact 1 before the commit instead of after it.

**Rider landed the mechanism (`…-shadow-move-rider`, 36 tests / 3 files green on re-measurement, including
`@slow` arms for the exempt-file-entering-the-index rise and for the second-run convergence to equal).**
The generator now prints, on stderr only: an `inactive` line when HEAD has no shadow to compare against,
one `shadow unchanged: 558 files, 639 findings, …` comparison line, one `WARNING: shadow moved up: <key>
a -> b — the boundary exempts it; nobody fixed it` per risen row (annotated `(the boundary moved this run
— --rescope)` on a rescoped run), and nothing at all on a fall. Two hard properties are arm-tested rather
than asserted in prose: the exit code is identical to the same decision computed without the warning, and
the artifact's key list and `ceilings` bytes are unchanged.

### 2.47 An equivalence projection with no bounding arm is a channel for declaring any future behaviour "equivalent" (found 2026-10-03 while reviewing the §2.46 rider) — **CLOSED the same day (`…-shadow-move-rider-repair1`)**

`tests/unit/lint/_rescope-projection.ts` carries this sentence in shipped test machinery:

> `…so the arms that assert the projection is small live next door…`

They do not exist. `projectStderr` is _applied_ on both sides of
`baseline-split-equivalence.test.ts` (`:209`, `:470`) and nothing anywhere constrains what it may remove:

```
/^(?:WARNING: shadow moved up: |shadow-move check: |shadow unchanged: |shadow moved down: | {2}compared: this run ).*\n/gm
```

Why that is not a cosmetic gap: the test it serves is the one whose entire purpose is proving the split
gate behaves like the pinned 799-line monolith — the campaign's chosen defence against a refactor that
changes behaviour silently. A normaliser is the escape hatch of such a proof, and an _unbounded_
normaliser is the proof's negation: a future generator that prints a different decision under any of
those five prefixes is silently declared equivalent, and the file still prints green. §4u named the
defect precisely — **a comment inside shipped source claiming a test exists is the claim under test, never
evidence for it** — and this is that defect reappearing in a slice whose parent closed it.

Required arms (being implemented as `…-rider-repair1`):

1. **not over-broad** — plant a sentence that is not on the declared list (a real decision sentence, e.g.
   `REFUSING to write`) and show the projection leaves it, so the two sides differ and the equivalence
   claim goes red;
2. **not stale** — every regex alternative must correspond to a line the current generator can emit, read
   out of `.husky/baseline/rescope.mjs` rather than re-typed, so a prefix that exists only in the
   projection fails the arm;
3. while in the file — the header says "three declared surfaces" and lists four; a header whose own
   arithmetic is wrong teaches the next reader to treat the rest of it as decoration.

The generic lesson, which is the third time this campaign has met the same shape: **any projection,
normalisation, waiver or `skip`-like device inside a guard needs an arm that bounds how much it may
erase**, in the same way a ceiling needs a zero-floor arm and a count needs a population arm (§2.41).
Without one, the guard's strictness is whatever the filter happens to match that day.

**CLOSED the same day (`…-shadow-move-rider-repair1`).** `tests/unit/lint/rescope-projection-bounded.test.ts`
(175 lines) bounds it, and the way it does so is the part worth copying: it **executes**
`.husky/baseline/rescope.mjs`'s emitters to enumerate the lines the generator can actually print, instead of
re-typing them, then checks the regex alternatives and the emitted set for **set equality in both directions**
— a regex branch earning its keep from no emitted line fails ("a silently-widening projection"), and a newly
emitted shadow sentence that the projection does not cover fails. Separately, a planted real
`REFUSING to write` sentence must **survive** `projectStderr`, so a refused run and a clean write can never
be projected into agreement. The header's false claim now names this file and its arms, and the
"three declared surfaces" that listed four items is corrected in both places.
Falsifiers were demonstrated by mutating the regex three ways (widen to swallow `REFUSING`, add a branch
nothing emits, drop a branch something does) with the red text recorded in the repair1 envelope and logs in
`.tmp/`. One honest limit, recorded rather than glossed: the orchestrator could not reproduce those three
reds itself, because reproducing them requires editing a test file and the campaign forbids the orchestrator
from writing tests — so that leg stands on the leaf's captured failure output, which is exactly the kind of
claim this section is about.

### 2.50 §2.43's scope trip cannot tell "we started watching more" from "we redrew the boundary", and that blocked the first honest descent slice (found 2026-10-03 by `…-w11a-ecc-cache-split`, reproduced by the orchestrator) — **CLOSED 2026-10-03 (`2026-10-03-scope-growth-vs-shrink`)**

`scopeTrip` was widened in §2.43 to compare the whole `scope` block, so a _leg's_ population change is a
boundary event. Correct for its own case — and too blunt: it fires on **file counts moving inside an
unchanged rule**, which is what ordinary work does.

The first slice to hit it was a pure descent. `packages/peaks-loop-mut/src/services/agent/ecc-cache-service.ts`
(837 raw, cap 300) was split verbatim into 8 modules ≤163 lines; the watched scope grows 943 → 950, and every
ceiling it would re-anchor goes **down** (`fileSizeOverCap` 127 → 126, excess 40,761 → 40,224, `max-lines`
stops firing on the monolith). Reproduced, not reasoned:

```
gate staged <new sibling>          → exit 1: NEW file … has 4 lint finding(s)   [inherited debt read as fresh]
generator, siblings staged         → exit 1: SCOPE CHANGE without --rescope … measured files 943 → 950
```

Those two facts compose into a lock: the siblings can only get baseline rows from a successful regeneration,
and the regeneration refuses because the population grew. Passing `--rescope` would open the lock and spend
the word: §2.42 exists so that `--rescope` means _"the owner redrew the boundary"_, and a flag stamped on an
ordinary split means the next reader can no longer tell the two apart.

**The accompanying near-miss, which is the part worth keeping.** The slice's leaf, following the brief's
ordering, regenerated while the siblings were still **untracked**. `git ls-files` is the index, so that run
measured a scope of 943 files that no longer contained the moved code, and wrote `silentWarning 42 / 59` and
`eslintFindings 2114` — numbers true only of a tree that does not exist. Committing it would have shipped a
baseline its own commit violates (real values 49 / 68), i.e. a **false** descent. Caught only because the
envelope quoted both orders; the artifact was restored to `HEAD` before anything was committed.

**Decided by the owner 2026-10-03: distinguish growth from shrink.** The trip requires `--rescope` when
(a) the rule text, the `dirs` set, or the extensions changed, or (b) **any file that was in scope at `HEAD`
left it** — the shape that covers a rename out of `src/` to escape a ceiling, and, acceptably, honest
deletions too. Pure growth needs no flag: a larger watched population can only _raise_ measured counts, and
the ordinary monotonicity rule refuses any rise regardless of the flag, so the ratchet is not what is being
relaxed — the ceremony is. Safety rests on the direction, which is why (b) is computed as a **set**, not as a
number: `950 > 943` is a growth claim, `943 − 950` is not the only way to lose coverage.

Fix shape: `.husky/baseline/leg-scope.mjs` / `rescope.mjs` gain a leaving-set computation between HEAD's
in-scope file list and the run's; the refusal message names which files left; the growth path prints
`scope grew: 943 -> 950 (7 entered, 0 left the scope)`. Arms: growth → no-flag succeeds; one file renamed
out of `src/` → refuses and names it; rule text edited → refuses (existing); ceilings rising under growth →
still refused as RAISED, which is the arm that proves the relaxation did not weaken the guard.

**CLOSED 2026-10-03 (`2026-10-03-scope-growth-vs-shrink`), and the lock it was built to open opened on the
first try.** With the split staged and **no flag at all**, the generator exited 0 printing
`scope grew: 943 -> 950 (7 entered, 0 left the scope)`, and the artifact banked four descents —
`eslintFindings 2130 → 2129`, `eslintErrors 812 → 811`, `fileSizeOverCap 127 → 126`,
`fileSizeExcessLines 40761 → 40224` — with rows and `scope.silentWarning.scannedFiles` both at 950 and the
silent-warning rows **unchanged at 49 / 68**. That last identity is the behaviour-preservation proof the
descent needed: the 17 swallows survived being cut into 8 modules and are now counted there.

Two residues worth keeping. First, **the guard's own file became the guarded thing**:
`.husky/baseline/rescope.mjs` went 230 → 298 raw lines (census 299 against a cap of 300) _while acquiring
the arms that keep ceilings honest_. One more sentence there is a refusal from the tool describing itself —
the campaign's "guard work raises the row it guards" pattern, arriving one step before the row instead of
after it. Split it before adding to it. Second, a state with **no write path** now: "the scope grew and a
ceiling rose because new in-scope code brought real debt" — the flag answers "nothing to rescope", the
no-flag run answers `RAISED`. Defensible (a new in-scope file must be clean anyway; §2.42's own rule), but
it is the third named gap of the §2.35 family, and if it ever blocks a real slice the answer is a third
explicit state ("attributed growth"), never a re-broadened flag.

### 2.48 The monotonicity refusal prints a remedy that would delete the work it is refusing (found 2026-10-03 by a leaf that chose not to follow it) **WON’T FIX — frozen 2026-10-03 by the owner (meta layer closed; see lint-gate.md STATUS).**

Mid-slice in §2.43, the artifact on disk carried an intended, **uncommitted** raise (49/68) while `HEAD`
still held 41/59. A plain no-flag generator run then refuses — correctly, by §2.33's working-copy trip — and
prints its standing remedy:

```
Restore it first: git checkout HEAD -- .peaks/lint/gate-baseline.json
```

Running that destroys the deliverable: it reverts the artifact to the numbers the run is complaining about,
and the slice's whole `--rescope` result vanishes with no record. The leaf spotted this and declined, saying
so in its envelope rather than obeying the message — which is the right outcome, and the wrong luck: it
depends on a reader who already understands the difference between "this file is corrupt" and "this file is
ahead of its own commit".

This is §2.35's shape again from the other side. §2.35 was a refusal whose printed remedy deleted a row that
had just been legitimately seeded; this is a refusal whose printed remedy deletes a row that has just been
legitimately _raised_. Both are messages that are right about the invariant and wrong about the state.

Fix shape: the trip already knows everything needed to tell the two apart. `workingCopyTrip` has (i) HEAD's
ceilings, (ii) the disk ceilings, and (iii) the run's own measurement. If disk == measurement and disk ≠ HEAD,
the disk copy is **this run's fresh answer**, not damage — the sentence should read "the artifact ahead of
`HEAD` by N row(s) matches this run's measurement; commit it, or re-run after committing — restoring `HEAD`
here discards work that has not been recorded anywhere else". `git checkout HEAD -- …` stays the advice only
for the states where the file is genuinely unreadable or disagrees with the measurement it claims to carry
(which is what the message was written for, and still is).

Arms: a fixture where disk == measurement ≠ HEAD → the message contains "commit" and does **not** contain
`git checkout`; a fixture where disk is unparseable → `git checkout` still offered; a fixture where disk ≠
measurement (hand-edited) → the refusal says so explicitly rather than implying the file is corrupt. Cost:
three string assertions in `baseline-monotonicity-head-anchor.test.ts`-adjacent code, and the wording is the
whole product. Priority: low until the next slice regenerates an uncommitted baseline, which in this
campaign is roughly every third slice — and one of those times a leaf will be tired, the message will be
authoritative, and the `git checkout` will look like the fix it names.

### 2.49 Every convergence commit has now shipped an artifact that understates its own index — the guard is right, the order of operations is wrong (established by three recurrences, 2026-10-03)

`shadow.measuredFiles` moved three times today, by threes, for the same reason each time:

| when                          | value   | why it moved                                                                       |
| ----------------------------- | ------- | ---------------------------------------------------------------------------------- |
| `561ba8b5` generated at 04:19 | 552     | the slice's own 6 new `tests/**` files were on disk but untracked                  |
| refreshed at `4a4dd5f9`       | 558     | +6, those files were now in the index                                              |
| `a20dcd7e` (slice B)          | —       | added 3 more `tests/unit/lint` files, artifact not regenerated → understated again |
| `…-repair1` regenerated       | 561     | +3, catching up                                                                    |
| post-`19e5c310` no-flag run   | **564** | +3 more, the files `19e5c310` itself had just committed                            |

Nothing is broken. The identity the arms enforce — `rows + shadow.measuredFiles === census.countedFiles`,
and `scope.silentWarning.scannedFiles == the enforced scope` — holds **at every generation moment**, because
both sides are read from the same index. The artifact is a correct measurement of a stale input, and it is
stale by exactly the files that arrive after the measurement and before the commit. §2.36's `dist-stamp`
guard handles the analogous case for build output by recording a fingerprint and refusing a mismatch; here
nothing refuses, because a number that is merely behind is not a contradiction.

So the fix is procedural and belongs to the orchestrator's convergence step, not to a leg:

1. **stage first** (`git add` the whole slice, including the files the artifact will count);
2. **then** run the generator, so every population it reports is the index the commit will carry;
3. re-stage the artifact, then commit;
4. and read the §2.46 rise warning as the check that step 2 was skipped — a rise that arrives with no code
   change is a boundary or an ordering error, and today it correctly named three of them.

Cheapest form of a real guard, if the rule is ever broken again: the artifact could record
`generatedWithIndex` (a count of `git ls-files`, or its hash) and `gate repo` could warn — not refuse —
when the checked-out index has moved since. That is one number, one comparison and one sentence; it is
listed rather than built because the same information already prints, in a different place, every time the
generator runs, and paying for a second copy of a warning nobody failed to read would be the kind of
speculative machinery this campaign has been trimming all week.

### 2.51 (1) **WON’T FIX — frozen 2026-10-03** (do NOT split `rescope.mjs`; the cap is answered by not writing more there). ### 2.51 The guard file is now at its own size cap, and the exempt population grew by two more findings in the very slice that was watching ceilings (2026-10-03, measured at the §2.50 regeneration)

Two facts from one regeneration, both cheap now and both getting less cheap daily.

1. **`.husky/baseline/rescope.mjs` is at 298 raw lines — census 299 against a cap of 300.** It grew from 230
   while acquiring the leaving-set logic that makes §2.50's growth/shrink distinction real. The next sentence
   anyone writes there — a clearer refusal, one more arm's plumbing, a comment — produces
   `fileSizeHooksOverCap 1 > ceiling 0`: **the row that measures the gate will be reddened by the gate's own
   anti-laundering logic.** That is the campaign's repeated "guard work raises the row it guards" pattern in
   its inverted form — not over the cap but _at_ it, with no descent left inside the file to absorb the next
   change. And the two files most likely to need editing next (`rescope.mjs`, `leg-scope.mjs`, 173 lines) are
   exactly the guard's remaining work. Fix: split it the way wave 9 split everything else under `.husky/` —
   verbatim hoist into `baseline/` siblings, re-export stability **plus** §4s's two lessons (initialisation
   order, mock identity), an equivalence arm over the same inputs, and the hooks pair staying 0/0 throughout.
   Sequence matters: do it before the next change lands on top of it, not after the refusal.
2. **`shadow.eslintFindings 639 → 641` while the enforced scope's own findings went _down_.** The two new
   findings are in `tests/**`, exempted by the owner's 2026-10-03 ruling, and they appeared in the slice whose
   whole job was to keep descents honest. That is now a **three-datapoint pattern**: 5 findings in
   `…-w10-rescope-a` (paid the same day), none in the rider, 2 here. The §2.46 mechanism did what it was built
   to do — the WARNING named both rows on the run that produced them — but nobody is _obliged_ to pay them,
   which is the priced consequence of "measured, not gated" and exactly what §2.42 predicted.
   Fix shape, and it is a policy call rather than a code call: either the exempt population gets a **ratchet
   without a gate** (a rise must be stated in the causing slice's envelope, still no ceiling and no refusal),
   or the small ones get paid on sight — two lines each, in the slice already sitting in the file. The worst
   of the options is the state before §2.46: a number nobody read and a debt nobody owed.

### 2.52 **[SUPERSEDED BY §2.52a — the claim below is false on npm 11.19; read §2.52a first]** A global `npm i -g` does not run this package's own postinstall, so a user installs the CLI and silently gets none of the skills (found 2026-10-03 while closing §2.36)

Closing the install drift took one command and produced a second defect:

```
npm i -g .                                  → exit 0, "removed 164 packages, and changed 1 package in 3s"
npm warn install-scripts  1 package has install scripts not yet covered by allowScripts:
                            peaks-loop@4.0.54 (postinstall: node ./scripts/install-skills.mjs; prepare: husky)
                          Run `npm install -g --allow-scripts=peaks-loop` to allow these scripts once, or
                          `npm config set allow-scripts=peaks-loop --location=user` for all global installs.
```

Verified afterwards, all by run: `grep -c hooksFileSizeCaps <global>/dist/services/scan/file-size-policy.js`
→ **1** (was absent), `peaks --version` → `4.0.54`, and `peaks skill presence / scan file-size --help /
lint check --help / sub-agent dispatch --help / worktree list --json / session list --json` → **exit 0, no
missing-module errors** (worth stating because the install removed 164 packages: the dependency tree did
change and the CLI was probed six ways, not one). But `ls ~/.qoder-cn/skills` before/after → **identical,
45 entries**: npm skipped `postinstall`, so **the skills — the thing this product is — did not install.**

So the defect is not the warning (npm is right to block scripts by default now) and not our script; it is the
**install story**: the documented path (`npm i -g peaks-loop`) yields a working CLI with no skills, silently,
and the only thing telling the user is a warning line that scrolls past. The `--allow-scripts` flag exists,
is user-level, and is discovered by nobody who is not already looking.

Fix shape (product, not gate — and cheap): make the _absence_ observable rather than the _installation_. One
line in `README` (both languages) giving the exact command, and one line printed by a command the user will
actually run next (`peaks skill presence`, or `peaks doctor`) when the skills directory has no
`.peaks-managed` markers while the CLI version is current — i.e. report "the CLI installed but the skills did
not", which is a state no existing leg describes. Before building anything: measure on a clean machine
whether npm's behaviour is version-dependent, because a claim about "global installs silently skip skills"
should be verified on the installer a user actually has, not on this box alone.

Residual of §2.36 that this reinstall does **not** fix, stated so nobody re-closes it wrongly: the installed
copy and the repo both report **4.0.54**, so the version number still carries no information about which
build is on the machine. The drift will recur with the next uncommitted-then-committed change; the only real
cures are publishing a bump per release (needs the owner's npm account and is irreversible) or stamping the
build (the repo already writes `dist-stamp` with a digest — the installed CLI could print it, and then
"which build is this" is answerable in one command). That is a one-line diagnostic, not a new gate; it is
offered, not scheduled, under the freeze.

### 2.52a §2.52 is wrong about today, and a four-line probe killed it (2026-10-03, one hour after it was committed at `1c0f51aa`)

**The causal claim — "npm's allowScripts default skipped `postinstall`, so `install-skills` never ran" — does
not hold on this machine.** Measured with a purpose-built probe package (`mkprobe`, a `postinstall` writing a
marker file), installed the same way into a throwaway prefix, nothing touching the real global install:

```
rm marker → npm i -g --prefix … ./pkg                      → warn "install-scripts … not yet covered by allowScripts" → MARKER: RAN
rm marker → npm i -g --prefix … --allow-scripts=mkprobe ./pkg → warn printed again                                   → MARKER: RAN
```

npm **11.19.0**; `npm config get ignore-scripts` → **false**. At this version the warning is **advisory**: the
script runs and npm complains about its bookkeeping. And the observation that was taken as proof — `ls
~/.qoder-cn/skills` unchanged, 45 entries — is exactly what a **successful, idempotent** `install-skills.mjs`
looks like: it compares content hashes (`hashFileContent(targetPath) !== sourceHash`) and rewrites only what
differs. A no-op and a skip produced the same evidence, and I read the wrong one. That is §2.41 aimed at me:
unchanged output cannot distinguish "nothing needed doing" from "nothing was done".

What does survive, restated at the evidence level each claim deserves:

1. **A dated forward-compatibility cliff, not a present defect.** npm's own warning says these scripts are
   "not yet covered" and tells the operator how to allow them once or per-user; secondary reporting names npm
   **v12** as the release that flips the default to deny. I could not reach a primary source in this session
   (`docs.npmjs.com` returned a stylesheet; the releases page failed to fetch), so **the version number is
   reported, not verified** — the verified part is that 11.19 runs scripts while warning. When the flip
   lands, `npm i -g peaks-loop` will stop installing the skills for real, with one line most users never
   read as the only signal. Doing something before that ships is cheap: state the exact flag in both README
   install sections, and have a command the user runs anyway report "the CLI installed but the skills did
   not" — a state no existing leg describes. That is product/docs work, not gate work.
2. **The two package managers' allowlists do not line up, and that is reproducible today.** The repo declares
   `packageManager: pnpm@10.11.0`, and the tracked `.npmrc` carries pnpm's
   `onlyBuiltDependencies=better-sqlite3` plus a hyphenated duplicate. Every npm invocation in the tree
   prints `npm warn Unknown project config "onlyBuiltDependencies" … will stop working in the next major
version` and does **not** read the key as an allowlist — harmless now, silently decisive at the flip,
   because the pnpm side has an entry and the npm side has none. Cheapest honest answers, neither scheduled:
   name the same package in npm's own config in the README instructions, or delete the hyphen-duplicated key
   and document which manager owns the file.
3. §2.36's residual stands on its own and is unaffected: installed and repo both report **4.0.54**, so the
   version number says nothing about which build is on the machine, and the drift returns with the next
   change; printing the existing `dist-stamp` digest is offered, not scheduled, under the freeze.

**Method note, which is the point of keeping this entry rather than editing it away:** the probe cost two
`npm i` calls into a temp prefix, about one second, and reversed a claim that had already been committed and
reported. Whenever a finding says "tool X refuses to do Y", run X first — the four-line experiment is
cheaper than the defect entry it prevents, and it is the only thing that separates a skip from a no-op.

### 2.53 The push gate's own empty-set refusal blocks a release: once `main` is up to date, a tag cannot be pushed (hit 2026-10-03 while publishing 4.1.0; **ACCEPTED-BY-DECISION 2026-10-19 — meta layer stays frozen**)

The release walked straight into it. Sequence: `chore(release)` committed → `git push origin main`
(fast-forward, succeeded, `c2f7c635..ff536436`) → `git push origin v4.1.0` →

```
husky - pre-push script failed (code 1)
error: failed to push some refs to 'github.com:SquabbyZ/peaks-loop.git'

peaks-gate: origin/main resolves to HEAD (ff536436), so the changed set is empty
  by construction. REFUSING to report that as a pass: "nothing to compare" and
  "compared and clean" are different results, and only one of them is evidence.
```

**Every clause of that is correct except the conclusion for this operation.** The refusal is wave 10
slice 1's `reportEmpty` decision — `changed` mode will not read an empty set as a pass, after an orchestrator
once read exactly that as green and shipped on it. And pushing a tag **is** an empty-set operation: the tag
names a commit `origin/main` already contains, so there is no file set to ratchet. The gate is right that
there is no evidence, and wrong to make that fatal, because a release tag carries commits that were gated when
they were pushed and nothing about naming a ref makes them gated less.

What it took to publish: the gate's own named escape hatch, `PEAKS_GATE_CHANGED_BASE=v4.0.54`, which is also
the semantically right base ("what does this release contain") — leg 1 ratchets against the previous release
and leg 2 falls back to the full unit suite. So real verification did happen; the problem is that the
incantation lives only inside those four lines of refusal text, and **anyone who publishes without reading
them simply cannot publish**, with a failure that reads like "the gate found no evidence" rather than "you
are holding the tool wrong".

Fix shape — a clarification of existing behaviour, not a new leg: `pre-push` is handed the refs being pushed
on stdin, so it can tell a **tag push** from a commit push before deciding that an empty changed set is
fatal. Correct semantics: all-refs-are-tags → say it out loud (`tag push v4.1.0 — no changed file set to
ratchet; its commits were gated at push time`), still run the test leg against whatever base the caller
named, exit 0; a **commit** push with an empty set → keep refusing (that is the case `reportEmpty` was
written for); mixed → treat as a commit push. Arms: tag push with `origin/main == HEAD` → exit 0 **and** the
sentence; commit push under the same condition → still exit 1; and one arm proving the tag path **still runs
tests** when a base is supplied — otherwise the exemption becomes a way to skip verification at exactly the
moment it is most expected, which is the thing this repo has refused all week.

Explicitly not the fix: "push the tag before main". It works by accident, encodes an ordering into a human
workflow, and the wall comes back the first time someone pushes in the other order.

### 2.54 The release gate greps for one quote style, so a formatting pass silently made the project unreleasable for ~a week (hit 2026-10-03 at the 4.1.0 publish; run #209 failed, registry still 4.0.54; **FIXED 2026-10-03 — rid `2026-10-03-release-gate-quote-brittle`; re-verified 2026-10-19, 15/15**)

Publishing `v4.1.0` produced the first real red of the day, and it was not in the change being published:

```
run #209 (event: push, tag v4.1.0) → FAILED at one step:
  "Verify peaks-loop-shared tarball CLI_VERSION parity (Layer 5 + on-disk gate)"
```

The gate extracts the version with `grep -oE 'CLI_VERSION = "[^"]+"'` — **double quotes only**. The value it
must match is read from `package.json`. The chain that broke it, dated by `git log`:

| commit                                                                         | that line in `packages/peaks-loop-shared/src/version.ts` |
| ------------------------------------------------------------------------------ | -------------------------------------------------------- |
| `909e14e8` (4.0.54 bump)                                                       | `export const CLI_VERSION = "4.0.54";`                   |
| **`cf21d188` style: format the repository (1129 files) — COMMITTED NOT-GREEN** | `export const CLI_VERSION = '4.0.54';`                   |
| `ff536436` (4.1.0 bump, today)                                                 | `export const CLI_VERSION = '4.1.0';`                    |

`prettier` uses single quotes; **`tsc` preserves the source's quote style in the emitted `.js`**, so
`dist/version.js` and the packed tarball both carry `'4.1.0'`; the grep matches nothing, the shell variable is
empty, `"" != "4.1.0"` → `::error title=CLI_VERSION drift` → refuse to publish. **Every version value in the
tree was correct throughout.** Reproduced locally in one line of packing:
`pnpm --filter peaks-loop-shared pack` → `package/dist/version.js` → `export const CLI_VERSION = '4.1.0';`.

Three things this entry is for.

1. **A latent defect in the release path is invisible until someone releases.** Nothing between `cf21d188`
   (2026-09-2x) and today ran the publish workflow, so a week of commits accumulated on top of a pipeline
   that could no longer finish. The gate is at the end of the chain and tests nothing that reaches it —
   the same structural lesson as §2.41 (a check that never runs is indistinguishable from a check that
   passes), one layer up: _a pipeline that never runs is indistinguishable from a pipeline that works._
   Whether any existing local check could have caught it before CI is being measured by the fix slice; its
   answer goes here, and "no" is an acceptable and expected answer to write down.
2. **Reading a value by grepping its syntax is the wrong instrument, and this repo does it in more than one
   place.** Quote style, whitespace and line wrapping are prettier's property, not the build's; any check
   that couples to them will be broken by a formatting pass, which is exactly the kind of commit that is
   reviewed least. Fix by evaluating/importing the built module, or by a quote-tolerant extractor — and one
   mechanism per file, because a half-fixed gate passes the check you repaired and fails the one you missed.
3. **"COMMITTED NOT-GREEN" commits collect real interest.** `cf21d188` said in its own subject that it was
   not green and named three blockers; this is a fourth consequence nobody named at the time, and it landed
   on the one operation that cannot be retried gracefully mid-flight. Not an argument against landing big
   mechanical passes — an argument against believing the listed blockers are the whole list.

**Answer to the open question in item 1** (measured by the fix slice, not asserted): _no_ local check could
have caught the old failure, because the instrument was an inline `grep` inside `.github/workflows/publish.yml`
and nothing outside CI ever read that file. The fix closes the gap by moving the reader into
`scripts/verify-version-parity.mjs` and having `tests/unit/release/version-parity-gate.test.ts` import and run
that same `runGate` — so the check CI executes is now a check the unit suite executes, which is the only shape
where "would have failed locally" is true rather than hoped.

4. **The same slice then reopened the hole its own config warns about.** `scripts/verify-version-parity.mjs`
   shipped with a `.d.mts` sibling and was not added to `config/eslint/tsconfig.lint.json#files` — the list
   whose header comment says, in these words, that a wildcard include _silently_ loses exactly that shape. The
   omission was invisible until `tests/unit/lint/eslint-rules-config-coverage.test.ts` named the file and went
   red (`expected [ 'scripts/verify-version-parity.mjs' ] to deeply equal []`); one literal added, 11/11 green.
   Note the direction of the evidence: the guard caught the author of the fix, in the same hour, on the file
   the guard exists for. Item 2's "one mechanism per file" applies to the author's own diff too.

§2.53 was **not** fixed by this release, and the previous draft of this entry called a workaround a fix.
Nothing in the push gate changed (checked: no `refs/tags` / stdin handling exists in `.husky/`); publishing got
out through the escape hatch the refusal text itself names — `PEAKS_GATE_CHANGED_BASE=v4.0.54`, which is also the
semantically right base for a release. The gate behaviour §2.53 describes is still open, and the meta layer is
frozen, so it stays open by decision rather than by oversight.

**RE-VERIFIED 2026-10-19.** `scripts/verify-version-parity.mjs` and
`tests/unit/release/version-parity-gate.test.ts` are present; the suite passes 15/15. The workflow step's
comment names the fix and states that all value reads go through the quote-tolerant script. **No code
change was made by the 2026-10-19 run.** §2.53 remains open (the meta layer is frozen).

### 2.55 Two tests pinned to a literal commit sha run in the one CI job that has no commit history — `main` has been red on CI on every push since 2026-10-02 and green in every place it was ever measured — **CLOSED 2026-10-04 (landed `3c212b06`, pushed; existence of the sha verified 2026-10-14)**

Found while verifying the 4.1.0 publish (the publish itself is green and shipped; this is the _other_ workflow).

```
ci.yml run #… (tag 2bacd5fa, main)   vitest + build: ubuntu FAIL, macos FAIL, windows FAIL
  step 9 "Test" = `npx vitest run --reporter=default --reporter=github-actions`
  annotations (10 failures / 2 files, identical on the earlier ff536436 run):
    tests/unit/lint/baseline-split-equivalence.test.ts  ×8   "Error: the seed scenario produced no measurement"
                                                          ×1 "Error: Command failed: git show 77b711ff:.husky/peaks-gate-baseline.mjs"
    tests/unit/lint/baseline-split-anchor.test.ts       ×1   "the pinned pre-split anchor 77b711ff no longer
                                                              resolves as a generator blob — the history was
                                                              rewritten or the entry moved."
```

The cause is not a rewritten history — the sentence the test prints is a guess about its own failure.
`tests/unit/lint/baseline-split-anchor.test.ts:57` holds `const PRE_SPLIT_ANCHOR_SHA = '77b711ff'` (pinned on
purpose by `f0c42d57` _test(gate): pin the equivalence anchor to a sha — a HEAD-relative regression test only
proves itself on the day it is written_, 2026-10-02), and the job that runs the suite checks out with
`actions/checkout@v4`'s default depth. **`.github/workflows/ci.yml` already documents that fact, in the comment
of the one job that sets `fetch-depth: 0`:** "`actions/checkout@v4` defaults to `fetch-depth: 1`, so in the
`test` job …" — the full-history job exists _because_ the test job cannot see history. So a history-dependent
leg was landed into the job the file itself says has none, and `git show <sha>` there fails before the anchor
arm can run, which then cascades into the seven "produced no measurement" arms (the harness's seed step is the
first thing to consume the missing blob).

What made this survive contact with the campaign: every one of these arms was measured in `D:/peaks-loop`, a
full clone, where `git show 77b711ff` resolves. The local suite is green — 381 files / 3,936 passed — and the
pre-push leg that runs it also runs locally. So the _only_ environment that ever executed these assertions
differently is the one nobody had to look at. Same shape as §2.41 for the third time in this campaign, with a
new twist: here the constraint was not unknown, it was **written down two hundred lines away in the same file**.

The fork, left to the owner rather than decided here (the meta layer is frozen, and this is a question about
where a leg runs, not about adding one):

- **(A)** give the `test` job its history (`fetch-depth: 0` on that one checkout, three OS runners pay a bigger
  checkout) — the tests keep their meaning and CI starts telling the truth about them.
- **(B)** move the two history-dependent files into the job that already has full history, which runs no vitest
  today and would have to start.
- **(C)** let the arms degrade when the object is absent. **Rejected in advance**: a skip in place of a real
  assertion is indistinguishable from a pass exactly where it matters, and the pin's whole purpose (`f0c42d57`)
  was to stop the test proving itself only on the day it was written.

**CLOSED 2026-10-04 — the owner picked (A)**, landed as `3c212b06` and pushed. Verified in the only place the
defect existed, not locally:

| run                    | head       | `vitest + build` × 3        | ubuntu failure annotations                              |
| ---------------------- | ---------- | --------------------------- | ------------------------------------------------------- |
| #…37135588662 (before) | `2bacd5fa` | FAIL / FAIL / FAIL          | 10                                                      |
| #…37137032155 (after)  | `3c212b06` | success / success / success | **0** (2 = GitHub's own Node-20 + runner-image notices) |

Whole run 37137032155: `completed success`, 6/6 jobs. The depth change was checked by **parsing** the workflow
(`yaml` package → per-job `checkout.with`), which shows `fetch-depth: 0` on exactly `test` and
`commit-message-red-line`, and nothing on the other two jobs — a grep for the string would have passed even if
the option had been attached to the wrong step.

### 2.56 The installer's provenance was a path carrying a node version, so an upgrade froze every managed entry — silently and permanently (found 2026-10-06, **FIXED** on branch `agents-skills-canonical-store`)

**No earlier entry covered this.** Before writing this one I searched for a match and found none — see
"The search that found nothing" at the end. Recording it here rather than editing §2.52 / §2.52a, which are
a different defect (a global install not running `postinstall`) and which already contradict each other.

**What it was.** `installBundledAgents` and `installBundledOutputStyles` (in `scripts/install-skills.mjs`)
wrote a `.peaks-managed` sidecar beside each IDE entry recording **the absolute package path the bytes came
from**. On the next run, ownership was decided by

```js
resolve(marker.sourcePath) === resolve(sourcePath); // a STRING comparison
```

where `sourcePath` is the package path of the version installing **right now**. The recorded path, measured
on a real machine, was

```
C:\Users\small\AppData\Local\nvm\v24.21.0\node_modules\peaks-loop\agents\karpathy-reviewer.md
                              ^^^^^^^^ node version inside the path
```

**Why it is a necessary failure, not an occasional one.** Any reinstall that changes the package directory —
`nvm use <another version>`, a reinstall into a different prefix, the tarball unpacked elsewhere — yields a
different `sourcePath`. The comparison goes false the first time that happens and **stays false**. The entry
keeps its old bytes, raises no error, and the installer prints success. The user's agent simply stops updating,
forever, with nothing anywhere saying so.

**The second arm, opposite direction.** The same code could only reach its rewrite branch when the content
hash _matched_ (`getManagedPeaksAgentIdentity` returns `null` on any difference). So in the one case the string
test did pass — an in-place `npm i -g` — it rewrote identical bytes and skipped every real upgrade: the exact
inverse of the "SHA differs → overwrite" its own comment promised.

**Reproduce it** (throwaway HOME; the pre-fix installer is `git show 85b63f95:scripts/install-skills.mjs`):

1. Put a real file at `<fakeHome>/.claude/agents/karpathy-reviewer.md` and beside it a sidecar holding
   `{"version":1,"kind":"agent","agentName":"karpathy-reviewer.md","sourcePath":"<a package path that no longer exists>","contentSha256":"…"}`.
2. Run `installBundledAgents({ targetRoot, packageRoot })` with the **pre-fix** installer.
3. Observe the entry in `result.skipped` with no error and no byte change — while the canonical copy is written,
   i.e. a half migration nobody can see. The fixed installer instead adopts it (the recorded path unresolvable
   is _proof of an earlier install_) and re-points the entry at the canonical store.

**What the fix is, per family.** Sidecars now record the **canonical** path. A legacy JSON sidecar is adopted on
**two arms**: its recorded path no longer resolves (an earlier install) **or** it _is_ the package installing now
(an in-place upgrade). A recorded path that resolves to a **different live package** is deliberately **not**
taken over — it is left alone and **reported** (`reportLeftAlone` → stderr), so the outcome is visible instead
of silent. skills moved to the store first (slice 2); slice 3 made prune delete **only** entries that carry
`.peaks-managed`; slice 4 did agents / output-styles and closed this freeze. Sources:
`scripts/canonical-store.mjs`, `scripts/canonical-store-link.mjs` (`isOwnedLegacyEntry`), `scripts/canonical-store-prune.mjs`.

**Recorded, not fixed (the user should know).** `~/.trae/agents`, `~/.codex/agents` and `~/.cursor/agents` each
hold a `karpathy-reviewer.md` (+ `output-styles` on trae) whose sidecar records
`D:\peaks-loop\agents\karpathy-reviewer.md` — a **development checkout**, i.e. a _second live installation_. An
older integration test spawned the installer under the **real** `HOME`, and the script lived in the repo, so
`resolvePackageRoot()` recorded the repo path. Under the new predicate these are **not ours**: they are kept and
reported to stderr. **Do not delete them by hand** — they still work, and clearing test residue is the owner's
call. The pre-migration snapshot is at
`.peaks/_runtime/2026-10-06-session-d0d50d/backup-pre-s4-migration/`. (The leak itself is closed: that test now
redirects the child's `HOME` / `USERPROFILE` to a throwaway directory.)

**The search that found nothing** (re-run, not quoted):

```
$ grep -n -i "only ever add\|never delete\|只增不删\|repair.*link\|link.*repair" .peaks/docs/backlog.md
747:**Knowingly not done in repair 1.** No new test case. A case pinning "a symlinked entry is not a
$ grep -n -i "install-skills\|postinstall\|canonical" .peaks/docs/backlog.md
2597:### 2.52 [SUPERSEDED BY §2.52a …] A global `npm i -g` does not run this package's own postinstall …
2637:### 2.52a §2.52 is wrong about today, and a four-line probe killed it …
```

The line-747 hit is a lint-repair slice's `repair 1`, not the installer; §2.52/§2.52a are the postinstall
defect above. **There was no entry to update.** §2.52 and §2.52a are left byte-for-byte untouched.

---
