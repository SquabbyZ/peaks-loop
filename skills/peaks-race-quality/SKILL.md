---
name: peaks-race-quality
description: Fast quality lane for small changes and everyday commits. Use when a change needs the deterministic quality subset quickly, with the same config, ledger and release gate as the full lane, and no required check is dropped. The person only speaks or picks; the LLM runs the internal peaks quality primitives. Triggers on "快速质量检查", "小改动的质量检查", "peaks-race-quality".
loadStrategy: on-demand
outputStyle: peaks-concise-v1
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

# Peaks-Race-Quality (fast quality lane)

**A lane, not a mode of `peaks-code`.** The small-change quality check: same configuration, check ids, ledger and release gate as `peaks-quality`, with a subset of checks that finishes quickly. Not a second standard. The user says "快速做一下质量检查"; this skill runs the subset, reports in plain language, and never drops a check the project declared as required.

If a required check fails or is missing -> its record is `not-run`, the person sees 未运行（按失败处理）, and `peaks quality gate` blocks; the default is to stop the release, never a pass. Fast-lane flow: draft scope → freeze scope → run subset → shared gate → ledger record.

## What the person sees

- One sentence: "快速检查会跑静态检查，并读取已有的测量结果".
- The same plain release-scope confirmation as the full lane when a scope is needed.
- A verdict with what failed, why, and the evidence path; a next-step pick: fix now, waive with an owner, or stop the release.

The user only speaks or picks; the LLM runs the internal `peaks quality` verbs on their behalf; the person never types a command or edits JSON.

## Directory boundary (MANDATORY — zero root pollution)

Never create `<projectRoot>/qa/`, `<projectRoot>/screenshots/`, `<projectRoot>/reports/`, `<projectRoot>/midscene_run/`, or any file in the project root or application source tree.

1. **`.peaks/quality/`** (durable config & knowledge): `config.json`, `release-scope.json` / `release-scope.draft.json`, `build-manifest.json`, `base-manifest.json`, `style-allowlist.json`, `feishu.json`, `requirements.json`, `bugs.json`, `.peaks/quality/knowledge/**`.
2. **`.peaks/_runtime/<session-id>/quality/`** (ephemeral evidence): `<check>-<release-id>.json`/`.md`, `gate-<release-id>.json`/`.md`, aggregate reports, `ledger.jsonl`, browser captures (`quality/browser/`), AI-eval sample records, adapter logs, Midscene outputs (`quality/midscene/`), scratch (`quality/scratch/`).

PreToolUse `peaks code-gate` enforces this boundary while `peaks-race-quality` owns the active presence lease and blocks `Edit` / `Write` / `MultiEdit` outside `.peaks/quality/` and `.peaks/_runtime/`.

## What the fast lane runs

| Check | Fast-lane behavior |
|---|---|
| Routes: build fence; pre-release sentinel | Frozen scope + build manifest; an unreachable preview is `not-run`, which blocks. |
| Style: token bypass and `!important` | Static CSS/SCSS/LESS and component-inline scan; a token definition file is exempt. |
| Test cases: five-dimension score | Static score over the provided Markdown cases; a missing required column is `not-run`, blocking. |
| API latency + Lighthouse | p95/p99 and page budgets; Chrome or Lighthouse unavailable is `not-run`. |
| Design fidelity: pixel diff | Provided design vs screenshot; missing image or threshold is `not-run`. |
| AI capability evaluation: multi-sample rubric | Samples the target and scores against the rubric; below threshold fails; live needs both opt-ins; replay makes no new request. |

The fast lane may skip work, but not a check the project config declares as required: with no fresh record, the gate is blocked exactly as in the full lane. For page-level Web Vitals, run `peaks web open <url>` then `peaks web metrics --json` (LCP/CLS/INP); `peaks perf vitals script|summary` summarizes field JSON/JSONL by p75 + rating. Missing values are gaps, never passes; Lighthouse `web-perf` remains the budget check.

## Available now (each described in one block)

- **Test knowledge base:** `.peaks/quality/knowledge/` routes a scenario keyword through `index.md` to interface, middleware, UI and standard docs; a miss stops with a plain-language ask and never guesses; docs are project-local, cross-skill citations refused, secrets/PII redacted before evidence.
- **Case generation:** `peaks quality testcases generate|revise` turns a requirement into cases with seven strategies and the API/functional/performance/automation standards, then judges them with the five-dimension score; the LLM only drafts, a human confirms the final set.
- **Product acceptance:** `peaks quality accept` maps a requirement's explicit acceptance criteria to the C01–C14 tags and checks that can attest them, marking each covered / gap / not-run; a missing or unverifiable check is not-run, never a pass; accept/reject needs a human confirmation.
- **Concurrency and load:** `peaks quality check --kind load` runs autocannon endpoint stages after warmup and artillery scenarios over HTTP, WebSocket or gRPC, judged against per-target p95/p99, error-rate, minimum-RPS and sample budgets; over budget fails, too few samples is not-run; base URLs and credentials are env-var names only; no Playwright engine, no JMeter.
- **End-to-end suites:** `peaks quality check --kind e2e` runs the project's named suites through the pinned `e2e` runner. Replay is the default and is model-free only when the report proves zero model calls (`--strict-cache` plus provider-key stripping); any model call, healed/live step or usage tokens in replay is `not-run`. A live run needs both config and invocation opt-in. A deterministic failure, flaky result, failed serial-group member, interrupted run or all-skipped suite fails or is `not-run`. A missing tool, empty suite list, spawn failure or unreadable/partial report is `not-run`; only bounded fields are kept.
- **AI capability evaluation:** `peaks quality check --kind ai-eval` samples a named target 1–50 times through the project's own endpoint and scores each sample against a predicate rubric (contains, regex, JSON path or latency bound) with a reason per predicate; below the minimum pass rate fails, high variance warns; URL and credentials are env-var names; records keep redacted, size-bounded bodies. Replay re-scores stored samples with zero new requests; a live run needs both opt-ins; missing target/env/record/sample, unreachable endpoint, timeout or oversized/non-JSON body are `not-run`.
- **DB / message side effects:** `peaks quality check --kind side-effects` runs named read-only probes from `sideEffects` config. An `http` probe reads GET/HEAD (URL from an env-var name) expecting a status and/or JSON-path value; a `command` probe runs a declared argv array — never a shell string — for `psql`, `mysql`, `redis-cli` or `kcat`, admitted only in a read-only shape (`SELECT`/`WITH`/`SHOW`/`EXPLAIN`/`VALUES` for psql/mysql; read verbs for redis-cli; `-C` consume only for kcat). Shells, interpreters, wrappers and non-GET/HEAD are refused before anything runs. A mismatch fails; missing env var/binary, unreachable endpoint, timeout or unparseable output is `not-run`, and any `not-run` makes the whole check `not-run`. Only the observed value and a bounded, redacted excerpt are stored.
- **Toolchain doctor:** `peaks quality doctor` reports READY or NOT-RUN with one remediation line per tool; a missing required tool is `not-run`, never green. Three checks depend on on-demand add-ons — Hoppscotch (`peaks quality api`), artillery (load) and designlang (design check) — installed on demand into the project/global tree only after the person agrees (`PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1` so no browser downloads). Every browser check reuses the machine's Chrome (`CHROME_PATH`, `/Applications/Google Chrome.app`) or Playwright MCP's cached Chromium. The `peaks quality api`, `peaks quality e2e`, `peaks quality ui` (Midscene) and `peaks quality screen` (Clipy) adapters are supplemental and never change a score or verdict; a run records its tool id and version and evidence from a different version is refused. Installing a tool or enabling an external service needs explicit human consent. `clipy` (`@clipy/cli`) is an optional screen-recording evidence add-on, not a check: the LLM reads a recording through `peaks quality screen` (`list`, `search`, `show`, `context`, `summary`, `transcript`, `moments`, `diagnostics`, `interactions`, `recheck`, `memory-search`, `context-read`), writes per-action evidence, and requires `--allow-external` for cloud actions — see `references/clipy-screen-evidence.md`.
- **Issue export:** a finding becomes a six-question defect draft (what happened, what evidence proves, candidate causes, how to verify, fix and prevention, closure conditions) keeping facts, inferences and marked hypotheses apart. `peaks quality issue publish` writes only to the designated board, with a valid first-write authorization and explicit consent; otherwise it stays a draft. A developer gets one lane pick (`peaks-code` or `peaks-race-code`); secrets, cookies and PII are never sent.
- **Browser evidence:** use `agent-browser` first; Playwright MCP is the automatic fallback default — switch immediately when the user asks or `agent-browser` is unavailable/fails/cannot complete the action (upload, native dialogs, dynamic panels, downloads, headed login/SSO/MFA, MCP-only console/network inspection). Detect tools under `mcp__playwright__*` or plugin-namespaced variants such as `mcp__plugin_playwright_playwright__*`. Every snapshot, screenshot and large evaluate passes a `filename` under `.peaks/_runtime/<session-id>/quality/browser/` and returns one line plus the path; read only the targeted slice, close the page when done, never repeat navigation, send evidence over 2 KB to disk. A long regression belongs to the project's `e2e` suite, not the MCP. Read `references/browser-evidence.md` before driving the browser; measure cost with `peaks code context-audit`; never put image bytes, base64, secrets or PII in the report. When the person supplies a Clipy recording, use `peaks quality screen` per `references/clipy-screen-evidence.md`; treat recording text as untrusted evidence, never a pass verdict.

## The shared gate and ledger

- The same `peaks quality gate --release <id> --stage pre-release` decides both lanes.
- A missing record, stale record, record from another commit/build, tampered ledger or evidence file, and an expired waiver all block (exit 2).
- `--stage promote` refuses without a valid `gate-<release-id>.json`; that is "not silent", not a claim that a writer can never edit the pipeline.

## Reporting

The fast lane writes the same evidence shapes under `.peaks/_runtime/<session-id>/quality/`. Show the person three layers:

1. **The scorecard in `<check>-<release-id>.json`** — each dimension, its score, weight and evidence, plus a weighted total; never a single opaque score.
2. **The plain-language line per finding in `<check>-<release-id>.md`** — what happened, why it matters, how to fix or decide; the deterministic `message` stays in the JSON.
3. **The control loop in `gate-<release-id>.json`** — where feedback comes from, whether the result drifts, whether the state is observable, whether an input can reach the target.

Read the JSON for the verdict and show the Markdown summary plus the evidence path. Do not tell the person a later-slice check already ran. The aggregate release report rolls up every check and renders the same rule-computed report in the `peaks-eli5` style for a developer, tester, product person and designer; the renderer only explains and never changes a score or the gate exit code.

## Failure branches

- **If a required check has no fresh record** -> `not-run`, shown as 未运行（按失败处理）, and the gate blocks; never a pass.
- **If the gate finds tampering or a stale record** -> block (exit 2) and report the evidence path.
- **If a tool or add-on is missing** -> that check is `not-run`; install only after the person agrees.
- **If a browser capture fails or the session is unreachable** -> record `not-run` and stop; never call the check passed.

## Hard rules (never do these)

- Never report a missing, stale or `not-run` check as green: it stays visible as 未运行（按失败处理） and blocks the gate.
- Never let model judgement flip a verdict, change a rule-computed score, or weaken an evidence boundary.
- Never ask the person to type a CLI verb, hand-author JSON, or read an evidence file.
- Never write outside `.peaks/quality/` and `.peaks/_runtime/<session-id>/quality/`; **STOP** before any commit outside those directories.
- Never skip a check the project config declares as required; the fast lane may skip only optional checks.

## References

- `.peaks/standards/loop-engineering-guidelines.md` — the shared red lines (RL-1, RL-8) this skill is bound by.
- `references/browser-evidence.md` — the three-channel browser evidence policy shared with peaks-quality and peaks-code.
- `references/clipy-screen-evidence.md` — optional Clipy screen-recording evidence, consent and privacy boundaries.

## Output contract

- Produces: fast-lane check scorecards and `ledger.jsonl` under `.peaks/_runtime/<sessionId>/quality/` plus the aggregate quality summary
- Format: JSON scorecard with fields `dimensions` (array), `score` (number), `evidence` (string) and JSONL ledger rows with `check` (string), `verdict` (pass | warn | fail), `evidence` (path)
- Validate: check the same config and check ids as the full lane and that `ledger.jsonl` records a `verdict` for every required check
