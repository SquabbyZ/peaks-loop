---
name: peaks-slice-decompose
description: Run multi-pass slice decomposition on a PRD-ready request and emit a v2 envelope with passes, cross-pass edges, and an LLM-arbitration trace. Use when a PRD is ready and the caller needs service-level and/or file-level cuts in one artifact.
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

## Single-scope axis

The `.peaks/` workspace uses a session-id scope axis at `.peaks/_runtime/<sessionId>/<role>/...`
(with sub-agents under `.peaks/_sub_agents/<sessionId>/...`). Use `<sessionId>` placeholders, never
bare `<sid>`. OpenSpec's `openspec/changes/<change-id>/` vocabulary (L4) is preserved. CLI:
session-id → `peaks session *`; sub-agent → `peaks sub-agent *`.

## Read via `SchemaRouter.readResult()` — never parse the file directly

> **BLOCKING for any consumer of the v2 envelope.**

The decomposition file at `.peaks/sc/slice-decomposition/<rid>.json` is v1 (no `schemaVersion`) or
v2 (`schemaVersion: 'v2'`). Callers MUST use `SchemaRouter.readResult(<path>)` from
`src/services/slice/schema-router.ts` and narrow on the discriminator:

```ts
import { readResult } from '../../services/slice/schema-router.js';
const parsed = readResult(outPath);
if (parsed.schemaVersion === 'v2') handleV2(parsed); else handleV1(parsed);
```

Do NOT call `JSON.parse(readFileSync(...))` directly. Unknown `schemaVersion` throws
`UnknownSchemaVersionError` (`UNKNOWN_SCHEMA_VERSION`) — surface it as an exit-code-mapped failure,
never silently fall back to v1.

# Peaks-Loop slice-decompose

`peaks-slice-decompose` wraps the v2 multi-pass orchestrator (`MultiPassOrchestrator.decompose`)
and the v1/v2 dual-read SchemaRouter. It owns the artifact emitted by `peaks slice decompose` when
a non-default `--granularity` is passed.

## Trigger conditions

Invoke when ALL hold:

- a PRD body exists for `<rid>` (`.peaks/prd/requests/`, `.peaks/2026/prd/requests/`, or `.peaks/_runtime/*/prd/requests/`);
- the request is **PRD-ready** (acceptance criteria present, past `peaks-prd`'s draft gate);
- the caller needs service cuts (Pass 1) and/or file cuts (Pass 2) in one artifact, or cross-pass edges (type-shares / fixture-shares / import-re-export / llm-arbitrated).

Do NOT invoke for v1-only consumers on the 6-stage path (use the default `--granularity both` and
the v1 envelope), or to re-derive the PRD — this skill consumes PRD output.

## Preconditions

- `peaks codegraph index` has run at least once (both passes read codegraph status);
- the audit-goal envelope exists (`.peaks/_runtime/<sid>/audit-goal/<rid>.md` or equivalent);
- `--granularity` is one of `service`, `file`, `both`, `auto`; other values are rejected with
  `code: SLICE_DECOMPOSE_FAILED` BEFORE any I/O. Default `both` keeps the v1 path; pass a
  non-default value for v2.

## Invocation

```bash
peaks slice decompose <rid> --granularity <service|file|both|auto> [--project <path>] [--refresh]
```

| Flag | Type | Default | Effect |
|---|---|---|---|
| `--granularity` | enum | `both` | `service` → Pass 1 only; `file` → Pass 2 only; `both` → Pass 1 + Pass 2 per parent, no filtering; `auto` → Pass 1 + Pass 2 only where `shouldSubdivide()` is not explicitly false. |
| `--project` | path | `.` | Target project root. |
| `--refresh` | flag | `false` | Re-run `peaks codegraph index` before reading. |

Exit code is non-zero only on `SLICE_DECOMPOSE_FAILED` (PRD not found, codegraph not initialised,
invalid granularity). A successful run always emits the v2 envelope; partial failures set
`partial: true` rather than failing.

## Procedure (in order)

Sequence: PRD → codegraph → decompose → router → arbitration → handoff.

1. **Confirm the input PRD.** Input: the PRD body for `<rid>` and its acceptance criteria. Output: a go decision plus the `--granularity` value.
2. **Refresh the codegraph index.** Run `peaks codegraph index --project <repo>`; artifact: refreshed codegraph status.
3. **Run the decomposition.** `peaks slice decompose <rid> --granularity <mode>`; artifact: `.peaks/sc/slice-decomposition/<rid>.json`.
4. **Read through the router.** Call `SchemaRouter.readResult(<path>)`; output: a narrowed `DecompositionResultV2` or `DecompositionResult`.
5. **Check the arbitration trace.** Read `llmArbitrations`; output: the `callId` list a consumer audits before trusting an LLM-inferred edge.
6. **Hand the envelope to `peaks-rd`.** Output: the dispatch graph built from `passes[*].slices` and `crossPassEdges`.

## Failure handling

If `peaks slice decompose` fails -> surface `SLICE_DECOMPOSE_FAILED` with its cause and stop; never
emit the envelope by hand. If codegraph status is stale -> re-run `peaks codegraph index` once and
retry; otherwise report the stale index as blocked. If `schemaVersion` is unknown -> throw
`UnknownSchemaVersionError` (`UNKNOWN_SCHEMA_VERSION`) and map to a non-zero exit; only an absent
discriminator may fall back to v1. An out-of-range `--granularity` is rejected before any I/O.

## Output

`.peaks/sc/slice-decomposition/<rid>.json` — a `DecompositionResultV2` (see
`references/v2-schema.md`):

| Field | Purpose |
|---|---|
| `schemaVersion` | Literal `'v2'`; discriminator vs v1. |
| `rid` / `generatedAt` | Request id; ISO 8601 UTC timestamp. |
| `passes` | Ordered `PassResult[]` — Pass 1 then Pass 2 (one per qualifying parent). |
| `crossPassEdges` | Edges spanning passes (see `references/cross-pass-edge-interpretation.md`). |
| `llmArbitrations` | Trace of every LLM call (capped at 2 per invocation). |
| `codegraph` | `CodegraphEnvelope` — nodes/edges/dbMB/freshness/affectedCrossFile/note. |
| `partial` | `true` iff any pass failed to complete. |

Pretty-printed (`JSON.stringify(result, null, 2)`); typical runs are 5–80 KB.

## How peaks-rd / peaks-qa / peaks-final-review consume this

- `peaks-rd` reads `passes[*].slices` for the dispatch graph; `crossPassEdges` become `dependsOn` in `peaks request init`, and `llmArbitrations[*].callId` (referenced by `CrossPassEdge.arbitratedBy`) audits LLM-inferred relationships.
- `peaks-qa` reads `passes[*].partial` and top-level `partial` before launching verification.
- `peaks-final-review` reads `passes[*].granularity` to confirm slice topology matches PRD scope.
- All consumers go through `SchemaRouter.readResult()`; legacy v1 envelopes read transparently as `DecompositionResult`.

## Surgical-change contract

This skill does NOT modify source code. It documents the v2 envelope produced by the W2
orchestrator modules (`multi-pass-orchestrator.ts`, `granularity-decider.ts`,
`cross-pass-edge-merger.ts`, `slice-topology-types.ts`, `schema-router.ts`). Schema changes
require a `schemaVersion` bump and a router update.

## References

| File | Coverage |
|---|---|
| `references/v2-schema.md` | Field-by-field table for `DecompositionResultV2`, `PassResult`, `SliceV2`, `CrossPassEdge.arbitratedBy`, `LlmArbitration`. |
| `references/granularity-decision.md` | Decision tree for the 4 `--granularity` modes; `shouldSubdivide()` thresholds + tie-break. |
| `references/cross-pass-edge-interpretation.md` | The 4 edge kinds and dispatch ordering; `LlmArbitration` trace reader. |

Shared rules: `.peaks/standards/loop-engineering-guidelines.md`.

## Hard rules

STOP — confirm the target and granularity with the caller before any command that writes.

- Never push, publish or delete a decomposition artifact outside `.peaks/sc/slice-decomposition/`.
- Do not call `JSON.parse(readFileSync(...))` directly on the envelope; use `SchemaRouter.readResult`.
- Do not modify the PRD handoff — read it, never write it.
- Never re-derive the PRD here; that is `peaks-prd`'s job.
- Do not hand a CLI command to the person; the LLM runs `peaks slice decompose` on their behalf.

## SC template hard rules (sediment 2026-07-09)

1. **Pre-flight: detect ESM vs CJS before writing export syntax.** Run `head -3 package.json | grep '"type"'` before specifying export-guard syntax in any SC task. `"type": "module"` → ESM (`export const FOO = ...`; never the `module.exports` guard); no `"type"` or `"commonjs"` → CJS (`module.exports` guard).
2. **Whitelist fixture sync is NOT collateral.** A test asserting an exact set size (e.g. `expect(adapters).toHaveLength(7)`) that must be bumped for a new entry is a **primary task**, pre-listed in the `### Tasks` table with its file and before→after count. Discovered late, treat it as a **NEW TASK** and run the SC ↔ QA repair loop.
3. **Adapter interface optional fields.** Prefer optional fields on `IdeAdapter` (or any plugin interface under `src/services/**/ide/`) over required ones so existing implementations need no stub updates; if a field MUST be required, document why in the SC and pre-list the stub updates as primary tasks.

## Output contract

- Produces: `.peaks/sc/slice-decomposition/<rid>.json` DecompositionResultV2 envelope
- Format: JSON object with required fields `schemaVersion` ('v2'), `rid` (string), `generatedAt` (ISO string), `passes` (array), `crossPassEdges` (array), `llmArbitrations` (array), `partial` (boolean)
- Validate: check the envelope is read through `SchemaRouter.readResult()` and that `partial` is false and `passes` is non-empty
