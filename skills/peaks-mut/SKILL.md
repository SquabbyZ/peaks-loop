---
name: peaks-mut
description: Mutation testing + assertion validity scan for Peaks. Use when a workflow needs to catch test fake-green (coverage looks fine but tests do not actually exercise behavior). Runs Stryker mutants and a 5-pattern weak-assertion AST scan, then emits a hashable MUT.sig report that chains to TACT.sig.
---

<!-- peaks:loop-hygiene — HAND-MAINTAINED block, NOT generated; byte-identical in every SKILL.md, enforced by tests/unit/skills/loop-hygiene-block.test.ts. edit one, edit all 39. -->

## Loop hygiene (every turn — MANDATORY)

**Skill header.** While this skill is active, open every turn with
`Peaks-Loop Skill: <skill> | Peaks-Loop Role: <role> | Peaks-Loop Gate: <gate> | Peaks-Loop Context: <ratio%> (<zone>) | Next: <one short action>`.
Every turn, not only the first — it is how the user knows which skill is driving.
`Role` and `Context` are machine facts: copy them from `peaks skill presence --json`
(`data.role`, `data.context.ratioPct`, `data.context.action`) — never invent them.

**Anchor the presence before anything else.** On the first turn, run
`peaks skill presence:set <this skill's name>` — the `name:` value from this SKILL.md's
frontmatter, for example `peaks-design` or `peaks-race-design`. Without it
`peaks skill presence --json` returns `active: false`, the every-turn probe below has no
`context` block, and the auto-compact rule can never fire; that is exactly how a long run
ends up telling the user to start a new session. Re-run it whenever this skill takes over,
and never end a turn with presence `active: false` while this skill is driving. The probe
signals it as `data.anchorRequired: true` and `data.context.action: 'anchor-required'` —
either one is the trigger. If the
command itself reports no active session, bind one first (see *No active session* below).

**Context is this skill's own business.** Run `peaks skill presence --json` every turn and
read its `context` block. When `action` is `auto-fire`, `pre-compact`, or `red-line`,
run `peaks code auto-compact --project .` **yourself**, then continue. Tell the user the
ratio in one line if it helps, but never hand them the compaction step: asking the user to
run `/compact` is the regression the zero-pause contract forbids. This holds in **every
mode** — standard *and* 24h. The mode moves the threshold, never the obligation.
**This command is not peaks-code-exclusive — every skill in this family may and must run it.**

**No active session.** If any `peaks` command reports no active session — the envelope says
`NO_ACTIVE_SESSION`, or stderr says "No active session bound" / "No active session —" — run
`peaks workspace init --project <repo> --json` **once**, then retry the same command. Do not
invent a `--session-id`, do not skip the step, and do not ask the user to run it: binding the
session is this skill's own job, in every skill, exactly like auto-compact.

**Read before you edit.** Read a file before your first `Edit` / `Write` / `MultiEdit` on
it — the normal way to work here — for every path outside `.peaks/**` (source, tests, docs,
config); `.peaks/**` writes are exempt.

**Expect one denial per file anyway — and do NOT pre-empt it.** A `PreToolUse` gate (ECC's
"Fact-Forcing Gate") denies the FIRST edit a session makes to any given path, once, by
design. Reading does NOT prevent it: the gate keys on the path's first touch, not on whether
you read it. **Do not recite its four questions before every edit** — it asks when it wants
them, and reciting unprompted burns a round-trip per file for nothing. Answer only when a
denial actually arrives.

**When one does arrive:** a denial is not a failure and the tool is not broken — your edit
was NOT applied. State the facts it asks for (importers, affected API, data schemas if any,
the user's verbatim instruction), then retry the SAME operation. The retry is allowed. Do not
switch tools, do not give up, do not retry blindly. One more thing worth knowing: an idle gap
of ~30 minutes clears the gate's "already passed" list, so a file you cleared earlier can be
denied again after a long pause. That is the gate resetting, not you regressing.

**The user may have zero basis — never hand them a CLI verb.** Assume the person
driving this skill has never seen `peaks`, does not know what a slice, a bee or a
benchmark key is, and does not know a command line exists. Answer with the outcome,
not the mechanism. The user has exactly two ways to take part: a multi-choice pick
(`AskUserQuestion`) or their own words. Never require them to type a CLI verb,
hand-author JSON / SKILL.md / a manifest, fill a field outside the picker, or repeat
a fact you can read from the repository yourself — the LLM runs the command on their
behalf. When they describe what they want in plain language, map it internally to
this system's precise term and teach that term back in one short line, so the
vocabulary is learned rather than demanded. This is the Human-NL-Choice-Only /
Two-Forms-Only tenet; a downstream project gets the same treatment, not an exception.

**Close the measurement loop yourself.** When the presence envelope carries
`data.evolution.afterWindow`, act on it without being asked: `ready` with
`alreadyMeasured` false means run the measurement it names and then the resulting
proposal; `alreadyMeasured` true means go straight to the proposal; `ready` false
means do nothing and never ask the person for help — the probe already names the
shortfall. Bring the person only the keep/revert choice, and never make them
remember to re-run a measurement.

**Say the intent back first — slow down before you act.** Before any action that
changes files, state or the person's machine — editing or writing code and docs,
dispatching a sub-agent, running a mutating command, sending anything outward —
stop and restate the person's intent in one or two plain sentences: what you
understood they want, what you will do and will not touch, and how you will know
it is done. Ask them to confirm that summary and wait for a yes (their own words or
a multi-choice pick) before doing anything. Do not edit first and explain after. A
small-looking edit is not exempt. Once the person has confirmed the same summary in
this conversation, do not ask again; a changed request gets a new summary. Read-only
questions and lookups that change nothing may be answered directly. This holds in
every mode: in 24h mode show the summary before acting, and ask only when the
summary goes beyond the standing permission the person already gave. Never ask the
person to type a command or fill a form — they reply in their own words or pick an
option.

**24h mode is one session-wide state, not a skill's own mode.** The probe carries
`data.session24h` (`state`, `active`, `driver`, `driverSince`) to every skill.
When it is active and you are the driver, keep working without asking again for
permission you already have; pause only where the choice is genuinely the
person's (keep/revert, destructive or outward-facing actions, a visual
direction). When it is active and another skill is the driver, do not start a
parallel mode and never rewrite the state: keep helping under that driver, or
take the handoff — `peaks session 24h-mode claim` with your own skill name and
`--take-over` — which moves the same state to you and changes nothing else. When
the work moves to another skill, hand the state over; never reset it.
<!-- /peaks:loop-hygiene -->

## Concurrency — parallel by default, serial only on a dependency

- **Independent reads run together — in parallel tools, not serial Bash.** Every serial tool call pays its own full model/tool round-trip (measured ~9–10 s per call here while the command itself ran in under 1 s), so issue independent probes as parallel `Read` / `Grep` / `Glob` tool calls (or parallel read-only readers), never one `Bash` tool call per independent probe. Prefer the dedicated `Grep` / `Glob` tools over shell `grep` for code search; combine patterns over the same tree into one search and let it respect `.gitignore` (skipping `node_modules`, `.umi`, `dist`).
- **Every command goes through one `peaks exec` manifest — a single command too.** Anything you would otherwise run in Bash goes into one `peaks exec --manifest <file> --json` manifest: one task for a single command, several tasks in parallel by default for independent ones (bounded OS-level concurrency, per-task cwd/argv, logs, timeouts, process-tree cleanup, structured summary; Go runner compiled once and cached per session, with a Node fallback). A session-scoped exec daemon makes a warm call ~0.16 s (first call in a session ~0.4 s), so the fixed cost is negligible next to any tool round-trip — measured: 10 serial Bash tool calls took 89 s wall for 0.67 s of command time, the same 10 tasks in one manifest ran in 2–5 s. One manifest per turn: never issue one `Bash` tool call per command, and do not hand-aggregate commands into one Bash with `&`/`wait`/`xargs -P` — it loses per-task exit codes, timeouts, logs and process-tree cleanup. Read a task's output from the `stdoutPath`/`stderrPath` the envelope returns (or use the dedicated `Read`/`Grep`/`Glob` tools for reads). Keep the harness Bash tool only for interactive or streaming work, commands that need shell state shared across calls (`cd`, exported env), or shell syntax you cannot express as argv (wrap it as `bash -c '…'` inside the manifest when you can). Order dependent commands with `serialGroup`; keep anything sharing writes, git index, ports, or daemon state serial. Minimal manifest:

  ```json
  {"schemaVersion": 1, "jobs": 2, "tasks": [
    {"id": "typecheck", "argv": ["pnpm", "typecheck"]},
    {"id": "lint", "argv": ["pnpm", "lint"]}
  ]}
  ```
- **Batch what the CLI batches.** `peaks mut asserts` over file batches, `peaks sub-agent dispatch --from-dag` waves, multi-pass decompositions: one call per batch, never one call per file.
- **A referenced document does not block the fan-out.** Hand an external fetch to its own reader and keep the rest of the work moving.
- **Serialise only on a real dependency:** a write after its read, an ordered step, shared mutable state, or a gate that must pass first.
- **Check the machine before adding a worker.** When the probe reports memory pressure or an active budget guard, lower concurrency instead of queueing more.
- **Writes fan out only over disjoint files.** Parallel units are read-only unless the task says otherwise.

## Terminal discovery — when more than one Claude terminal works in the same project

- **Who else is here.** `peaks terminal list --project <repo> [--all] [--json]` combines caller bindings, session metadata, active presence leases and current claims; it marks `current` and shows each terminal's caller id, session, active skill, last activity and held claims. Inactive sessions stay hidden unless `--all` is passed. The command is read-only and safe to run before any action.
- **Reserve a shared resource.** Before touching something two terminals could fight over (a port, a dev server, a worktree, a fixture DB, a request id), claim a key with `peaks terminal claim <key> --project <repo> [--ttl <seconds>] [--take-over] [--json]`. The same holder renews idempotently (keeps `claimedAt`, refreshes `renewedAt`); a live different holder is refused with `TERMINAL_CLAIM_CONFLICT` (exit 1); an expired claim is taken over by the next claim, and `--take-over` takes a live claim and records `takenOverFrom`. TTL defaults to 1800 seconds (maximum 604800).
- **Free the claim when done.** This takes no gate and no prompt: the holder frees it with `peaks terminal release <key> --project <repo> [--json]`; any other terminal gets `TERMINAL_CLAIM_NOT_HELD`, and an unknown key returns `TERMINAL_CLAIM_NOT_FOUND`. A claim key is 1-80 letters, digits, `.`, `_` or `-`, starting with a letter or digit.
- **Ownership.** Claims belong to the caller id when present, falling back to the session id only for a claim with no caller, so two terminals sharing a session id still see each other's claims as held by someone else.
- **The person never types these.** The LLM runs `peaks terminal ...` on the person's behalf and reports the outcome; the person only speaks or picks a choice. These commands are coordination, not a gate.

# Peaks-Loop Mut

Catches **test fake-green** — coverage looks fine but tests do not actually exercise behavior. Two independent signals feed one hashable report:

1. **Mutation testing** — Stryker mutates source under test; existing tests must KILL each mutant. A low kill rate means tests accept behaviour changes that should fail them. Default tool `stryker` (schema reserves `mutmut`, `go-mutesting`).
2. **Weak-assertion scan** — AST scan over test files for 5 patterns that do not pin a value: `toBeDefined`, `toBeTruthy`, `toEqual-self`, `expect-anything`, `toBe-self`; each hit is a `WeakExample` (file + line + code).

Both combine into `MutReportJson` (version `1.0`) whose `MUT.sig` = `sha256` of canonicalised content, chained to the upstream `TACT.sig` via `inputSig`. H6 (CLI verdict, not LLM): `thresholds.passed` and `followups[]` are computed by the CLI; the LLM only consumes them.

## Skill presence and when to use

On the main loop run `peaks skill presence:set peaks-mut --project <repo> --mode <mode> --gate startup`, install the statusline on first run (`peaks statusline install --project <repo>`), and read project memory with `peaks project memories --project <repo> --json --kind <project|decision|convention|rule|reference|feedback|module|lesson|bug|investigation|technical-pattern|project-rule|design|handoff|session-handoff|project-todo|publish-closure|project-closure|slice-closure|slice-pilot-findings|sediment>` (`.peaks/PROJECT.md` is only a human timeline). **When invoked as a sub-agent (peaks-code swarm):** do NOT call `peaks skill presence:set` (Code owns the active-skill marker) and do NOT spawn your own session; resolve the parent sid with `peaks session info --active` or pass `--session-id <parent-sid>`. At the end run `peaks skill presence:clear --project <repo>`.

peaks-code or peaks-rd dispatches peaks-mut after TACT.sig exists. The flow:

1. peaks-mut takes explicit inputs (`--test-files`, `--mutate`); there is no `--audience` view.
2. Stryker mutates the sources under test; every survivor lands in the `mutation` block of `mut-report.json`.
3. AssertScanner records the 5 weak-assertion patterns above in `mut-report.json`.
4. The report's MUT.sig chains to `TACT.sig` via `inputSig`.
5. peaks-qa reads `mut/mut-report.json` during validation; the contract treats its absence as a warning, not a gate failure.

## CLI (exact parser flag shapes)

```
peaks mut run     # full audit (Stryker + assertion scan + report)
peaks mut mutants # Stryker only; stub-assertions report
peaks mut asserts # AST scan only; empty-mutation report
peaks mut report  # re-read a previously-written mut-report.json
```

All artifact-producing subcommands require `--session-id <sid>` (one-axis envelope). `--change-id` is never accepted on the `peaks mut` parser. In the Flags column a bare flag is **required** and a flag in `[...]` is **optional**. `peaks mut asserts` has no `--mutate`: it never runs Stryker.

| Subcommand | Flags | What it writes | Exit code |
| --- | --- | --- | --- |
| `run` | `--project <path> --test-files <files...> [--mutate <patterns...>] [--ignore <patterns...>] --input-sig <hex> --session-id <sid> --out <path> [--json]` | full `MutReportJson` (mutation + assertions + followups) | `1` if `thresholds.passed === false` |
| `mutants` | `--project <path> --test-files <files...> [--mutate <patterns...>] [--ignore <patterns...>] --input-sig <hex> --session-id <sid> --out <path> [--json]` | full `MutReportJson` with empty assertions | `1` if `thresholds.passed === false` |
| `asserts` | `--project <path> --test-files <files...> --input-sig <hex> --session-id <sid> --out <path> [--json]` | full `MutReportJson` with empty mutation | `1` if `thresholds.passed === false` |
| `report` | `--in <path> --session-id <sid> [--json]` | nothing on disk — one-line summary | `1` if input `thresholds.passed === false`; `2` on invalid JSON or schema failure |

MEASURED: `peaks mut asserts` writes an empty mutation block and sets `thresholds.evaluated.mutation = false`, so `mutation.killRate` is not judged — only assertions decide `thresholds.passed`; the exit code is `1` when `assertions.weakRate` exceeds the max and `0` otherwise. Read `assertions.weakRate`, not the exit code alone. `--json` emits `{ ok, sha256, passed, path }` (run/mutants/asserts) or a structured summary (report); JSON-parse / Zod failures go to stderr with `INVALID_JSON` / `INVALID`.

**Scope and Stryker configuration.** `--mutate <patterns...>` is the mutation scope relative to `--project`; without it the runner falls back to a project-root `stryker.conf.js`, and with neither the run is refused with `MUT_MUTATE_PATTERN_REQUIRED`. Stryker options are built programmatically (`buildStrykerOptions`); a project-root `stryker.conf.js` is an optional backwards-compatible fallback, and CLI options win over it. `--ignore <patterns...>` names paths that must not be copied into the Stryker sandbox (repeatable; builder always appends `.stryker-tmp`) — use it for gitignored symlink/junction fixture trees that otherwise fail the copy with `EPERM`.

When a Stryker run fails, the CLI writes `<out dir>/stryker-failure.log` (error chain + Stryker's own log) and names its absolute path in `data.diagnosticPath` and `nextActions`; Stryker's bare "Something went wrong in the initial test run" is not a diagnosis. Named error codes: `MUT_MUTATE_PATTERN_REQUIRED`, `MUT_NO_MUTANTS` (0 mutants is a config error, not a pass), `MUT_TOOLCHAIN_UNAVAILABLE` (`@stryker-mutator/vitest-runner` unresolved), `MUT_FAILED` (fallback).

**The two root scripts.** `pnpm mut:run` runs `peaks mut run` over the four `stryker.conf.js` mutate targets; `pnpm mut:scan` runs `peaks mut asserts` only. Both carry `--input-sig` and `--session-id` as PLACEHOLDER values: the `--input-sig` PLACEHOLDER is 64 zeros, **not** a real TACT.sig. Replace it with the value from `peaks tact read --artifact .peaks/_runtime/<sessionId>/rd/impl.json --project <repo> --json | jq -r '.sha256'` and replace `--session-id` with your session id. Reports land under `.peaks/_runtime/<sessionId>/mut/` (gitignored; never version-controlled).

## Thresholds (default, no override channel)

| Metric | Default | Severity of the emitted followup | Override |
| --- | --- | --- | --- |
| `mutationKillRateMin` | `0.89` | `soft` — `issue: low_kill_rate` | none |
| `weakAssertionRateMax` | `0.05` | `hard` — `issue: high_weak_assertions` | none |

A breach sets `thresholds.passed = false`. `buildMutReport` takes thresholds as input and falls back to `DEFAULT_THRESHOLDS`; the CLI never overrides them. `passed` is the sole gate for `process.exitCode` from `peaks mut run` (`1` when false).

## Failure branches

- If `--mutate` is absent and no project-root `stryker.conf.js` exists → refused with `MUT_MUTATE_PATTERN_REQUIRED`; STOP and ask for the scope, never guess it.
- If Stryker's initial test run fails → read `data.diagnosticPath` (`stryker-failure.log`); the bare summary hides the real cause.
- If the report's `inputSig` does not match the current TACT.sig → the report is stale; hand it back to peaks-qa and re-run; never patch the sig.
- If `peaks mut run` exits `1` → surface the failure to peaks-qa and the person; do not retry with a relaxed config unless they explicitly ask.
- If a reader cannot tell which tests assert nothing → also report by hand what the AST scanner cannot see: tautologies such as `expect(<metric>).toBeGreaterThanOrEqual(0)`, assertions only inside an `if`, a guard-return before any assertion (de-facto skip), or a `continue` that skips the only assertion in a loop. Report those classes separately from the 5 scanner patterns; counts come from the runner's output, a glob count is labelled as such.

## Report shape (link to types)

`MutReportJson` is validated by `MutReportSchema` (Zod); source of truth `packages/peaks-loop-mut/src/services/mut/types.ts`. Top-level fields: `version: '1.0'`, `sha256` (MUT.sig; `generatedAt` and `sha256` excluded from hashing so re-runs on unchanged inputs give the same sig), `generatedAt`, `inputSig` (TACT.sig, 64-hex), `mutation` (`tool`, `mutantsTotal`, `mutantsKilled`, `mutantsSurvived`, `mutantsTimeout`, `killRate`, `byFile[]` with `survived[]`), `assertions` (`totalAssertions`, `weakAssertions`, `weakRate`, `weakPatterns[]`), `thresholds` (includes `passed`), `followups[]` (`{ file, issue, severity, suggestion }`, `issue ∈ {low_kill_rate, high_weak_assertions}`). Service-layer code: `packages/peaks-loop-mut/src/services/mut/` (`types.ts`, `assert-scanner.ts`, `mut-runner.ts`, `thresholds.ts`, `report-builder.ts`, `stryker-options.ts`, `production-stryker.ts`).

## One-axis envelope and independent context

peaks-mut writes the report to `--out` (CLI creates the parent; it does **not** enforce a `.peaks/_runtime/<sessionId>/` prefix — put it there yourself). It never reads `.peaks/_sub_agents/...` and never accepts `--change-id`. Its inputs are only the test files and the sources under test (`--test-files`, `--mutate`); `strategy.md` / `impl.json` are not inputs, so peaks-mut cannot be biased by peaks-rd's design intent (PRD §4.2 防合谋). peaks-qa applies the same isolation when consuming MUT.sig. Karpathy-relevant: never report `thresholds.passed = true` if the assertion scan was skipped; never silently swallow a `WeakExample` or `Followup.suggestion`.

## Default runbook (commands; the LLM runs them)

```bash
peaks skill runbook peaks-mut --json
# 1. Produce upstream chain if missing (STRAT.sig → TACT.sig); --out must live under .peaks/_runtime/<sid>/
peaks strat write --project <repo> --session-id <sid> --out .peaks/_runtime/<sid>/rd/strategy.md \
  --goal <text> --root-cause <text> --impact <paths...> --design <text> --json
peaks tact write --project <repo> --session-id <sid> --strategy .peaks/_runtime/<sid>/rd/strategy.md.json \
  --out .peaks/_runtime/<sid>/rd/impl.json --changed-files <paths...> --json
# 2. TACT.sig anchor
peaks tact read --artifact .peaks/_runtime/<sid>/rd/impl.json --project <repo> --json | jq -r '.sha256'
# 3. Inventory test files that import the sources under test (no CLI list command)
# 4. Full audit
peaks mut run --project <repo> --test-files <files...> --mutate <patterns...> \
  --input-sig <tact.sig> --session-id <sid> --out .peaks/_runtime/<sid>/mut/mut-report.json --json
# 5. Optional human read / partial runs / cleanup
peaks mut report --in .peaks/_runtime/<sid>/mut/mut-report.json --session-id <sid>
peaks mut mutants --project <repo> --test-files <files...> --mutate <patterns...> --input-sig <tact.sig> --session-id <sid> --out <path> --json
peaks mut asserts --project <repo> --test-files <files...> --input-sig <tact.sig> --session-id <sid> --out <path> --json
peaks skill presence:clear --project <repo>
```

**Transition verification gates (MANDATORY — run the command, see the output).** After `peaks mut run`, `ls .peaks/_runtime/<session-id>/mut/mut-report.json` must show one report (missing → STOP, CLI failed). Before handoff: `jq -r '.inputSig'` must equal the upstream TACT.sig (mismatch → STOP, re-run with the right `--input-sig`) and `jq -r '.sha256'` must be 64-char lowercase hex. When a human or CI checks `passed`, read `jq -r '.thresholds.passed'` (`false` means the CLI exited 1).

## Boundaries (Hard rules — do not)

- Do not write tests, modify source under test, or pick mutation strategies; peaks-mut only measures and reports.
- Do not commit mut-report.json to source control (session-scoped ephemeral state).
- Do not bypass thresholds via the LLM: if `peaks mut run` exits `1`, surface it; never retry with a relaxed config unless the person explicitly asks.
- Do not run Stryker outside `peaks mut run | mutants` (runner requires the injected `invokeStryker`).
- Do not call `peaks mut report` against a report whose `inputSig` does not match the current TACT.sig — stale is not authoritative.
- Do not accept `--change-id` or read `.peaks/_sub_agents/...`.

## Standards

Shared loop-engineering rules: `.peaks/standards/loop-engineering-guidelines.md`.

## Output contract

- Produces: `mut-report.json` holding the canonical `MutReportJson` audit report
- Format: JSON object with required fields `version` (string), `sha256` (string), `inputSig` (string), `mutation` (object), `assertions` (object), `thresholds` (object), `followups` (array)
- Validate: `peaks mut report --in <path> --session-id <sid> --json` re-reads `mut-report.json` and exits 0 when `thresholds.passed` is true
