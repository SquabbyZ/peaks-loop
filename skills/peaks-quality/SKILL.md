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

# Peaks-Quality (full quality lane)

**This is a lane, not a mode of `peaks-code`.** It owns one job: turn a release
into a checked release. The user says "帮我做发布前质量检查"; this skill explains
what will happen in one line, runs the deterministic checks, and reports the
outcome in plain language. The user only speaks or picks.

## What the person sees

1. One sentence that names the draft scope `.peaks/quality/release-scope.draft.json`: "这次发布我会检查 4 类质量门，先确认发布范围".
2. A plain summary of the release scope and one multi-choice confirmation; the frozen scope is written to `.peaks/quality/release-scope.json`.
3. A verdict with three parts: what failed, why it matters, and the evidence path under `.peaks/_runtime/<session-id>/quality/`.
4. A next-step pick when a failure needs a decision (fix now, waive with an owner,
   or stop the release), recorded in `.peaks/_runtime/<session-id>/quality/ledger.jsonl`.

Never ask the person to type a command, edit JSON, or read an evidence file. The
LLM runs `peaks quality scope draft`, `peaks quality scope freeze`,
`peaks quality check` and `peaks quality gate` on their behalf.

## Directory boundary (MANDATORY — zero root pollution)

All quality-lane reads and writes stay strictly inside two `.peaks/` directories.
Never create `<projectRoot>/qa/`, `<projectRoot>/screenshots/`, `<projectRoot>/reports/`,
`<projectRoot>/midscene_run/`, or any file or folder in the project root or application
source tree:

1. **`.peaks/quality/` (durable project quality configuration & knowledge):**
   `config.json`, `release-scope.json` / `release-scope.draft.json`,
   `build-manifest.json`, `base-manifest.json`, `style-allowlist.json`,
   `feishu.json`, `requirements.json`, `bugs.json`, and `.peaks/quality/knowledge/**`.
2. **`.peaks/_runtime/<session-id>/quality/` (ephemeral runtime evidence, reports & scratch):**
   check reports (`<check>-<release-id>.json`/`.md`), gate reports
   (`gate-<release-id>.json`/`.md`), aggregate reports, `ledger.jsonl`, Playwright MCP
   captures (`.peaks/_runtime/<session-id>/quality/browser/`), AI-eval sample records
   (`.peaks/_runtime/<session-id>/quality/ai-eval/<release-id>/`), tool adapter logs and
   Midscene outputs (`.peaks/_runtime/<session-id>/quality/midscene/`), and any temporary
   evaluation scripts or scratch files (`.peaks/_runtime/<session-id>/quality/scratch/`).

PreToolUse `peaks code-gate` enforces this boundary mechanically while `peaks-quality`
owns the active presence lease and blocks `Edit` / `Write` / `MultiEdit` calls outside
`.peaks/quality/` and `.peaks/_runtime/`.

## Deterministic, not model-judged

A verdict comes from files and comparisons, never from "the model thinks it is
fine". Model advice can explain a failure and suggest a fix; it cannot flip a
verdict. A check that did not run is `not-run`, and the gate blocks it.

## Quality health dimensions (review prompts)

A green test run is not proof of quality. When reviewing a release, check these
dimensions separately: UI interaction consistency, business-rule correctness,
data completeness, invalid-input handling, runtime stability, and error/timeout
handling. They are prompts for the reviewer, not a count of bugs. Record each
finding with structured evidence (screenshot or artifact path, action, business
checkpoint, exact error message) and re-verify the fix in the same place. Dynamic
checks complement static scan, security, load and UX review; they do not replace
them.

## Release scope (available now)

- Read the requirement records, the bug records, `git diff base...head`, and the
  base/head build manifests.
- The tool drafts the scope; the person confirms it; only then is it frozen.
- A new route with no requirement or bug ticket is `blocked` by default.
- An unaccepted requirement or an open bug makes its route `in-test`.
- A route unchanged since the base build is `production`.
- If a source is unavailable, stale, or the diff baseline is missing, the result
  is `not-run` (exit 2). Do not guess a classification.

## Style check (available now)

- Scan the public/shared component directories and their style directories
  declared in the project config; a token definition file is exempt.
- Flag hardcoded color (hex, rgb/hsl/hwb/lab/lch, `color()`, named colors and
  gradient stops), spacing, font size, radius, shadow, z-index and motion
  duration, and `!important` outside the exact allowlist. Only a lone token
  passes: `calc(var(--space-4) + 8px)` and `border: 2px solid var(--color)`
  still fail, and a React numeric style value is a pixel unless it is `0`.
- CSS/SCSS/LESS use a CSS AST; components use a JS/TS AST. Unsupported syntax or
  a parse failure is `not-run`, never a regex pass.
- An allowlist entry must name one file, its selector, the hit value, an owner,
  a reason, an approval time and an expiry inside 7 days; an expired, ownerless,
  selectorless or wildcard entry is itself a finding. Every valid entry is
  listed in the report and evidence with its owner, reason and expiry.
- The LLM runs `peaks quality check --kind style --project . --json` on the
  person's behalf; the ASTs decide the verdict, not the model.

## Test-case score (available now)

- Read a Markdown table (or labelled Markdown sections) with id, title,
  preconditions, steps, expected result, assertions, C01–C14 tags and priority;
  a missing column or an unrecognisable header is `not-run`, never a score.
- Five frozen weights: coverage 25%, assertion quality 25%, exception flow 20%,
  executability 15%, maintainability 15%. Default threshold 85; 70–84 is
  "needs supplement" and still blocks; below 70 is "reject". Every dimension also
  has a 70 minimum, so a high total cannot hide one weak dimension.
- Each function point needs 1 positive plus 3 exception/boundary cases. API
  cases need HTTP status, business code and key field values; weak assertions
  such as "normal is fine" are deducted. `peaks-mut` evidence, when present, is
  attached to assertion quality; a missing required report is `not-run`.
- Every deduction names the case id and the reason; every valid number and the
  verdict are rule-computed. A lowered threshold needs a recorded human
  confirmation. The LLM may draft or explain cases, never change a score.

## Test knowledge base (available now)

- The project knowledge base lives under `.peaks/quality/knowledge/`
  (configurable): `index.md` routes a scenario keyword to `interfaces/`,
  `middleware/`, `ui/` and `standards/` docs with stable sections. The loader
  matches the scenario and exposes the docs to case generation.
- A missing doc, section, field or keyword stops the flow with a plain-language
  ask; the loader never fabricates knowledge. Docs are project-local Markdown, a
  citation that leaves the knowledge root is refused, and secrets or PII are
  redacted before evidence. No external call is made, and the future E2E flow
  consumes the same matched docs.

## Case generation (available now)

- `peaks quality testcases generate` turns a requirement into a case set with
  the seven strategies (positive, negative, boundary, equivalence, state/flow,
  scenario, priority/type) and the API, functional, performance and automation
  standards. Decision-table combinations and illegal transitions are included,
  and boundary cases sit at -1, the value and +1.
- The existing five-dimension score decides the verdict. A below-threshold set
  is supplemented from the named deductions; the original cases are kept and a
  changed-vs-original summary is shown. A human confirms the final set; the LLM
  only drafts and no model can raise a score.
- The Markdown table, evidence and redacted requirement are written under the
  quality directory. Secrets and PII are redacted, and the final set stays
  rule-computed.

## Product acceptance (available now)

- `peaks quality accept` takes a requirement plus explicit acceptance criteria
  and an optional linked case set. Each criterion is mapped to the C01–C14 tags,
  the seven strategies and the check that can attest it.
- Each criterion is `covered`, `gap` or `not-run`; a missing check or a run that
  could not happen is `not-run`, never a pass, and a passing case set proves a
  criterion only when it has the criterion's distinctive tag. Evidence comes
  from the hash-verified ledger and the linked case set.
- The output is a plain-language product conclusion (what was verified, what was
  not, which gaps block acceptance, the next action) rendered by the product
  role renderer through the shared report contract, plus a Markdown artifact.
  The tool proposes accept, reject or not-run and makes no code change and no
  auto-fix; the final accept/reject needs a human confirmation.

## Latency, performance and contract (available now)

- API latency: autocannon after warmup, per endpoint. p95 or p99 over the
  project budget fails; samples below the configured minimum are `not-run`; an
  error rate over the maximum retries once and is then `not-run`.
- Frontend performance: Lighthouse with project budgets for LCP, CLS, TBT and
  total bytes, fixed device/network settings, median of several runs. A value
  just over its budget fails; Chrome or Lighthouse unavailable is `not-run`.
- Page/field Web Vitals: `peaks web open <url>` then `peaks web metrics --json`
  reports official web-vitals LCP/CLS/INP for that page; `peaks perf vitals script
  --endpoint <url> --out <file>` generates a reporter (module format needs `web-vitals`
  as a production dependency; `--format iife` embeds the pinned bundle) and
  `peaks perf vitals summary --input <file> --json` computes p75 + official rating
  from JSON/JSONL. A missing observation is a gap/`not-run`, never a pass, and this
  evidence does not replace the Lighthouse `web-perf` check.
- The page URL must be https, carry no credentials and use an approved host.
- Contract: the existing `peaks api check --diff` comparison against a
  human-confirmed baseline; a breaking change fails, a missing baseline is
  `not-run`.
- Evidence records measured values, budgets, deltas, environment hash, tool
  versions and report paths; the numbers and the verdict are rule-computed.
- CLI/process benchmark claims use the reproducible protocol in
  `references/benchmark-evidence.md`: hyperfine optional (never auto-install),
  warmup ≥1 and ≥10 runs, setup outside the timed region, outlier/spread check,
  environment record and JSON + Markdown export under
  `.peaks/_runtime/<session-id>/quality/bench/`. Validate the evidence JSON with
  `peaks quality benchmark-check --project . --input <json> --json`; a non-zero
  result is a contract failure. This is supplemental evidence; a noisy or
  missing benchmark is `not measured`, never a pass.

## Concurrency and load (available now)

- `peaks quality check --kind load` combines an autocannon endpoint set with
  artillery scenarios. autocannon runs each configured stage (connections and
  requests) after warmup; artillery runs request chains and phases from its
  scenario file over HTTP, WebSocket or gRPC. The Playwright engine and JMeter
  are not used.
- Budgets are per endpoint and per scenario: p95, p99, error rate, minimum RPS
  and minimum samples come from the config and are never lowered by the run. A
  value over budget fails; fewer samples than the minimum is not-run; an error
  rate over the maximum is retried once, and both rates are recorded; a rate
  still over after the retry is not-run as unstable.
- The base URL and any credential arrive through environment-variable names;
  the config and evidence carry only the name. The evidence records the tool and
  version, the endpoint/scenario, p50/p95/p99, RPS, error rate, samples and the
  environment hash. A distributed artillery run is documented but is not
  executed locally; it is a visible not-run.

## End-to-end suites (available now)

- `peaks quality check --kind e2e` runs the project's named E2E suites through
  the pinned `e2e` runner. Each suite names a file inside the project and a mode;
  a path that escapes the project (including through a symlink) is refused before
  anything starts, as is a configured base-URL env var that is not set.
- Replay is the default and is model-free only when the report proves zero model
  calls: the runner passes `--strict-cache` and strips the model-provider API-key
  variables, and a report with ANY model call, live/healed step or non-zero
  model-token usage is `not-run`. A cache miss is never a silent live run. A live
  run needs two independent opt-ins — the config's `allowLiveAi` and the check's
  live flag — and never happens silently.
- A deterministic assertion failure fails the check. A flaky result, a failed
  serial-group member, an interrupted/incomplete run and an all-skipped
  configured suite are each `not-run` or failed, never a pass. In live mode a
  healed/live step is supplemental evidence and an AI-only result is `not-run`,
  so the release gate cannot pass on it. A missing tool, an empty suite list, a
  spawn failure or an unreadable/partial report is `not-run`, never a pass.
- Only bounded fields are stored: no full model transcript and no secret.

## AI capability evaluation (available now)

- `peaks quality check --kind ai-eval` evaluates an AI feature the way it
  actually fails: it takes several samples (1–50, bounded) through the project's
  own HTTP endpoint and scores every sample against an explicit predicate
  rubric — contains, regex, JSON path or a latency bound. A JSON path can read
  the HTTP status (`status`), the latency (`latencyMs`) or a body field
  (`answer`, `body.answer`, `choices[0].message.content`), so a rubric can
  require status 200.
- The report gives a reason for every predicate on every sample, then the pass
  rate across samples, the mean and the variance of the per-sample predicate
  score. A pass rate below the configured minimum fails the check; it is never
  downgraded to a warning. A high variance is reported, and it never silently
  passes.
- The request URL and any credential are environment-variable names; a header
  that carries a secret must use `env`, so the config never stores a secret. The
  record keeps only redacted, size-bounded bodies. A response over the byte cap
  is not-run rather than truncated into a false score.
- Replay re-scores the stored (redacted) samples with zero new requests. It can
  differ from the live score where a rubric references a value that was
  redacted, so the report shows the replay mode and score separately. A live run
  needs two independent opt-ins — the config's `allowLive` and the check's live
  opt-in — otherwise the check is not-run with a clear reason and nothing is
  sent.
- No target, a missing env var, an unreachable endpoint, a timeout, an oversized
  or non-JSON body where a JSON path is required, a missing record or zero
  stored samples is `not-run`, never a pass. Records live under
  `.peaks/_runtime/<session-id>/quality/ai-eval/<release-id>/`, or the
  configured project-relative record dir.
- The person never types a CLI verb; the LLM runs the check and brings back the
  distribution and the reasons in plain words.
- **Node-scoped evaluation (conceptual).** When the target is a multi-step
  pipeline (for example retrieve → rerank → generate), record each node's input,
  output, latency, token count and cost, and scope each rubric to the named node
  it judges: retrieval precision on the rerank output, groundedness on the
  generation output, relevance on the final answer. An evaluator attached to the
  wrong node returns a confident but misleading score, so state which node an
  evaluator reads and which input/output fields it uses. Tracing records what
  happened; evaluation judges whether a change made it better. Select which
  traces are scored by declared rules, not blindly over all traffic. This is a
  method only: no Langfuse install, credential or outbound call is added.

## DB / message side effects (available now)

- `peaks quality check --kind side-effects` asserts the side effects a workflow
  leaves behind — a database row, a message on a topic — with named read-only
  probes declared in the project `sideEffects` config. An `http` probe reads a
  GET/HEAD endpoint (the URL is an environment-variable NAME) and expects a
  status and/or a value at a JSON path. A `command` probe runs a declared
  argument array — never a shell string — for one of four known read-only
  clients (`psql`, `mysql`, `redis-cli`, `kcat`) and expects an exit code, a
  stdout JSON path and/or a stdout substring, within a timeout. Any other
  binary is refused in this version.
- The check performs no write of its own, and a command is admitted only in a
  read-only shape. `psql`/`mysql` accept exactly one `-c`/`-e` statement that
  starts with `SELECT`, `WITH`, `SHOW`, `EXPLAIN` or `VALUES`, with no second
  statement, no backslash command, no `COPY`, `INTO`, `LOAD DATA`, `OUTFILE`,
  `FOR UPDATE`, `nextval` or `setval`, and no write verb in the query. `redis-cli`
  accepts only a read verb (`GET`, `MGET`, `HGET`, `LRANGE`, `SCAN`, `XREAD`,
  `INFO`, …); `--eval`, `--pipe`, `-x`, `--rdb` and a credential flag are
  refused. `kcat` may only consume (`-C`), never publish (`-P`). Shells,
  interpreters and wrappers (`sh`, `bash`, `cmd`, `powershell`, `node`,
  `python`, `env`, `xargs`, …) and an HTTP method other than GET/HEAD are
  refused BEFORE the process starts or the request is sent. A refused probe is a
  visible failure, never a silent skip. When the probe is wrong, fix it into a
  read-only invocation; never add a write to make it match.
- The grammar is deliberately conservative: a table literally named `update` is
  refused rather than guessed safe, and a `SELECT` that calls a side-effecting
  function cannot be recognised. The real read-only guarantee is the query and
  the credential the client uses, so give the probe a read-only account. The
  check itself never writes.
- Each probe is pass, fail or `not-run`, and the report shows the observed value
  beside the expected value. A mismatch fails the check; it is never downgraded.
  A missing env var, missing binary, unreachable endpoint, timeout or
  unparseable output is `not-run`, and any `not-run` makes the whole check
  `not-run`, so it can never pass the release gate. There is no retry that hides
  a failure.
- Only the observed value and a bounded, redacted excerpt are stored: no secret,
  no credential and no full response body. The config and evidence carry
  env-var names, not URLs or secrets.
- The person never types a CLI verb; the LLM runs the check and explains which
  side effect was expected, what was observed, and whether it could be measured
  at all.

## CLI command contract (available now)

- `peaks quality check --kind cli` runs the project's own command-line contract.
  The project `cli` config declares `command` (an argv prefix such as
  `["node", "--no-warnings", "bin/peaks.js"]`; the literal `node` resolves to the
  running Node executable), `timeoutMs` (default 30000, max 120000) and named
  `cases`. Each case is `{ name, args, expect }` and needs at least one
  expectation: exact `exitCode` (0–255), `stdoutContains` (`string` or array),
  `stdoutNotContains` (for example an ANSI escape so piped output stays clean),
  `stdoutJsonPath: { path, equals }`, `stderrContains`, or `stderrEmpty: true`.
  A case with no expectation is a config refusal.
- Each case spawns the real entry point with an argument array, never a shell;
  stdin is ignored so a prompt cannot hang the check; stdout and stderr are
  captured separately, never merged; output is redacted and bounded (4 MiB
  buffer) before it is stored. The report records the expected and observed
  values, exit code, duration and environment hash.
- A mismatch fails the check with `QUALITY_CLI_CASE_FAILED`. A missing binary,
  timeout, signal termination, oversized output or empty `cli.cases` is `not-run`
  (`QUALITY_CLI_CASES_MISSING` when no case was declared), never a pass.
- Golden/snapshot advice: assert the machine-readable `--json` channel or an
  exact exit code, not only human prose; keep one logical flow per case; scrub
  timestamps or paths before adding a golden. Changing a golden is a contract
  change a person reviews, never an automatic update.
- `loadFrozenScope` accepts an empty `routeDecisions` only when `requiredChecks`
  does not include `routes`, so a CLI project can freeze and gate with zero
  routes. A web project that keeps `routes` still gets `QUALITY_SCOPE_EMPTY`.

## Design fidelity (available now)

- Compare a design-draft PNG with a rendered screenshot PNG through the
  measured `peaks design diff` core; critique scores are advisory only and never
  the blocking basis.
- The screenshot comes from Playwright MCP or the person; the CLI adds no
  Playwright dependency. A missing image, missing threshold or unreadable format
  is `not-run`; a URL that needs login or is unreachable is also `not-run`, and
  the check never re-captures the page itself.
- A diff over the project threshold fails with the percentage, delta and hotspot
  grid; diffuse font/antialias noise is `not-run` unless the project explicitly
  chooses fail. Evidence records the viewport/DPR/device, image paths and
  environment hash, with no uploads and no image bytes.
- The report gives the developer the peaks-code / peaks-race-code next step and
  the non-developer a "register a style issue with the evidence" next step.

## Toolchain doctor and adapters (available now)

- `peaks quality doctor` reports each tool as READY or NOT-RUN with one
  remediation line: Lighthouse + Chrome, autocannon, e2e and Midscene are
  required; Hoppscotch, JMeter, locust and the TestSprite/Moli recipes are
  optional. A missing required tool makes the doctor `not-run`, never green.
- Three checks depend on on-demand add-ons: Hoppscotch (`peaks quality api`),
  artillery (load scenarios) and designlang (design check). None of the three is
  bundled with the main CLI install, so `npm i -g peaks-loop` finishes without a
  C++ compiler and without a browser download; each add-on is installed on
  demand into the project or global tree only after the person agrees (with
  `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1` so an on-demand install never downloads a
  browser either). On an Intel Mac, Xcode/CLT is needed only if Hoppscotch is
  compiled from source. Every browser check reuses the Chrome already on the
  machine (`CHROME_PATH`, `/Applications/Google Chrome.app`, or the system Chrome
  path) or the Chromium already cached by Playwright MCP, and never downloads
  its own browser. A missing add-on is `not-run` for its check (the doctor row,
  the API/load check, or `blocked` in the design check), never a pass or a
  crash. The person is never asked to know npm internals or type a CLI verb —
  the LLM runs the install.
- A tool run records its id and version in evidence. Evidence recorded by a
  different version is stale and is refused, not reused. Installing a tool or
  enabling an external service needs explicit human consent; the doctor never
  auto-installs, and the LLM installs only after the person agrees.
- The internal adapters `peaks quality api` (Hoppscotch), `peaks quality e2e`,
  `peaks quality ui` (Midscene) and `peaks quality screen` (Clipy) are
  supplemental: they never change a check score or the release verdict. External
  model or cloud calls stay opt-in.
- `clipy` (`@clipy/cli`) is an optional screen-recording evidence add-on, not a
  check. The LLM reads a recording through the internal `peaks quality screen`
  wrapper (`list`, `search`, `show`, `context`, `summary`, `transcript`,
  `moments`, `diagnostics`, `interactions`, `recheck`, `memory-search`,
  `context-read`); each run writes per-action evidence under the session quality
  directory and refuses cloud actions without `--allow-external`. Read
  `references/clipy-screen-evidence.md` for consent, privacy and failure rules;
  it never changes a check score or gate.

## Issue export (available now)

- A finding becomes a six-question draft: what happened, what the evidence
  proves, which causes are candidates, how to verify next, what the fix covers
  and how recurrence is prevented, and what closes the issue. Facts and
  inferences stay separate; every guess is marked as a hypothesis and never
  changes the check verdict.
- `peaks quality issue publish` writes only to the designated board, only after
  the first write was authorized (board, scope, expiry) and only with explicit
  consent for that run. An unauthorized, out-of-scope or expired write stays a
  draft. Secrets, Cookies and PII are never sent.
- A developer gets one pick between `peaks-code` and `peaks-race-code`; the LLM
  runs the chosen handoff and never starts a fix automatically. Every other role
  registers the issue with its evidence and changes no code.

## Browser evidence (available now)

- **Browser channel priority:** use the `agent-browser` skill first for browser
  verification, exploration, screenshots, console/network checks and form
  interaction; Playwright MCP is the automatic fallback default — switch
  immediately, with no explicit user request needed, when the user explicitly
  asks for it or `agent-browser` is unavailable/fails/cannot complete the
  action (upload, native dialogs, dynamic panels/AI dialog flows, downloads,
  headed login/SSO/MFA handoff, MCP-only console/network inspection). Detect any
  Playwright MCP browser tool under `mcp__playwright__*` or plugin-namespaced
  variants such as `mcp__plugin_playwright_playwright__*`; do not leave a
  code-only item unverified while those tools remain available. The evidence
  rules below apply to both channels.
- Playwright MCP (automatic fallback default) is for short exploration only. Every `browser_snapshot`,
  `browser_take_screenshot` and large `browser_evaluate` writes to
  `.peaks/_runtime/<session-id>/quality/browser/` and returns one line plus the
  path; no full snapshot, image bytes, base64, cookie, token or PII enters the
  report.
- Read only the targeted slice, close the page when done, and do not repeat
  navigation. Any evidence over 2 KB goes to disk; a long regression belongs to
  the project's own `e2e` suite on disk, never to the MCP.
- The rule is shared with the fast lane and peaks-code; read
  `references/browser-evidence.md` before driving the browser. Measure the cost
  before and after with `peaks code context-audit`; the LLM runs it, and it never
  changes a quality verdict.

## The release report and four audiences (available now)

- Every check report shares one contract: a dimensional scorecard (score,
  weight, evidence, weighted total), a plain-language what/why/how per finding,
  and the four control-loop answers — feedback source, stability, observability
  and controllability.
- The aggregate release report rolls up every check with its total, dimensions
  and evidence path, plus a plain-language summary. Missing, not-run and blocked
  checks stay visible and are never shown as green; the exit code matches the
  release gate.
- The same report is rendered for a developer, a tester, a product person and a
  designer in the `peaks-eli5` style: outcome first, one idea per sentence, and
  one-line explanations for terms like p95 or CLS. The renderer only explains;
  the score and verdict are rule-computed and never change.

## The four checks

| Check | State in this block | What it will prove |
|---|---|---|
| Routes: build fence and pre-release sentinel | **Available now** | A testing route never enters a production build or a preview that promotes to production. |
| Style: token bypass and `!important` | **Available now** | A shared component does not hardcode a style or override with `!important`; a token definition file is exempt. |
| Test cases: five-dimension score | **Available now** | A test set that looks complete but has weak assertions is sent back. |
| API latency + Lighthouse | **Available now** | p95/p99 and frontend budgets are measured, not assumed. |
| Design fidelity: pixel diff | **Available now** | A rendered page matches its design draft within the pixel threshold, with a hotspot grid for the fix. |
| AI capability evaluation: multi-sample rubric | **Available now** | Several samples are scored by an explicit rubric with reasons; a below-threshold pass rate fails, and replay needs no new request. |

Do not tell the person a later-slice check already ran. If they ask for one,
say plainly that it is planned for the next slice of this block.

## The release gate and the ledger (available now)

- `peaks quality gate --release <id> --stage pre-release` passes only when every
  required check has a fresh `pass` record for this commit and build.
- A missing record, a stale record, a record from another commit/build, a
  tampered ledger or evidence file, and an expired waiver all block (exit 2).
- A waiver needs an owner, a reason, an approver and an expiry inside 7 days. A
  valid waiver is listed in the report, never hidden.
- Promotion (`--stage promote`) refuses when there is no valid
  `gate-<release-id>.json`, so deleting the gate step cannot pass silently. This
  is "not silent", not a claim that a writer can never edit the pipeline.

## Reporting

Every check writes `<check>-<release-id>.json` and `.md` under
`.peaks/_runtime/<session-id>/quality/`; the gate writes
`gate-<release-id>.json` and `.md`; the ledger is `ledger.jsonl`.

Show the person three layers, in this order:

1. **The scorecard in `<check>-<release-id>.json`.** Every report carries a dimensional breakdown — each
   dimension, its score, its weight and the evidence behind it — plus a weighted
   total. Never show a single opaque score. The rules compute the numbers; this
   skill only explains them and never changes a score.
2. **The plain-language line for each finding.** Say what happened, why it
   matters and how to fix or decide, in everyday words. The deterministic
   `message` stays in the JSON; the human summary must be understandable to a
   non-professional.
3. **The control loop in `gate-<release-id>.json`.** State the four answers: where the feedback comes from,
   whether the result drifts (stability), whether the internal state is
   observable, and whether a given input can reach the target (controllability).

Read the JSON for the verdict and show the Markdown summary plus the evidence
path. A not-run is always written as "未运行（按失败处理）", never as green.

## Hard rules (never do these)

- Never report a missing, stale or `not-run` check as green: it stays visible as 未运行（按失败处理） and blocks the gate.
- Never let model judgement flip a verdict, change a rule-computed score, or weaken an evidence boundary.
- Never ask the person to type a CLI verb, hand-author JSON, or read an evidence file.
- Never write outside `.peaks/quality/` and `.peaks/_runtime/<session-id>/quality/`.
- Never run `peaks quality issue publish` without the explicit consent and authorization recorded for that run.

## References

- `.peaks/standards/loop-engineering-guidelines.md` — the shared red lines (RL-1, RL-8) this skill is bound by.
- `references/test-confidence-metrics.md` — execution vs system success, usage, result confidence; executable scope; pseudo-success and self-heal boundaries.
- `references/browser-evidence.md` — the agent-browser-first browser evidence policy (Playwright MCP automatic fallback) shared with the fast lane and peaks-code.
- `references/clipy-screen-evidence.md` — optional Clipy screen-recording evidence: the `peaks quality screen` wrapper, recheck as a supplemental signal, consent and privacy boundaries.
- `references/benchmark-evidence.md` — reproducible CLI/process benchmark protocol (hyperfine optional, warmup/runs, outliers, environment, export paths, safety).

## Output contract

- Produces: per-check scorecards and `ledger.jsonl` under `.peaks/_runtime/<sessionId>/quality/` plus the aggregate quality report
- Format: JSON scorecard with required fields `dimensions` (array), `score` (number), `weight` (number), `evidence` (string) and JSONL ledger rows with `check` (string), `verdict` (pass | warn | fail), `evidence` (path)
- Validate: check every required check has a fresh `verdict` and `evidence` path in `ledger.jsonl`; a missing or not-run record blocks advancement
