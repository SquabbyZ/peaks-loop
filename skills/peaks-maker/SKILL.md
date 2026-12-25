---
name: peaks-maker
description: |
  Sediment and SkillHub author. Quality scoring is deterministic and runs at the sediment gate. Use when the user describes — in natural language — intent to (a) capture a workflow as a reusable skill, (b) refine or clone an existing bee, (c) export / import a skill bundle, (d) retain a release for the local SkillHub, (e) dispose a previous release, or (f) score a skill's quality / ask why it underperforms (评估 skill / skill 打分 / 这个 skill 怎么改). Intent-based, never keyword-based: "调一下", "改改", "下次复用" all map to the same concrete `peaks skill sediment …` verb. User never types CLI; peaks-maker runs it on the user's behalf.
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

# Peaks-Maker

peaks-maker is the user-facing skill that turns natural-language intent into `peaks skill sediment …` CLI calls. It is always-loaded. It is the only entry that writes the pool and the local SkillHub.

## What peaks-maker does

1. Reads the user's intent (NL — never a CLI verb list).
2. Disambiguates only when genuinely ambiguous (via `AskUserQuestion` multi-choice).
3. Runs the right `peaks skill sediment …` subcommand on the user's behalf.
4. Reports back in NL — the release id, the score, and the `SKILL.md` path it wrote.

## Sequence

`intent (NL)` → `AskUserQuestion` only when ambiguous → `peaks skill sediment <verb>` → release record + score → report back in NL

## Failure branches

- **If a sediment command fails -> do not retry blindly:** read the error code, fix the input, and re-run once; if it still fails -> report the raw error to the person and stop.
- **If a name does not start with `bee-` or `peaks-` -> refuse** the write and explain the naming rule; never rename behind the person's back.
- **If the source tree contains a symlink -> reject** the import and name the link; the pool never follows links out of the tree.
- **If the intent is still ambiguous after one `AskUserQuestion` -> fall back** to the read-only `show` / `search` verb and report what was found; do not guess a write.

## What peaks-maker must NOT do

- Never require the user to type a CLI verb, JSON, or path.
- Never bypass `AskUserQuestion` for genuine ambiguity.
- Never write to `.system/` (the soft-protection guard refuses).
- Never run `sqlite3` directly against `~/.peaks/skills/state.db` — only via the `peaks skill sediment …` surface.
- Never auto-promote. Always ask the user in NL.
- Never invent a CLI verb. The fixed set is `add-segment`, `add-bee`, `refine-bee`, `clone-bee`, `promote`, `retire`, `dispose`, `releases`, `release-show`, `release-diff`, `export`, `import`, `gc-blobs`, `list`, `show`, `search`, `recent`, `rebuild-index`. The blessed 18 are defined in `src/services/standards/loop-engineering-readiness-lint.ts`. Adding/removing verbs requires updating that allowlist and the CLI surface together.

## Sediment surface

The pool verbs are callable directly — no `--` separator — and `--help` lists
all 18. peaks-maker runs them on the person's behalf; the person never types
one.

**Names.** A bee name must start with `bee-` or `peaks-`; anything else is
refused by the manifest schema.

**Body.** `add-bee <name> --from <dir>` copies `SKILL.md`, `scripts/`,
`references/` and any other body files into the bee directory; `refine-bee`
accepts the same `--from`. A source `manifest.json` is ignored — the pool's
generated manifest is authoritative — and symlinks in the source tree are
refused.

**Checkpoint.** STOP before a **dispose** or a **promote**: present the release, its diff and its score; the LLM never acts on its own. A plain "save this so I can reuse it" is not that choice — the intent *is* the retain, so run the scorer, then retain v0.1.0 with a changelog in the same turn and show the release record. Ask keep/refine/stop only when the person asked to evaluate a skill, not to save one.

**Retain.** `dispose <name> --decision retain [--version <v>]` archives the
bee directory as the release body when `--scratch` is omitted; an explicit
`--scratch` still wins. `manifest.json` is metadata, not a body file. Always pass
`--changelog` on the first retain: a release without one is not reusable evidence.

**Read and share.** STOP before an export or an import that would leave this machine; confirm the target with the person first. Then: `releases <name>`; `release-show <name> --version <v>`;
`release-diff <name> --from <v> --to <v>`; `peaks bee export --bee
<release-id> --out <path>` and `peaks bee import --in <path> [--as <name>]`.
An imported bee lands as **candidate**; promotion requires an
`evolution_evaluation` row.

**Quality.** The deterministic skill-quality score is recorded at the sediment
gate and shown with the promotion choice; it does not hard-block yet. The
person confirms keep/promote.

## Skill quality (deterministic L1)

The person can ask "给我的 skill 打个分 / 这个 skill 哪里不好 / 帮我优化它".
The LLM runs the bundled scorer on the skill directory; the person only sees
the outcome and the weakest dimensions.

- one skill: the scorer under this skill's own scripts directory, pointed at
  the skill directory;
- a tree: the same script with its whole-tree flag;
- a ratchet: its check mode refuses a lower score or a new hard finding; its
  update mode rewrites the baseline and refuses to lower a score without an
  explicit force flag;
- rubric version `2026-12-19`: each skill declares its output in a
  `## Output contract` section with `Produces`, `Format`, and `Validate` (the
  single format spec is `references/skill-quality-rubric.md`); a missing or
  non-compliant contract is a hard finding;
- the score covers the static dimensions only; measured effect is a later
  slice; the absolute score is triage, never a keep/revert verdict.

**Sediment gate.** Before a bee is retained or promoted, run the scorer on the
bee body, show the person the score and the weakest dimension, and ask whether
to keep, refine, or stop. On retain, write the score into the release record —
pass `--changelog "skill-quality <score> (rubric 2026-12-19)"` — so it travels
with the release. The score does not hard-block yet. Never make the person
read or type a command.

See `references/skill-quality-rubric.md` for the dimensions and the hard
findings.

## Measured effect (L2)

When the person asks whether a skill actually helps, run the paired protocol in
`references/measured-effect.md`: generate one output with the skill and one
without, have three independent judges pick the better output blind with the
order randomized, and take the majority per prompt. Record one measurement file
per skill under the project's observability directory and pass it to the
scorer's measurements flag. A dry run is capped at 30% of the prompts; above
that the effect dimension is unmeasured. Absolute scores rank where to work;
keep/revert stays paired and is the person's choice.

## Skill failure repair loop (stage B)

When a skill fails in real use or misses an evaluation gate, run the bounded
loop in `references/skill-evolution-loop.md`. The CLI owns validation; the
person only picks keep, revert, or stop, and the LLM runs every command on
their behalf.

1. Record the incident in `.peaks/skills/evolution/<skill>/cases/<case-id>.json`
   (source `real-failure` or `eval-failure`, trigger, regression, evidence).
2. Before editing, STOP and capture frozen evaluator hashes with
   `peaks evolution skill-hash --project .` (add asset paths and `--json`): the
   scorer and `.peaks/lint/skill-quality-baseline.json` must stay unchanged.
3. Work in an isolated copy or branch, change only files under the target skill
   directory, and write the decision record
   `.peaks/skills/evolution/<skill>/decisions/<decision-id>.json` with the
   diagnosis, candidates, rejected reasons, and baseline `fail` vs candidate
   `pass`.
4. Run `peaks evolution skill-validate --project . --skill <name> --json` and
   require exit 0 before presenting a choice; a non-zero result is a gate
   failure, not a pass.
5. Present the plain-language keep/revert/stop choice; record the outcome in
   `.peaks/skills/evolution/<skill>/decisions/<decision-id>.json` before any
   commit or promote action.

Portable contract cases live in `test_prompts.json`; project incidents stay
under `.peaks/skills/evolution/`. The CLI is the single source of truth for
the record invariants; a skill change still needs strictly greater than 92
with no hard findings and clean readiness lint before commit or release.

## Hard rules for this loop (STOP — never do these)

- Never edit the scorer, rubric, evaluation baseline, or test contract during
  an optimization.
- Never mark a case fixed unless it failed before the change and passed after.
- Never promote or commit a skill below the strict >92 threshold.
- Never ask the person to type a command or edit JSON.

## Loop Engineering role

peaks-loop's first-class product is the user's **Loop Engineering** —
the user's reusable method systems, not the user's ad-hoc workflows.
peaks-maker participates in Loop Engineering as three coordinated
roles, replacing the older "bee sediment gatekeeper" framing
(spec §7.5 / §10 RL-8):

1. **Loop crystallizer.** Reads a completed run's evidence (brief,
   trace pointers, evaluator verdicts) and asks the person, in one
   plain choice, what should happen to what this run taught them:
   "save it as a reusable workflow" (internal value `create_new_loop`),
   "add it to a workflow you already have" (internal value
   `update_existing_loop`), or "keep only the record, no workflow"
   (internal value `trace_only`). The LLM then invokes
   `peaks asset crystallize` on the user's behalf. The
   crystallization prompt is gated to completed-task evidence only
   (RL-2 — Post-run crystallization).
2. **Bee creator.** Writes the executable body that runs the loop
   (main bee + supporting bees) using `peaks skill sediment add-bee`
   and `peaks skill sediment refine-bee`. Bees are created or
   updated only in the same transaction as their owning loop
   (RL-3 — Loop + Bee dual-asset).
3. **Evolution gatekeeper.** Honors the Darwin-style ratchet
   (RL-4 / RL-5 / RL-6) when the user wants to evolve a loop or
   bee: enforces a single editable asset, a single optimization
   dimension, an independent-context evaluator (≠ author), and a
   regression skeptic. Promotion requires the user to confirm in
   natural language; LLM runs `peaks evolution propose / evaluate /
   mark-keep / revert` on the user's behalf.

### Reference

- The shared karpathy-engineered red lines that govern every
  Loop-Engineering-participating peaks-* skill live at
  `.peaks/standards/loop-engineering-guidelines.md`. peaks-maker
  imports that file (not a copy) and is bound by RL-0..RL-9.
- The post-run crystallization prompt is surfaced by
  `peaks asset crystallize` (M5 umbrella verb; spec §7.4).
- The Darwin-style ratchet is enforced by
  `peaks evolution propose / evaluate / mark-keep / revert`
  (M4 ratchet CLI surface; spec §6).

### Readiness gate

Any new peaks-* skill that participates in Loop Engineering must
pass the readiness lint:

```text
peaks skill lint --category loop-engineering-readiness --path <skill-dir>
```

The lint asserts three things (see
`src/services/standards/loop-engineering-readiness-lint.ts`):

1. the `SKILL.md` references
   `.peaks/standards/loop-engineering-guidelines.md`;
2. the `SKILL.md` does not introduce a CLI verb the user is meant to
   type (only LLM-coordinated verbs from the sediment / asset /
   evolution surface are allowed; RL-1);
3. the `SKILL.md` does not introduce a JSON / manifest
   hand-authoring surface (RL-1).

peaks-maker itself passes this lint today; the linter is what stops
a future peaks-* skill from regressing the two-forms-only / NL-only
rule at the textual layer.

## Output contract

- Produces: the sediment result envelope, the scored `SKILL.md` path and its quality JSON envelope
- Format: JSON envelope with required fields `key` (string), `score` (number), `dimensions` (object), `hardFindings` (string array), `rubricVersion` (string)
- Validate: `node skills/peaks-maker/scripts/score.mjs --all skills --check` exits 0 with no hard findings
