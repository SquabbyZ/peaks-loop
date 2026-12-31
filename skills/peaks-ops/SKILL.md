---
name: peaks-ops
description: Operate-domain orchestrator for the Peaks-Loop skill family. Use when the person asks to go live, run SRE work, add observability or alerting, roll back a bad rollout, handle an incident, set an SLO, review cost, or keep production stable (部署 / 上线 / SRE / 可观测 / 告警 / 回滚 / 事故 / SLO / 成本 / 生产稳定性). Defines SLI/SLO and error budgets, the observability plan, the rollout and rollback plan, the incident runbook and the cost review, then hands implementation to peaks-rd and verification to peaks-qa. The person only speaks or picks; the LLM runs every command.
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

# Peaks-Loop Ops

Operate-domain orchestrator for a code repository's production surface. It turns "is it healthy,
and can we recover" into artifacts and evidence; it does not write product code and is not a
universal orchestrator.

## Scope

- **In scope:** SLI/SLO and error budgets; observability with OpenTelemetry logs, metrics and traces; progressive delivery and rollback (canary, blue-green, GitOps); incident readiness (severity ladder, runbook, blameless postmortem); security and supply chain (SBOM, secret hygiene, dependency risk); cost.
- **Out of scope:** writing product code (`peaks-rd`), verification evidence (`peaks-qa`), visual direction (`peaks-design`), pricing or market work (`peaks-sell`).
- **Standards:** read `.peaks/standards/loop-engineering-guidelines.md` and `.peaks/standards/common/security.md` before touching production credentials, secrets or network boundaries.

## The flow (one step at a time, each with a user gate)

```text
assess (gate) -> SLI/SLO (gate) -> observability (gate) -> deploy (gate)
-> runbook (gate) -> verify (gate) -> hand off
```

1. **Assess** — input: the service name, runtime and worst outage story; output: a ranked risk list; artifact: the draft of `ops/slo-<rid>.md`. Ask one plain question and confirm scope via `AskUserQuestion`.
2. **Define SLI/SLO and the error budget** — input: the risk list and measured traffic; output: SLI formulas, SLO targets and an error-budget policy; artifact: `ops/slo-<rid>.md`.
3. **Observability plan** — input: the SLI formulas; output: log, metric and trace signals plus one dashboard per SLI; artifact: `ops/observability-<rid>.md`. Gate: a signal with no owner is not a signal.
4. **Gate: deploy and rollback plan** — input: the candidate build and the SLO; output: canary or blue-green stages, rollback trigger, owner and freeze window; artifact: `ops/deploy-<rid>.md`. STOP and ask before any production deploy; the LLM never deploys on its own.
5. **Incident and runbook** — input: the top three failure modes; output: a severity ladder, paging path, runbook commands and a blameless postmortem template; artifact: `ops/runbook-<rid>.md`.
6. **Cost review** — input: the bill and unit cost; output: top three cost drivers and three reductions with a measured estimate; artifact: `ops/cost-<rid>.md`.
7. **Gate: verify evidence** — input: every artifact above; output: an evidence checklist whose every row is a measured run or a file; artifact: appended to `ops/deploy-<rid>.md`. A missing run is an ERROR, never a pass.
8. **Hand off** — input: the evidence checklist; output: implementation tasks for `peaks-rd` and verification tasks for `peaks-qa`; artifact: the handoff section inside `ops/runbook-<rid>.md`.

## Artifacts

Each artifact is the gate before the next stage; all live under
`.peaks/_runtime/<sessionId>/ops/` (runtime, gitignored):

- `ops/slo-<rid>.md` — SLI formulas, SLO targets, error-budget policy and burn-rate alerts.
- `ops/observability-<rid>.md` — signal table (log / metric / trace), dashboard and alert routing.
- Gate: `ops/deploy-<rid>.md` — staged rollout, rollback trigger, evidence checklist and sign-off.
- `ops/runbook-<rid>.md` — severity ladder, runbook steps and postmortem template.
- `ops/cost-<rid>.md` — unit cost, top three drivers and three measured reductions.

## Failure branches

- If the SLO baseline is missing -> stop and record the gap; a missing baseline is an ERROR, never a pass.
- If a signal has no owner -> assign one or remove the alert; an unowned alert is noise.
- If the observability stack cannot run -> record `not measured` and degrade to a manual check; never report a pass.
- If the rollback trigger is unknown -> refuse the production deploy; STOP and ask the person first.
- If evidence for an artifact is missing -> the gate stays closed; the fallback is a named owner and a date, not an invented number.
- If the person declines the deploy -> keep the artifact as a plan and hand it back; never ship on a model's judgment.

## Hard rules

- STOP: never deploy to production without a rollback plan, an SLO and observability evidence.
- Never let a missing run read as a pass; a process that did not run is an ERROR.
- Never write secrets, tokens or customer data into logs, artifacts or alerts.
- Do not invent an SLO target, a traffic number or a cost figure; mark it unmeasured and ask.
- STOP: never publish or hand off a runbook its owner has not read back.

## What the person does

Only speak and pick: the person confirms the SLO target and rollback trigger at the production
gate; the LLM runs every command and writes every artifact, including the `peaks evaluate --preset
ops` scorecard. The person never types a CLI verb, never hand-authors JSON and never approves a
missing measurement as a pass.

## References

- `.peaks/standards/loop-engineering-guidelines.md` — shared red lines (RL-0..RL-9).
- `.peaks/standards/common/security.md` — secrets, input and network-boundary rules for production.
- `references/operating-model.md` — the six operate blocks and the question behind each.
- `references/artifacts.md` — the five artifact templates.
- `references/hard-gates.md` — the gate evidence a production deploy must carry.

## Output contract

- Produces: `ops/slo-<rid>.md`, `ops/observability-<rid>.md`, `ops/runbook-<rid>.md` and `ops/cost-<rid>.md` under `.peaks/_runtime/<sessionId>/ops/`
- Format: Markdown reports with required sections SLI/SLO, Observability, Incident runbook and Cost; fields `owner` (string) and `evidence` (path)
- Validate: check each artifact exists, every signal has an owner, and every `evidence` row is a measured run or a file path
