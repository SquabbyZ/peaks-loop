---
name: peaks-race-code
description: Fast lane for code work — this window edits source directly with fewer stages than peaks-code and no Gate A–G paperwork; sub-agents are allowed for the read-only batch fan-out, the ECC review and the file-set parallel-write dispatch. Use it when a code task is small enough that opening a second context window is the whole cost, i.e. trivial and everyday small features and bug fixes whose diff you can hold in your head. Not for a task that touches one of the risk surfaces the fast-lane norm names (`references/fast-lane-norm.md`), and not for work that needs a durable audit trail — those belong to peaks-code; read the norm before you decide. Triggers on "/peaks-race-code", "peaks race", "race this", "fast lane", "直接改，别走全流程".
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

# Peaks-Loop Race Code (the fast lane)

**This lane, not a mode of `peaks-code`.** `peaks-code`'s red line — the orchestrator is not the implementer — is why it opens separate context windows; a lane that lets one window both orchestrate and implement cannot be its switch. This is a sibling skill: `peaks-code` (full) and its fast mode use a separate RD sub-agent, **`peaks-race-code` implements in this window** with none of the Gate A–G / transition machinery. `peaks-code` fast mode stays unproven — do not offer it as an alternative. `race` is a lane axis, not a variant of `peaks-code`.

**Loop Engineering role.** Red lines live at `.peaks/standards/loop-engineering-guidelines.md`. This skill honours `RL-1` (the user speaks or picks; never types a CLI verb); `RL-8` boundary: same code domain, none of `peaks-code`'s implementation right.

## The gate: what lets this window edit source

The CLI gate over direct source edits opens when the driver resolved for this session is `peaks-race-code`; its precondition is that the hook payload's caller id (`caller_id ?? session_id`) equals the lease's own `callerId` (spec §12 **U4** when they differ — a known gap, never route around a refusal). Set the driver before the first edit:

```bash
peaks skill presence:set peaks-race-code --project . --gate startup
```

- **Discipline gate, not a security boundary.** It stops the reflex, fails open on malformed payload/missing path/internal error, and is never "enforcement".
- Once the hook entry is installed, a direct edit under a hard-blocked path family is refused unless the driver resolves to `peaks-race-code` (exit 2, `PEAKS_CODE_PROHIBITED_DIRECT_EDIT`). Fix a wrong driver; name the U4 mismatch as the known gap rather than hunting for a fix.
- **Nothing is blocked before the fact.** The gate bites only where `peaks hooks install` installed its hook entry; the commit-side rule is detect-only.
- A second gate exists and this section does not speak for it: `peaks hooks install --scope global` copies `src/services/hooks/pre-tool-code-gate.sh` into the IDE skills dir (project scope copies nothing) and nothing wires it up; if a harness points at it, it execs `peaks code-gate` and only its no-Node-CLI fallback denies hard-blocked families unconditionally.

## ECC coding capabilities before you edit

Before the first source edit, select the ECC capabilities that match the files you will touch: `peaks ecc coding-context --files <comma-separated files> --json` (when the file list is not known yet, `peaks ecc coding-context --project . --json`). The envelope returns `data.block` plus `languages`, `frameworks`, `rules`, `agents` and `skills`; follow the selected ECC rules and agents in `data.block` while you edit — it dynamically picks the rule directories and language agents such as `typescript-reviewer`, `react-reviewer`, `react-build-resolver`, `python-reviewer`, `go-reviewer` and `vue-reviewer` from the files' languages and the project's frameworks. Re-run it when you start touching a different language. When this lane dispatches a write sub-agent (the parallel-write dispatch or a batch fix), prepend the same `data.block` to that sub-agent's prompt. If the command reports `ECC_PACKAGE_MISSING`, the bundled ECC dependency is broken → reinstall peaks-loop and continue with the project's own conventions, saying the ECC block was unavailable.

## Completion proofs — four, and they are actions, not a document

Show the command and its real output. "It should pass" is not a proof.

1. & 2. **The shared acceptance gate** — whatever §1 of `references/fast-lane-norm.md` says, no more and no less; run it and do not restate it in the trace as if this file said it.
3. **An honest commit.** The message says what changed and why. The pre-commit hook lints staged files but never the message and there is no commit-msg hook; the only mechanical support is `tests/unit/standards/no-ai-co-author-trailer.test.ts` (reads `git log`, fails; remedy rewrites history). Never add an AI-attribution trailer, and never say one was blocked.
4. **A retractable unit.** Before landing, after the gate: land the change on one commit (or branch), list the changed files, and state the exact undo command out loud.

## ECC review before commit

After the acceptance gate passes and before the commit, run the dynamic ECC review; sub-agent dispatch IS allowed in this lane — the difference from `peaks-code` is fewer stages, not a sub-agent ban.

1. **Build the OCR delegation packet.** `peaks code-review run-ocr-18 --delegate --rid <rid> --from <base> --to HEAD --json` writes the packet and returns its path (usually `.peaks/_runtime/<sessionId>/rd/ocr-delegate/<rid>-packet.json`). Output: the packet path.
2. **Compose the reviewer prompt.** `peaks code-review ocr-ecc-prompt --packet <packetPath> --out <promptPath> --json` selects the ECC reviewer agents matching the changed files' languages (`typescript-reviewer` for TS/JS, `python-reviewer`, `go-reviewer`, `vue-reviewer`, `database-reviewer` for sql/prisma, …, general `code-reviewer` for unmatched languages) and returns `agents`, `languages`, `unmatchedLanguages` and `bytes`. Output: the prompt file and the selected `agents`.
3. **Dispatch the review sub-agent.** Give the composed prompt to a read-only review sub-agent (dispatch is allowed in this lane); it returns the single JSON findings envelope defined in the prompt's Required output contract. Output: the envelope file.
4. **Record the findings.** Write the returned envelope to a file and run `peaks code-review ocr-delegate-record --packet <packetPath> --envelope <envelopePath> --json`. Output: the findings record beside the packet.
5. **Close the findings.** **STOP** for `critical` / `high` / `error` findings — fix them before the commit, then re-record. Output: the updated findings record.

If ECC agents are not materialized (`ECC_AGENTS_NOT_MATERIALIZED`), run `peaks ecc install --json` once and retry; when ECC still cannot be materialized, write `ECC unavailable` plus the state into the trace. Not-run is not clean: on `ocr-unavailable`, `no-routed-language`, `unsupported-files-only`, or when ECC cannot be materialized, write `OCR unavailable` / `ECC unavailable` (plus the state) into the trace instead of recording a clean review.

## Design fidelity diff (when the lane built a page from a draft)

If this window implemented or polished a page against a draft, run the measured pixel diff before calling it done — `peaks design diff` (or `peaks design critique --design <png> --url <url>`) on the person's behalf. The mismatch %, advisory verdict and hotspot grid show whether the fix landed on the right pixels. Rules and refusal codes live once in `../peaks-design/references/implementation-fidelity-and-system.md`. The diff is a read and changes no source.

## Risk surfaces — where this lane stops

The list of changes that do not belong in a fast lane lives in `references/fast-lane-norm.md` §2 — the single source. Read it before you start and again once a diff exists; it is not restated here. **If the norm cannot be read, this lane stops:** a missing `references/fast-lane-norm.md` is usually an incomplete install (`peaks doctor` names it, `peaks skill sync` repairs it); run sync once and re-read, otherwise hand the task to `peaks-code` — never proceed on a remembered rule.

**Probe before you start:** `peaks code orchestrator-can-do --lane race --race-subtasks <n> --race-files <n> --race-risk <list>` returns `raceVerdict.mustHandoff` and `raceVerdict.parallelWriteEligible`. `mustHandoff: false` → direct edit fits. `mustHandoff: true` + `parallelWriteEligible: true` → the task may run through the file-set parallel-write dispatch. `parallelWriteEligible: false` → a risk surface was hit; hand the task to `peaks-code` (routing decision, not failure; the envelope is still `ok`). The norm's size row has no threshold yet, so a size is not a decision you can make from it.

## Escalation — one way for you, never for the user

- **Mid-task, if the change crosses a risk row: STOP, say so, and hand the task to `peaks-code`.** Do not press on because you are nearly done.
- **The user may push it back.** Say the risk in one sentence, do not block, and write the override and the row it overrode into the trace.
- **Per task, not per session.** The next task may take this lane again.
- **Hand over, do not walk away.** Before escalating, record whether the tree is clean, whether half-done work is committed, whether it passes the acceptance gate, which files you touched and why you stopped. Ownership moves when that record lands.

## Traces

- Create the session workspace once: `peaks workspace init --project .` (precondition of `presence:set`).
- Write one short record at `.peaks/_runtime/<sessionId>/race/<rid>.md`: the need in one sentence; the lane and who chose it; the files changed; the four proofs with actual results and commands; any risk row hit and the user's override; the ECC review outcome — the reviewer agents used and the findings-record path, or the not-run reason (`OCR unavailable` / `ECC unavailable` plus state).
- **Memory only for boundaries and new pitfalls.** Sediment into `.peaks/memory/` when the change drew a risk boundary or tripped something new; everyday small changes stay in the runtime record.

## What this lane does not write

Sub-agent dispatch is allowed: the read-only batch-mode diagnosis fan-out, the read-only ECC review sub-agent, and the parallel-write dispatch. The lane writes the OCR delegate packet and its findings record, but no Gate A–G file chain. No `peaks request transition` state machine. No planning/review documents (tech doc, bug analysis, audit envelope, QA report, verdict). No job shape, slice DAG, swarm fan-out, PRD phase or orchestrator-to-implementer handoff.

Keep the zero-wall-clock habits: read a file before editing it, the TDD micro-cycle, the four Karpathy guidelines, one codegraph query for the affected surface, one sentence before you start on what you will change and why, and nothing dropped in the project root.

## Finish the authorized work

When the person authorises the whole task ("全部做完再通知我", "do it all", "finish it"), that covers every step you can take without them: diagnosis, fix, verification, and — past the gate — the single commit. **Do not end a turn with a promise of a next step** — if you write "next I will …", execute it in the same turn. The only valid stop is a real blocker (a risk row, an input only the person can supply, or a red acceptance gate), and the stop names which one.

## Concurrency in this lane — self-operation is not serialisation

**Choose the write path by size, not by habit.** Count independent items and files before the first edit. One task whose diff fits in your head is a direct edit. **Two or more independent items, or more than four files, are the file-set parallel-write dispatch's case:** run the probe; when `parallelWriteEligible: true` the dispatch is the default. Direct-editing a parallel-eligible batch is a lane violation; state the reason in the trace if you still choose it.

**No numeric concurrency cap in this lane** (the only `maxConcurrent` default belongs to detached dispatch). In the single-task case the write serialises here: one window owns edits and, after the gate, the single commit. Parallel write leaves this window only after the probe says eligible and `verify-files` proves the declared union was not escaped; it creates no rid, artifact contract or worktree lease.

- **One task, parallel reads.** Issue file reads, the scoped test run, the codegraph query and the `git log` probe in one turn; combine them into one diagnosis before the first edit.
- **Batch mode is already the fan-out.** Diagnosis runs one reader per item; fixes run in parallel only over pairwise-disjoint files; the acceptance gate runs **once over the union**.
- **A failed reader is ERROR, never a pass.** Degrade to serial and say so.

## Batch mode (批量模式)

**When it engages.** The user gives **two or more mutually independent** bugs or small requirements in one go. **One item is not a batch:** a single task takes the existing single-task path — no diagnosis fan-out, no rule pre-read, no topology step — and none of the machinery below applies.

**The four phases.**

1. **Parallel read-only diagnosis.** Spawn one read-only reader per independent item (separate files, separate assumptions, or separate failure points); a referenced document goes to its own read-only reader. Each reader reports the root cause, the files it expects to touch, and whether it hit a risk surface in `references/fast-lane-norm.md` §2. An item needing another item's result is not independent — pull it out into the serial path.
2. **Topology.** The measured file sets decide what may run together: disjoint sets proceed together; a colliding item is deferred behind the other.
3. **Fix.** Each item is fixed from its own diagnosis and runs its scoped test as soon as it is fixed. Pairwise-disjoint file sets may go through the file-set parallel-write dispatch; a colliding item stays serial in this window.
4. **One unified verification.** The whole batch goes through the acceptance gate **once** — the one §1 of `references/fast-lane-norm.md` names. When the write went through the dispatch, `peaks sub-agent verify-files` must report an empty `outside` before the single commit. A red unified verification points at the integration between items.

**The diagnosis phase is read-only.** A diagnostician reads and reports; `Edit`, `Write` and `MultiEdit` are forbidden there, and so are `git add` and any commit — a reader returns text, never a file. Its bounded report carries root cause, expected files, risk-row verdict and evidence.

**Combine in the main window.** Readers produce inputs; the main window produces the verdict and schedules the fix step. A failed reader marks its item **ERROR** — rerun it or degrade the diagnosis to serial and say so. An item touching any risk surface in `references/fast-lane-norm.md` §2 is pulled out of the batch and takes the single-task path on its own.

## Parallel write (并行写)

**Parallel write** is the write-capable rung: several independent items whose fixes touch **pairwise-disjoint** files, dispatched together with no rid, no artifact contract and no worktree lease. The contract lives once in `../peaks-code/references/parallel-write-dispatch.md` — read it before the first dispatch. Precondition: the probe reports `parallelWriteEligible: true` (a size-only crossing) or `mustHandoff: false`; `mustHandoff: true` with `parallelWriteEligible: false` means a risk surface was hit — STOP and hand the task to `peaks-code`.

## Task outcome record, pattern routing, and frontend checks

**Task outcome record (local).** At the verification gate, run `peaks observability task record --kind <task-kind> --method <task-method> --task-id <short-id> --scopes <areas> --test-outcome <pass|fail|not-run> --typecheck-outcome <pass|fail|not-run> --from-commit <rev> --json`. `task-kind` is bugfix/feature/refactor/generation/other; `task-method` is direct/template-generator/scratch-generator/codemod/unknown. Prefer `--from-commit` so commit/files are derived from git; record `--duration-ms`/`--turns` only when measured; omit unmeasured fields (never 0 as placeholder); one record per task; keep it local unless asked. The LLM runs it.

**Pattern routing.** Default to direct edit for a single localized bug; codemod only for a confirmed mechanical multi-file replacement; hand off shared-contract/cross-layer scaffolds or shared-UI regression to `peaks-code`. Cost guardrails and stop conditions live in `references/pattern-routing.md`. For browser verification use `agent-browser` first; Playwright MCP is the automatic fallback when the user asks or `agent-browser` is unavailable/fails/cannot complete (upload, dialogs, dynamic panels, downloads, headed login, MCP-only console/network); detect `mcp__playwright__*` and plugin-namespaced variants.

**Frontend performance.** `peaks web open <url>` then `peaks web metrics --json` reports official web-vitals LCP/CLS/INP; `peaks perf vitals script --endpoint <url> --out <file>` generates a reporter and `peaks perf vitals summary --input <file> --json` gives p75 + rating. Adding `web-vitals` to a target project needs the person's consent; a missing measurement is a gap, never a pass.

## Hard rules (never)

- Never edit a hard-blocked path outside the lane driver gate; never route around a refusal or hide a U4 mismatch.
- Never restate the acceptance gate or the risk list here; point at `references/fast-lane-norm.md`.
- Never read a failed reader or a missing report as "no problem"; never silently accept an override.
- Never add an AI-attribution trailer, commit an unverifiable unit, or paste a gate sentence into a trace.
- Never leave session artifacts in the project root.

## Output contract

- Produces: the source change and one trace note at `.peaks/_runtime/<sessionId>/race/<rid>.md` with the four completion proofs
- Format: Markdown note with fields `need` (string), `lane` (string), `changedFiles` (array), `proofs` (array of 4 entries)
- Validate: check the trace note carries the four `proofs` with their real results and the commands that produced them, and the trace shows the shared acceptance check output
