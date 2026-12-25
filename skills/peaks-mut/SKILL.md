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

- **Independent reads run together — in parallel tools, not queued Bash.** Issue probes with parallel `Read` / `Grep` / `Glob` tool calls (or parallel read-only readers), never several `Bash` tool calls in one turn: Claude Code queues Bash calls (one Running, the rest Waiting) and runs the PreToolUse hooks on each one. Prefer the dedicated `Grep` / `Glob` tools over shell `grep` for code search; combine patterns over the same tree into one search and let it respect `.gitignore` (skipping `node_modules`, `.umi`, `dist`).
- **Evaluate Bash vs `peaks exec` — prefer `peaks exec`, fall back to Bash when it does not fit.** For multiple independent commands, checks, codemods, or detectors — especially across repos or toolchains — evaluate the batch first and prefer `peaks exec --manifest <file> --json` (bounded OS-level concurrency, per-task cwd/argv, logs, timeouts, process-tree cleanup; Go runner preferred, Node fallback). Use the harness Bash tool when `peaks exec` is not suitable: a single command, a dependency chain, interactive work, shell syntax/streaming output, or a quick one-off where writing a manifest costs more than it saves; if you do run independent shell commands in Bash, keep them in ONE Bash call (background subshells with `&` and `wait`, `xargs -P`, or a script) — never several Bash tool calls in one turn. If a shell `grep` is unavoidable, scope the path and exclude `node_modules`/`.umi`/`dist`. Keep anything sharing writes, git index, ports, or daemon state serial.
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

## Single-axis naming convention

> **Read once at the top of this file; the rest of the skill is written against it.**

The `.peaks/` workspace has a **single scope axis** — **session-id** (ephemeral state at `.peaks/_runtime/<sessionId>/...`) — with a nested **sub-agent axis** under `.peaks/_sub_agents/<sessionId>/...`. The peaks-loop change-id axis was retired in slice `2026-06-29-change-id-root-removal`: a date-stamped / change-id-style directory must never sit at the top level of `.peaks/` (it belongs under `.peaks/_runtime/<sessionId>/`), and `tests/unit/workspace/top-level-change-id-guard.test.ts` refuses one. Use `<sessionId>` for runtime paths (NEVER a bare `<sid>` path; the CLI's own help text spells the flag placeholder `<sid>`). CLI axis mapping: session-id → `peaks session *`; sub-agent → `peaks sub-agent *`; request-scoped artifacts → `peaks request *`. Normative by documentation only — the guard that once asserted (a) zero bare `<sid>`, (b) an axis label on every runtime path, and (c) this callout's presence was retired in `457b9a87`. Comply by convention.

# Peaks-Loop Mut

Catches **test fake-green** — the failure mode where coverage numbers look fine but tests do not actually exercise behavior (PRD §1.1(二) / §4.2 验收审计 / §7 阶段二).

## Skill presence (MANDATORY first action)

Before any analysis or tool call, immediately run:

```bash
peaks skill presence:set peaks-mut --project <repo> --mode <mode> --gate startup
```

**When invoked as a sub-agent (peaks-code swarm):** do NOT call `peaks skill presence:set` (Code owns the active-skill marker) and do NOT spawn your own session. Use the parent's sid — resolve it with `peaks session info --active` (the on-disk `.peaks/_runtime/session.json` path is internal and must NOT be read directly) or pass `--session-id <parent-sid>` to any session-creating CLI.

On the first presence:set in a project, ensure the out-of-band status bar is installed so the user can see at a glance that Peaks is orchestrating — it renders the active skill in Claude Code's terminal status line, independent of model output:

```bash
peaks statusline install --project <repo>   # idempotent; skips if already installed
```

Read persistent project memory via CLI (durable, LLM-authored memories):

```bash
peaks project memories --project <repo> --json
```

This returns durable memories from `.peaks/memory` — decisions, conventions, modules, and rules captured in past sessions. **Gate — filter with a real kind only.** Filter with `--kind <project|decision|convention|rule|reference|feedback|module|lesson|bug|investigation|technical-pattern|project-rule|design|handoff|session-handoff|project-todo|publish-closure|project-closure|slice-closure|slice-pilot-findings|sediment>`. (`.peaks/PROJECT.md` is a human-readable session timeline only.)
Then display: `Peaks-Loop Skill: peaks-mut | Peaks-Loop Role: <role> | Peaks-Loop Gate: startup | Peaks-Loop Context: <ratio%> (<zone>) | Next: <one short action>`. Update with `peaks skill presence:set peaks-mut --project <repo> --mode <mode> --gate <gate>` when gates change. When the role's work ends, run `peaks skill presence:clear --project <repo>`.

## What peaks-mut actually does

Two independent signals feed a single report:

1. **Mutation testing** — Stryker mutates source code under test. Existing tests must KILL each mutant. A low kill rate means tests accept behaviour changes that should fail them. Default tool: `stryker`. Schema reserves `mutmut` and `go-mutesting` for future slices.
2. **Weak-assertion scan** — regex/AST scan over test files for 5 patterns that do not pin a value: `toBeDefined`, `toBeTruthy`, `toEqual-self`, `expect-anything`, `toBe-self`. Each hit is a `WeakExample` (file + line + code).

Both signals are combined into `MutReportJson` (version `1.0`) with MUT.sig = `sha256` of canonicalised content, chained to the upstream TACT.sig via the `inputSig` field. H6 (CLI裁决, not LLM): `thresholds.passed` and `followups[]` are computed by the CLI; the LLM only consumes them.

## When to use

peaks-code or peaks-rd dispatches peaks-mut after peaks-rd/战术 (TACT.sig exists). The flow:

1. peaks-mut takes the test files and the sources under test as explicit inputs (`--test-files`, `--mutate`); there is no `--audience` view to consume.
2. Stryker mutates test-target source code; existing tests must kill the mutants, and every survivor lands in the `mutation` block of `mut-report.json`.
3. AssertScanner finds 5 weak-assertion patterns: `toBeDefined`, `toBeTruthy`, `toEqual-self`, `expect-anything`, `toBe-self`.
4. Outputs `mut-report.json` with `MUT.sig` chained to `TACT.sig` (inputSig field).
5. peaks-qa reads the mut report during validation — `peaks verdict aggregate` reads `mut/mut-report.json`, and the contract treats its absence as a warning rather than a gate failure.

## Failure branches

- If `--mutate` is absent and no project-root `stryker.conf.js` exists → the run is refused with `MUT_MUTATE_PATTERN_REQUIRED`; stop and ask for the scope, never guess it.
- If Stryker's initial test run fails → read the path in `data.diagnosticPath` (`stryker-failure.log`); otherwise the bare "Something went wrong" summary hides the real cause.
- If the report's `inputSig` does not match the current TACT.sig → the report is stale; hand it back to peaks-qa and re-run, never patch the sig.

## Thresholds (default)

| Metric                 | Default | Severity of the emitted followup                            | Override |
| ---------------------- | ------- | ----------------------------------------------------------- | -------- |
| `mutationKillRateMin`  | `0.89`  | `soft` — the followup carries `issue: low_kill_rate`        | none     |
| `weakAssertionRateMax` | `0.05`  | `hard` — the followup carries `issue: high_weak_assertions` | none     |

A breach sets `thresholds.passed = false`. There is **no** override channel: `buildMutReport` takes the thresholds as an input, falls back to `DEFAULT_THRESHOLDS`, and the CLI never overrides them — so the two defaults above are the only numbers that can apply. `passed` is the sole gate for `process.exitCode` from `peaks mut run` (`1` when it is `false`).

## CLI

```
peaks mut run     # full audit (Stryker + assertion scan + report)
peaks mut mutants # Stryker only; stub-assertions report
peaks mut asserts # AST scan only; empty-mutation report
peaks mut report  # re-read a previously-written mut-report.json
```

All artifact-producing subcommands require `--session-id <sid>` (one-axis envelope: the artifact is keyed by the session id). `--change-id` is **never** accepted on the `peaks mut` parser — plan 1 followup hotfix (change `81f00ce`) forbids it.

| Subcommand | Flags                                                                                                                          | What it writes                                           | Exit code                                                                                  |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `run`      | `--project <path> --test-files <files...> [--mutate <patterns...>] [--ignore <patterns...>] --input-sig <hex> --session-id <sid> --out <path> [--json]` | full `MutReportJson` (mutation + assertions + followups) | `1` if `thresholds.passed === false`                                                       |
| `mutants`  | `--project <path> --test-files <files...> [--mutate <patterns...>] [--ignore <patterns...>] --input-sig <hex> --session-id <sid> --out <path> [--json]` | full `MutReportJson` with empty assertions               | `1` if `thresholds.passed === false`                                                       |
| `asserts`  | `--project <path> --test-files <files...> --input-sig <hex> --session-id <sid> --out <path> [--json]`                          | full `MutReportJson` with empty mutation                 | `1` if `thresholds.passed === false`                                                       |
| `report`   | `--in <path> --session-id <sid> [--json]`                                                                                      | nothing on disk — re-emits a one-line summary            | `1` if input report's `thresholds.passed === false`; `2` on invalid JSON or schema failure |

In the **Flags** column a bare flag is **required** and a flag in `[...]` is **optional**. `peaks mut asserts` has no `--mutate`: it never runs Stryker.

MEASURED: `peaks mut asserts` writes an **empty** mutation block and records `thresholds.evaluated.mutation = false`, so `mutation.killRate` is **not judged** — only the assertions axis decides `thresholds.passed`. On a successful scan the exit code is `1` when `assertions.weakRate` exceeds `weakAssertionRateMax` (default `0.05`), and `0` otherwise; it is not always `1`. Read `assertions.weakRate` for the assertion verdict, not the exit code alone.

**The five scanner patterns are a floor, not the answer.** When the person asks which tests
assert nothing, also report what the AST scanner cannot see, by hand:

- `expect(<non-negative metric>).toBeGreaterThanOrEqual(0)` is a tautology; it can never fail.
- A test whose only assertion sits inside an `if` branch passes vacuously on the other path.
- **A guard-return before any assertion is a de-facto skip**: `if (!ready) { console.warn('skip'); return; }`
  with no assertion above it reports green while asserting nothing. Check the four blocks in this
  repository that do it: the precheck and version-parity gates, the IDE install dispatch, and the
  no-magic-numbers config.
- **A `continue` inside a loop can skip the assertion on every iteration** when the loop body is the
  only place it lives — walk each `for`/`while` that contains an `expect` and say what guarantees an
  iteration reaches it.
- A self-comparison hit is a no-op only when the receiver really is the same value in the same
  assertion statement; the scanner already excludes `.not` matchers and receivers taken from a
  previous statement, so treat a reported hit as genuine.

Report those classes separately from the scanner's `toBeDefined` / `toBeTruthy` counts — weak
is not the same as "equal to no assertion", and the person asked for the latter. Counts come from
the runner's own output; a file count you took from a glob is labelled as such.

`--json` emits `{ ok, sha256, passed, path }` (run/mutants/asserts) or a structured summary object (report). Without `--json`, plain text is written to stdout. Failures from JSON parse / Zod validation go to stderr with `INVALID_JSON` / `INVALID` prefix.

### Mutation scope and the Stryker configuration

`--mutate <patterns...>` is the **mutation scope**: source patterns, relative to `--project`. It is optional on the parser but required in practice — without it the runner falls back to a project-root `stryker.conf.js`, and with neither the run is refused with the named code `MUT_MUTATE_PATTERN_REQUIRED`.

The Stryker configuration is **built programmatically** by the CLI (`peaks-loop-mut` → `buildStrykerOptions`): the test runner, the timing, the coverage mode and the mutation scope all come from the flags. A project-root `stryker.conf.js` is **optional** — a backwards-compatible fallback for projects that already ship one. When one exists, the CLI's own options win over it (Stryker overlays the CLI options over the config file).

`--ignore <patterns...>` names paths that must **not** be copied into the Stryker sandbox (repeatable: `--ignore .peaks --ignore dist`). It is optional and empty by default; the builder always appends `.stryker-tmp`, because the sandbox must never be copied into itself. Use it on a repository whose gitignored directories hold symlinks or junction fixtures: Stryker copies the whole project into `.stryker-tmp/sandbox-*`, and such a tree makes that copy fail with `EPERM` unless it is ignored.

When a Stryker run fails, the CLI writes `<out dir>/stryker-failure.log` — the error chain plus the log Stryker itself wrote — and names that absolute path in the envelope's `data.diagnosticPath` and `nextActions`. Stryker's console log is off (stdout belongs to `--json`), so this file is the only place the real reason appears: `Something went wrong in the initial test run` is Stryker's bare summary, not a diagnosis. A successful run writes no diagnostic.

Named error codes the mut family can emit:

| Code                          | Meaning                                                                       |
| ----------------------------- | ----------------------------------------------------------------------------- |
| `MUT_MUTATE_PATTERN_REQUIRED` | no `--mutate` scope and no project-root `stryker.conf.js` to fall back to     |
| `MUT_NO_MUTANTS`              | the run produced 0 mutants — a configuration error, not a passing measurement |
| `MUT_TOOLCHAIN_UNAVAILABLE`   | the `@stryker-mutator/vitest-runner` plugin could not be resolved             |
| `MUT_FAILED`                  | the fallback for a failure that carries no named code of its own              |

A failure envelope is written to stderr and the exit code is non-zero (`1`).

### The two root scripts

The repository ships two ready-to-run scripts:

| Script          | Command                                                        | Placeholders                                            |
| --------------- | -------------------------------------------------------------- | ------------------------------------------------------- |
| `pnpm mut:run`  | `peaks mut run` over the four `stryker.conf.js` mutate targets | `--input-sig` and `--session-id` are PLACEHOLDER values |
| `pnpm mut:scan` | `peaks mut asserts` — the assertion scan only, no Stryker      | same                                                    |

The `--input-sig` PLACEHOLDER is 64 zeros — it is **not** a real TACT.sig. Take the real one from `peaks tact read --artifact .peaks/_runtime/<sessionId>/rd/impl.json --project <repo> --json | jq -r '.sha256'` and replace it, and replace the `--session-id` PLACEHOLDER with the session id you are working in. The reports land under `.peaks/_runtime/<sessionId>/mut/`, which is gitignored: a `mut-report.json` is session-scoped ephemeral state and must never enter version control.

## Report shape (link to types)

`MutReportJson` is the canonical artifact, validated by `MutReportSchema` (Zod). Source of truth: `packages/peaks-loop-mut/src/services/mut/types.ts`. Top-level fields:

```ts
interface MutReportJson {
  readonly version: '1.0';
  readonly sha256: string; // MUT.sig — sha256 of canonicalised content
  readonly generatedAt: string; // ISO 8601 — excluded from the sha256 digest
  readonly inputSig: string; // TACT.sig (64-hex) — chain anchor
  readonly mutation: MutationReport;
  readonly assertions: AssertionsReport;
  readonly thresholds: ThresholdsConfig; // includes `passed: boolean`
  readonly followups: ReadonlyArray<Followup>;
}
```

`MutationReport` carries `tool`, `mutantsTotal`, `mutantsKilled`, `mutantsSurvived`, `mutantsTimeout`, `killRate` (0..1), and `byFile[]` with per-file kill rate + `survived[]` of `{ line, mutation, survivedBecause }`. `AssertionsReport` carries `totalAssertions`, `weakAssertions`, `weakRate` (0..1), and `weakPatterns[]` of `{ pattern, count, examples[] }` (examples are capped at file+line+code per WeakPatternSchema). `Followup` has `{ file, issue, severity, suggestion }` where `issue ∈ {low_kill_rate, high_weak_assertions}` and `severity ∈ {soft, hard}`.

The MUT.sig digest is **deterministic**: object keys are sorted recursively, `generatedAt` and `sha256` are excluded before hashing, so re-running peaks-mut on unchanged inputs always produces the same sig (good for `peaks-qa` regression detection).

## One-axis envelope invariant

peaks-mut writes the report to the path given by `--out` (the CLI creates the parent directory; it does **not** enforce a `.peaks/_runtime/<sessionId>/` prefix — put the report there yourself). It never reads from `.peaks/_sub_agents/...`, and it never accepts `--change-id`. This invariant matches peaks-qa / peaks-context and keeps the chain MUT.sig → TACT.sig → PRD sig auditable in one place.

## Independent context (防合谋)

peaks-mut's inputs are the test files and the sources under test — the CLI takes them as `--test-files` and `--mutate` and reads nothing else (PRD §4.2 防合谋). The strategy / implementation artifacts (`strategy.md`, `impl.json`) are not part of any mut input, so peaks-mut cannot be biased by peaks-rd's design intent when judging test quality. peaks-qa applies the same isolation when it consumes MUT.sig.

## Karpathy guidelines

All 4 guidelines injected (same as peaks-rd). The two relevant ones here:

- **Truthfulness about completion** — peaks-mut MUST NOT report `thresholds.passed = true` if the assertion scan was skipped (e.g. `peaks mut mutants` was run instead of `peaks mut run`). The CLI sets the value from real measurements; the LLM only reads it.
- **No silent swallowing** — peaks-mut MUST NOT silently swallow assertion violations. Every `WeakExample` is preserved in the report (capped per pattern), every `Followup.suggestion` is concrete, and the CLI exit code reflects `thresholds.passed`.

## Default runbook

```bash
# 0. Confirm mut's own runbook integrity
peaks skill runbook peaks-mut --json
peaks skill presence:set peaks-mut --project <repo>  # show persistent skill presence every turn

# 1. Produce the upstream chain (STRAT.sig → TACT.sig) if it does not exist yet.
#    Both write commands are one-axis: --session-id is required and every
#    --out must live under .peaks/_runtime/<sid>/.
peaks strat write \
  --project <repo> \
  --session-id <sid> \
  --out .peaks/_runtime/<sid>/rd/strategy.md \
  --goal <text> \
  --root-cause <text> \
  --impact <paths...> \
  --design <text> \
  --json
#    Writes strategy.md (ending with `STRAT.sig: <64-hex>`) plus its JSON
#    sibling .peaks/_runtime/<sid>/rd/strategy.md.json.

peaks tact write \
  --project <repo> \
  --session-id <sid> \
  --strategy .peaks/_runtime/<sid>/rd/strategy.md.json \
  --out .peaks/_runtime/<sid>/rd/impl.json \
  --changed-files <paths...> \
  --json
#    Verifies the strategy JSON's recomputed sha256, runs the AST gate, then
#    writes impl.json with inputSig = STRAT.sig. An AST violation refuses and
#    writes nothing. `--ast-context '<json>'` supplies { deps, docSummaries };
#    omitted means the documented empty context (no API-name violations).

# 2. Get the upstream TACT.sig (the chain anchor for MUT.sig)
peaks tact read --artifact .peaks/_runtime/<sid>/rd/impl.json --project <repo> --json | jq -r '.sha256'

# 3. Inventory the test files. There is NO CLI command that lists them
#    (`peaks context` has only layer / status / check, and no --audience
#    option), and `--test-files` takes explicit paths relative to --project.
#    List the test files that import the sources under test.

# 4. Run the full audit
peaks mut run \
  --project <repo> \
  --test-files <files...> \
  --mutate <patterns...> \
  --input-sig <tact.sig> \
  --session-id <sid> \
  --out .peaks/_runtime/<sid>/mut/mut-report.json \
  --json

# 5. Inspect the report (optional, for human readers)
peaks mut report \
  --in .peaks/_runtime/<sid>/mut/mut-report.json \
  --session-id <sid>

# 6. Sub-runs when the slice is small or partial (e.g. CI)
peaks mut mutants --project <repo> --test-files <files...> --mutate <patterns...> --input-sig <tact.sig> --session-id <sid> --out <path> --json
peaks mut asserts --project <repo> --test-files <files...> --input-sig <tact.sig> --session-id <sid> --out <path> --json

# 7. Clean up
peaks skill presence:clear --project <repo>
```

### Transition verification gates (MANDATORY — run the command, see the output)

You cannot declare peaks-mut complete from memory. Each gate below is a command you **MUST run** and whose output you **MUST see** before proceeding.

**Peaks-Loop Gate A — After `peaks mut run`:**

```bash
ls .peaks/_runtime/<session-id>/mut/mut-report.json
# Expected: a single mut-report.json file. Missing → STOP, the CLI failed.
```

**Peaks-Loop Gate B — Before handing off to peaks-qa (MUT.sig chain is valid):**

```bash
# The report's inputSig MUST equal the upstream TACT.sig.
jq -r '.inputSig' .peaks/_runtime/<session-id>/mut/mut-report.json
# Expected: a 64-char lowercase hex string matching peaks tact read's sha256.
# Mismatch → STOP, the chain is broken — re-run peaks mut run with the right --input-sig.

# The report's own sha256 MUST be a 64-char lowercase hex.
jq -r '.sha256' .peaks/_runtime/<session-id>/mut/mut-report.json
# Expected: 64-char hex. Mismatch → STOP, the CLI wrote garbage.
```

**Peaks-Loop Gate C — Threshold verdict (when a human or CI checks `passed`):**

```bash
jq -r '.thresholds.passed' .peaks/_runtime/<session-id>/mut/mut-report.json
# Expected: `true` (pass) or `false` (fail). When false, the CLI exited with code 1.
```

## Boundaries (Hard rules — do not)

- Do not write tests, do not modify source under test, do not pick mutation strategies. peaks-mut only **measures** the test suite and **reports** the verdict.
- Do not commit mut-report.json to source control; it is session-scoped ephemeral state.
- Do not bypass thresholds via the LLM: if `peaks mut run` exits `1`, surface the failure to peaks-qa and the user — do not retry with a relaxed config unless they explicitly ask.
- Do not run Stryker outside `peaks mut run | mutants`; the runner requires the injected `invokeStryker`, and the Stryker configuration is built programmatically from the flags. A project-root `stryker.conf.js` is an optional backwards-compatible fallback, not a requirement.
- Do not call `peaks mut report` against a report whose `inputSig` does not match the current TACT.sig — that is a stale report, not authoritative.

## Standards

Shared loop-engineering rules this skill follows: `.peaks/standards/loop-engineering-guidelines.md`.

Reference: `packages/peaks-loop-mut/src/services/mut/` for the service-layer code (`types.ts`, `assert-scanner.ts`, `mut-runner.ts`, `thresholds.ts`, `report-builder.ts`, `stryker-options.ts`, `production-stryker.ts`).

## Output contract

- Produces: `mut-report.json` holding the canonical `MutReportJson` audit report
- Format: JSON object with required fields `version` (string), `sha256` (string), `inputSig` (string), `mutation` (object), `assertions` (object), `thresholds` (object), `followups` (array)
- Validate: `peaks mut report --in <path> --session-id <sid> --json` re-reads `mut-report.json` and exits 0 when `thresholds.passed` is true
