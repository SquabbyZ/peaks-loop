## 17. The Step 0.8 Job-shape gate (2026-10-19)

### 17.1 A session that owns Job ledgers but never recorded a Job-shape decision gets a `BLOCKED` on every Bash call — and the remedy is itself a Bash call (found 2026-10-19; **FIXED 2026-10-19 — `ec106774` fixes (1)+(2), `d08cf12f` fixes (3)+(4)**)

**Observed** (2026-10-19, during the 24h backlog run): every Bash tool call surfaced
`PreToolUse:Bash hook error — Failed with non-blocking status code: BLOCKED: No Job-shape decision
was recorded for this session, but it owns a Job ledger (job/backcompat-expiry-hardening/state.json,
… 22 ledgers …)`. The commands still ran.

**Mechanism.** `peaks workspace init` copies `.peaks/.claude-settings-template.json` into the
project's `.claude/settings.local.json`, including a `PreToolUse` hook on the Bash matcher:
`peaks code gate-step-08 --project "${CLAUDE_PROJECT_DIR}"`. The gate
(`src/services/code/step-08-gate.ts:255-283`) refuses when `job-shape.json` is absent **and**
`job/<jid>/state.json` ledgers exist: "`peaks job init` ran and `peaks code detect-job` did not".
The command sets `process.exitCode = 2` for that verdict
(`src/cli/commands/code-gate-step-08-command.ts:212-240`), and the CLI's own contract is
exit 0 = allow, exit 2 = block.

**Measured, and the measurement is unsettling.** Against a scratch project with one ledger and no
decision, the installed 4.1.8 binary **exits 2** (`peaks code gate-step-08 --project <fixture>
--session-id demo-sid` → `PATH_EXIT=2`), which is a blocking PreToolUse result. With `--project`
alone and no resolvable session the gate allows (exit 0). In the session above it reported BLOCKED
yet the harness classified it as **non-blocking**, so the Bash calls proceeded — the reason is in
the hook wrapper/harness layer (the entry uses `"shell": "powershell"`; the PATH binary at the time
was a ten-day-old build), not in the gate's exit code. That difference decides whether this is noise
or a hard stop.

**The deadlock, if the block is real.** The printed remedy is a CLI command run through Bash —
`peaks code detect-job --is-job false --suggested-job-id <slug>`. The hook fires on **every** Bash
call and the ledger branch inspects no command, so in a truly blocking install the remedy is blocked
by the same gate that asks for it. The session could not recover without running the CLI outside the
harness. (This is also a Human-NL-Choice-Only trap: the message tells the LLM to run a verb it
cannot run.)

**Downstream impact — yes, but only for Job-mode users.** The hook template ships to every project
that runs `peaks workspace init` (`src/cli/commands/workspace/init-actions.ts:121-132`), so the
downstream surface is real. The trigger is narrower: `job/<jid>/state.json` is written by
`peaks job init` and by nothing else in `src/` (no dispatch wrapper calls it automatically), so an
ordinary peaks-loop project — dispatch, requests, reviews — never creates a ledger and always takes
the `allow-no-decision-recorded` arm. A project that uses Job mode and skips `detect-job` hits it.
**Ordinary downstream projects are unaffected; Job-mode downstream projects can be blocked.**

**Two smaller defects found alongside.**
- `--suggested-job-id` is **required even for `--is-job false`**, while `--help` presents it as a
  Job-mode field. The remedy message prints `--is-job true|false ...`, so a reader who answers
  `false` is refused for a missing field the message never named.
- The recorded decision is per session and immutable without `--force`. A session that later
  becomes a Job cannot correct `--is-job false` without knowing about `--force`.

**Disposition — all four fix directions shipped 2026-10-19 (`ec106774` for (1)+(2),
`d08cf12f` for (3)+(4)).**
Fix directions, cheapest first: (1) exempt the remedy command from the gate — **shipped**: the gate
reads the PreToolUse payload's `tool_input.command` on stdin and allows a real
`peaks code detect-job` invocation under the named `allow-remedy-command` verdict; the parse is
narrow (separators, quoted/comment/here-doc mentions, backticks and `$(` keep the gate closed) and
the exemption writes no `job-shape.json`; (2) make `--suggested-job-id` optional when `--is-job
false`, defaulting to `single-task` — **shipped**; (3) when `peaks job init` creates the first
ledger, write a provisional `job-shape.json` so a ledger can never exist without a decision —
**shipped**: `peaks job init` now writes an `isJob: true`, `confidence: medium` decision naming the
job and the requested strategy, labelled provisional in its rationale; an existing decision is read
and never overwritten, an unreadable one is surfaced as `invalid-existing` with a `--force` remedy,
and the remedy the provisional rationale prints is executed verbatim by the integration suite; (4)
have the gate name the exit code it used so a non-blocking harness classification is visible in the
transcript — **shipped**: both block arms carry `exitCode: 2` in the JSON envelope and name `exit 2`
on stderr. None of these is a meta-layer change.

**Evidence for the first half.** Session `2026-10-19-session-94b084`, rid
`rid-step08-remedy-exemption`. Unit 26/26 and integration 17/17; `tsc --noEmit` clean; `pnpm build`
OK. Measured end-to-end: with a ledger and no decision, a stdin payload carrying the remedy returns
exit 0 / `mode: remedy-command` and writes no decision; `ls` and `echo "peaks code detect-job …"`
still exit 2; `$(rm -rf build)` and the backtick form now block as well. Through the installed
PowerShell hook shell, stdin reaches the CLI intact. `--is-job false` without an id records
`single-task`; `--is-job true` without an id is refused as `INVALID_FLAG` and writes nothing; an
explicit id still wins. Code review: PASS-WITH-FINDINGS (no CRITICAL/HIGH); Karpathy review: pass
after two repair rounds; security audit: `warn` with two LOW observations (the pre-existing
session-id traversal surface in the extracted readers, and an uncapped stdin accumulation bounded by
the 2 s timeout); perf audit: pass. `peaks workflow verify-pipeline` reports `complete: true`.

**Evidence for the second half.** Session `2026-10-19-session-94b084`, rid
`rid-step08-ledger-provisional`. Unit 12/12 and integration 21/21 (the new provisional suite, the
gate hook suite and job e2e); `tsc --noEmit` clean; `pnpm build` OK; the three new test files carry
0 eslint errors/warnings; `peaks-gate.mjs repo` exits 0 and the staged gate passes the four
in-scope source files. Measured end-to-end: `job init` writes the ledger and a provisional decision,
and the gate then allows; a second `job init` leaves the decision byte-identical; `isJob: false` and
`isJob: true` decisions are preserved; a malformed existing file is left untouched and surfaced with
a `--force` remedy that runs verbatim; both block arms exit 2 with `data.exitCode: 2` and stderr
naming exit 2, while the allow arm stays exit 0 with no field. Code review: PASS-WITH-FINDINGS after
one BLOCK was repaired (a 51-line `runJobInit` over the 50-line cap); Karpathy review: pass after
one repair (the printed remedy needed `--force`); security audit: `warn` with one LOW (the known
§16 single-segment session-id gap, measured not to escape); perf audit: pass.
`peaks workflow verify-pipeline` reports `complete: true`.

**Residuals from the first half.** The 2 s stdin timeout has no automated test; `cd x && peaks
code detect-job`, `node bin/peaks.js code detect-job`, `A="a b" peaks code detect-job`, and a
single-quoted rationale containing a literal backtick stay fail-closed; a harness that does not
forward stdin would pay the timeout on every Bash call (Claude Code on this host forwards it); and
the pre-existing PowerShell native-exit-2→1 mapping is unchanged.

**Residuals from the second half.** A job id outside `^[a-z0-9][a-z0-9-]{2,40}$` cannot be
represented: the ledger is kept, no decision is written, and the warning reuses the non-conforming
id; a second `job init` for a different job keeps the first `suggestedJobId` until
`detect-job --force`; a deliberately recorded `isJob: false` plus a new ledger is allowed (PRD
non-goal); the ledger-arm reason text still says the decision step was skipped, which since this fix
can also mean a provisional write failed; the concurrent `JOB_SHAPE_ALREADY_DECIDED` branch is
untested.

---
