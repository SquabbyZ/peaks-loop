---
name: peaks-quality
description: Full quality lane for a release. Use when the person asks for a pre-release quality check, or when a release needs route, style, test-case, latency or frontend-performance evidence before it ships. The person only speaks or picks; the LLM runs the internal peaks quality primitives on their behalf. Triggers on "帮我做发布前质量检查", "质量跑道", "发布前检查", "quality gate".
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

# Peaks-Quality (full quality lane)

**This is a lane, not a mode of `peaks-code`.** It turns a release into a checked release: the user says "帮我做发布前质量检查"; the skill explains in one line what will happen, runs deterministic checks, and reports the outcome in plain language. The user only speaks or picks. The LLM runs `peaks quality scope draft`, `peaks quality scope freeze`, `peaks quality check` and `peaks quality gate` on their behalf; never ask the person to type a command, edit JSON or read an evidence file.

## What the person sees

1. One sentence naming `.peaks/quality/release-scope.draft.json` ("这次发布我会检查 4 类质量门，先确认发布范围").
2. A plain summary of the release scope + one multi-choice confirmation; the frozen scope is written to `.peaks/quality/release-scope.json` → then checks run.
3. A verdict in three parts: what failed, why it matters, the evidence path under `.peaks/_runtime/<session-id>/quality/`.
4. A next-step pick on failure (fix now, waive with an owner, stop the release), recorded in `.peaks/_runtime/<session-id>/quality/ledger.jsonl`.

## Directory boundary (MANDATORY — zero root pollution)

All reads and writes stay inside two `.peaks/` directories; never create `<projectRoot>/qa/`, `screenshots/`, `reports/`, `midscene_run/` or any file in the project root or source tree:

1. **`.peaks/quality/` (durable config & knowledge):** `config.json`, `release-scope.json` / `release-scope.draft.json`, `build-manifest.json`, `base-manifest.json`, `style-allowlist.json`, `feishu.json`, `requirements.json`, `bugs.json`, `.peaks/quality/knowledge/**`.
2. **`.peaks/_runtime/<session-id>/quality/` (ephemeral evidence):** check reports (`<check>-<release-id>.json`/`.md`), gate reports (`gate-<release-id>.json`/`.md`), `ledger.jsonl`, `browser/`, `ai-eval/<release-id>/`, `midscene/`, `scratch/`.

PreToolUse `peaks code-gate` enforces this while `peaks-quality` owns the active presence lease, blocking `Edit` / `Write` / `MultiEdit` outside these two directories.

**Deterministic, not model-judged.** A verdict comes from files and comparisons, never from "the model thinks it is fine"; model advice may explain or suggest, never flip a verdict. A check that did not run is `not-run`, and the gate blocks it.

## Release scope, dimensions and checks

Review dimensions (separate prompts, not a bug count): UI interaction consistency, business-rule correctness, data completeness, invalid-input handling, runtime stability, error/timeout handling. Record each finding with evidence (screenshot/artifact path, action, checkpoint, exact error) and re-verify in the same place.

- **Release scope:** requirement/bug records + `git diff base...head` + base/head build manifests; tool drafts, person confirms, then freezes. New route with no ticket → `blocked`; unaccepted requirement or open bug → `in-test`; unchanged → `production`. If a source is unavailable, stale or its diff baseline is missing → `not-run` (exit 2), never guess.
- **Style check:** `peaks quality check --kind style --project . --json`. Flag hardcoded color (hex, rgb/hsl/hwb/lab/lch, `color()`, named, gradient stops), spacing, font size, radius, shadow, z-index, motion duration and `!important` outside the allowlist; only a lone token passes (`calc(var(--space-4) + 8px)` and `border: 2px solid var(--color)` still fail; React numeric = pixels unless `0`). CSS/SCSS/LESS use a CSS AST, components a JS/TS AST; parse failure is `not-run`. Allowlist entry needs file, selector, value, owner, reason, approval time and expiry ≤7 days.
- **Test-case score:** Markdown table/sections with id, title, preconditions, steps, expected result, assertions, C01–C14 tags, priority; missing column/header is `not-run`. Weights: coverage 25%, assertion quality 25%, exception flow 20%, executability 15%, maintainability 15%; threshold 85 (70–84 blocks, <70 reject), each dimension ≥70. One positive + 3 exception/boundary cases per function point; API cases need HTTP status, business code, key fields; `peaks-mut` evidence feeds assertion quality. Deductions name case id + reason; only recorded human confirmation lowers a threshold; the LLM never changes a score.
- **Test knowledge base:** `.peaks/quality/knowledge/`; `index.md` routes scenario keywords to `interfaces/`, `middleware/`, `ui/`, `standards/` docs. Missing doc/section/field/keyword stops with a plain-language ask; never fabricate; a citation leaving the knowledge root is refused; secrets/PII redacted; no external call.
- **Case generation:** `peaks quality testcases generate` — seven strategies (positive, negative, boundary, equivalence, state/flow, scenario, priority/type) + API/functional/performance/automation standards; decision tables and illegal transitions; boundaries at -1/value/+1. Five-dimension score decides; below-threshold sets supplemented from named deductions (originals kept, change summary); human confirms final set.
- **Product acceptance:** `peaks quality accept` maps each criterion to C01–C14 tags, strategies and attesting check (`covered` / `gap` / `not-run`) from the hash-verified ledger and linked cases. Plain-language conclusion via the shared report contract; no code change/auto-fix; final accept/reject needs human confirmation.
- **Latency, performance and contract:** API latency via autocannon after warmup (p95/p99 over budget fails; low samples or error rate over max after one retry is `not-run`). Lighthouse budgets LCP/CLS/TBT/bytes, fixed device/network, median of runs; unavailable is `not-run`. Field Web Vitals: `peaks web open <url>` → `peaks web metrics --json`; `peaks perf vitals script --endpoint <url> --out <file>` (`--format iife` embeds the pinned bundle) and `peaks perf vitals summary --input <file> --json` give p75 + rating; missing is a gap/`not-run`, never replaces Lighthouse. URL must be https, no credentials, approved host. Contract: `peaks api check --diff` against a human-confirmed baseline; breaking change fails; missing baseline is `not-run`. Evidence records values, budgets, deltas, environment hash, tool versions, paths. CLI/process benchmark claims follow `references/benchmark-evidence.md`; validate with `peaks quality benchmark-check --project . --input <json> --json`; noisy/missing is `not measured`, never a pass.
- **Concurrency and load:** `peaks quality check --kind load` — autocannon endpoint sets + artillery scenarios (no Playwright/JMeter). Budgets per endpoint/scenario never lowered; over budget fails, few samples is not-run, error rate over max retries once and still over is not-run as unstable. Credentials via env-var names only; distributed artillery is documented but not executed locally (not-run).
- **End-to-end suites:** `peaks quality check --kind e2e` through the pinned `e2e` runner; escaping path (incl. symlink) or unset base-URL env var refused before start. Replay default, model-free only with zero model calls (`--strict-cache`, model API keys stripped); any model call/live/healed step/non-zero tokens is `not-run`; cache miss never silently runs live; live needs `allowLiveAi` + live flag. Deterministic assertion failure fails; flaky/serial-group failure/interrupted/all-skipped is `not-run` or failed; missing tool/empty suites/spawn failure/unreadable report is `not-run`; bounded fields only, no transcript/secret.
- **AI capability evaluation:** `peaks quality check --kind ai-eval` takes 1–50 samples via the project HTTP endpoint, scored against an explicit predicate rubric (contains, regex, JSON path, latency bound; `status`, `latencyMs`, `answer`, `body.answer`, `choices[0].message.content`). Per-predicate reasons, pass rate, mean, variance; below-minimum pass rate fails; high variance reported and never silently passes. URL/credential are env-var names; secret headers use `env`; bodies redacted and bounded (over cap is not-run). Replay re-scores stored samples with zero requests and shows replay vs live; live needs `allowLive` + live opt-in. Missing target/env/record/samples or unreachable/timeout/oversized/non-JSON is `not-run`. Records under `.peaks/_runtime/<session-id>/quality/ai-eval/<release-id>/`. **Node-scoped evaluation (conceptual):** for multi-step pipelines record per-node input/output/latency/tokens/cost and scope each rubric to the node it judges (retrieval precision on rerank output, groundedness on generation output, relevance on final answer); select scored traces by declared rules; no Langfuse install or outbound call.
- **DB / message side effects:** `peaks quality check --kind side-effects` — read-only probes in project `sideEffects` config: `http` reads GET/HEAD (URL is an env-var name); `command` runs an argv array (never a shell string) for `psql`, `mysql`, `redis-cli`, `kcat`, others refused. Read-only shapes only: `psql`/`mysql` one `-c`/`-e` starting `SELECT`/`WITH`/`SHOW`/`EXPLAIN`/`VALUES`, no second statement, no backslash/COPY/INTO/LOAD DATA/OUTFILE/FOR UPDATE/nextval/setval/write verb; `redis-cli` read verbs only (`--eval`, `--pipe`, `-x`, `--rdb`, credential flags refused); `kcat` `-C` only; shells/interpreters/wrappers and non-GET/HEAD refused before start. Mismatch fails; any `not-run` makes the check `not-run`; store observed value + bounded redacted excerpt; fix a wrong probe into read-only form, never add a write.
- **CLI command contract:** `peaks quality check --kind cli` — `command` argv prefix (literal `node` = running Node), `timeoutMs` (default 30000, max 120000), `cases` of `{ name, args, expect }` needing one of `exitCode` (0–255), `stdoutContains`, `stdoutNotContains`, `stdoutJsonPath`, `stderrContains`, `stderrEmpty: true` (none = config refusal). Real entry point via argv, no shell; stdin ignored; streams separate, redacted, bounded (4 MiB). Mismatch fails `QUALITY_CLI_CASE_FAILED`; missing binary/timeout/signal/oversized/empty cases is `not-run` (`QUALITY_CLI_CASES_MISSING`). Golden advice: assert `--json` or exit code; one logical flow per case; scrub timestamps/paths; changing a golden is a person-reviewed contract change. Empty `routeDecisions` accepted only when `requiredChecks` excludes `routes`; else `QUALITY_SCOPE_EMPTY`.
- **Design fidelity:** `peaks design diff` compares draft PNG vs rendered screenshot PNG (critique advisory only); screenshot from Playwright MCP or the person (no dependency added); missing/bad image or login/unreachable URL is `not-run`, never re-captures. Over threshold fails with % + delta + hotspot grid; diffuse font noise is `not-run` unless the project chooses fail; no uploads or image bytes.
- **Toolchain doctor and adapters:** `peaks quality doctor` reports READY/NOT-RUN + remediation (required: Lighthouse+Chrome, autocannon, e2e, Midscene; optional: Hoppscotch, JMeter, locust, TestSprite/Moli). On-demand add-ons (Hoppscotch `peaks quality api`, artillery, designlang) are never bundled; install only after the person agrees (`PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1`); browser checks reuse installed Chrome (`CHROME_PATH`, `/Applications/Google Chrome.app`, system Chrome) or Playwright MCP Chromium. Missing add-on → `not-run` (or `blocked`); tool version recorded and stale evidence refused; consent for installs. Internal adapters (`peaks quality api/e2e/ui/screen`) supplemental only. `clipy` optional screen evidence via `peaks quality screen` (`list`, `search`, `show`, `context`, `summary`, `transcript`, `moments`, `diagnostics`, `interactions`, `recheck`, `memory-search`, `context-read`); see `references/clipy-screen-evidence.md`; cloud needs `--allow-external`.
- **Issue export:** `peaks quality issue publish` — six-question draft (what happened, evidence, candidate causes, next verification, fix/recurrence, closing) only to the designated board, only after first-write authorization (board, scope, expiry) and per-run consent; otherwise draft; no secrets/Cookies/PII. Developer picks `peaks-code` or `peaks-race-code`; the LLM runs the handoff, never auto-fixes.
- **Browser evidence:** `agent-browser` first; Playwright MCP automatic fallback when the user asks or `agent-browser` fails/unavailable (upload, native dialogs, dynamic panels/AI flows, downloads, headed login/SSO/MFA, MCP-only console/network); detect `mcp__playwright__*` and plugin-namespaced variants. `browser_snapshot`/`browser_take_screenshot`/large `browser_evaluate` write under `.peaks/_runtime/<session-id>/quality/browser/` and return one line + path; no snapshot/image/base64/cookie/token/PII in the report. Read the targeted slice, close the page, no repeat navigation; >2 KB to disk; long regressions belong to e2e. Read `references/browser-evidence.md`; `peaks code context-audit` measures cost (never changes a verdict).

## Release report, gate and ledger

Every check report shares one contract: dimensional scorecard (score, weight, evidence, weighted total), plain-language what/why/how per finding, and the four control-loop answers (feedback source, stability, observability, controllability). The aggregate release report rolls up every check with total, dimensions, evidence path and a plain-language summary; missing/not-run/blocked stays visible and never green. The same report is rendered for developer, tester, product person and designer in `peaks-eli5` style (outcome first, one idea per sentence, one-line explanations for p95/CLS); the renderer only explains; score/verdict are rule-computed.

- `peaks quality gate --release <id> --stage pre-release` passes only when every required check has a fresh `pass` for this commit/build.
- Missing/stale/other-commit/other-build record, tampered ledger or evidence, expired waiver all block (exit 2).
- A waiver needs owner, reason, approver and expiry within 7 days; a valid waiver is listed, never hidden.
- Promotion (`--stage promote`) refuses without a valid `gate-<release-id>.json`.
- Each check writes `<check>-<release-id>.json`/`.md`; gate writes `gate-<release-id>.json`/`.md`; ledger is `ledger.jsonl`.
- Show three layers in order: the scorecard (never one opaque score), the plain-language line per finding, the control loop. A not-run is always "未运行（按失败处理）", never green.

## Hard rules (never do these)

- Never report a missing, stale or `not-run` check as green: it stays "未运行（按失败处理）" and blocks the gate.
- Never let model judgement flip a verdict, change a rule-computed score, or weaken an evidence boundary.
- Never ask the person to type a CLI verb, hand-author JSON, or read an evidence file.
- Never write outside `.peaks/quality/` and `.peaks/_runtime/<session-id>/quality/`.
- Never run `peaks quality issue publish` without the explicit consent and authorization recorded for that run.

## References

- `.peaks/standards/loop-engineering-guidelines.md` — shared red lines (RL-1, RL-8).
- `references/test-confidence-metrics.md` — execution vs system success, usage, result confidence, pseudo-success and self-heal boundaries.
- `references/browser-evidence.md` — agent-browser-first browser evidence policy shared with the fast lane and peaks-code.
- `references/clipy-screen-evidence.md` — optional Clipy screen-recording evidence, consent and privacy boundaries.
- `references/benchmark-evidence.md` — reproducible CLI/process benchmark protocol.

## Output contract

- Produces: per-check scorecards and `ledger.jsonl` under `.peaks/_runtime/<sessionId>/quality/` plus the aggregate quality report
- Format: JSON scorecard with required fields `dimensions` (array), `score` (number), `weight` (number), `evidence` (string) and JSONL ledger rows with `check` (string), `verdict` (pass | warn | fail), `evidence` (path)
- Validate: check every required check has a fresh `verdict` and `evidence` path in `ledger.jsonl`; a missing or not-run record blocks advancement
