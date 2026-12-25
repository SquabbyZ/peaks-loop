# Capability triage — the unreferenced CLI surface

`scripts/audit-capability-usage.mjs` reports every registered `peaks` command that no
executable workflow surface names. Its usage corpus is `skills/`, `scripts/` and `.husky/`;
`docs/` is deliberately excluded, because a document that merely names a command is
commentary, not usage, and must not raise the count. This file is itself under `docs/`, so
writing it cannot move the audit's numbers — re-running the audit after this file exists is
the proof.

An "unreferenced" name is not the same as a dead command. The audit cannot see a hook that
lives in `src/`, a runtime binding that shells out to the CLI, or a skill that lists verbs
with `/` separators that the matcher does not credit. This triage separates those cases from
the ones that really are legacy.

Measured on 2026-12-01 after the `docs/` scope fix: **357 registered, 203 referenced,
154 unreferenced, `matcher: OK` (found `sub-agent`, `workspace`, `request`).** Before the
fix the same tree reported 232 referenced / 125 unreferenced: 29 names were referenced only
by `docs/**` prose and correctly fell out of the count.

Measured again on 2026-12-22 after removing the legacy change-id / downgrade / swarm-pipeline
commands and archiving the v2.15 `qa-business-*` / `slice-*` review CLI, and wiring `terminal`
into the multi-terminal reference: **378 registered, 244 referenced, 134 unreferenced,
`matcher: OK`**.

Measured again on 2026-12-25 after the `peaks exec` work and the living system baseline:
**382 registered, 248 referenced, 134 unreferenced, `matcher: OK`**. The unreferenced count is
now a global capacity ceiling in `.peaks/system-baseline-budget.json` (134, checked by
`pnpm system:baseline:check`); the system baseline also tracks duplicate-copy counters
(`concurrencySkills` 30, `loopHygieneSkills` 39, `browserEvidenceDocs` 3) so entropy growth
is visible. A new command still needs either a workflow reference or a classified row here.

## Classes

| class           | meaning                                                                                                             |
| --------------- | ------------------------------------------------------------------------------------------------------------------- |
| `canonical`     | On the live path: a hook, gate or owning skill runs it. Keep.                                                       |
| `diagnostic`    | A readable dry-run/diagnostic entry point that duplicates a canonical planner. Keep, but it is not a workflow step. |
| `internal`      | A runtime binding, alias or subcommand with no user-facing lane of its own. Keep unless a caller disappears.        |
| `legacy`        | Built on an axis this repository removed, or superseded. Candidate for removal, never wired into a skill.           |
| `operator-only` | A manual repair, migration or rollback verb. Runs by hand; never a workflow step.                                   |

## Autonomy

All four are dry-run planners (`dryRun: true`) with no skill reference. The canonical
autonomy path is the peaks-code job mode plus `peaks sub-agent dispatch --from-dag` waves;
these commands plan the same shape but do not execute it.

| command                                                                                            | class        | evidence                                                                                                                                                                                                                                                                                                                                         |
| -------------------------------------------------------------------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `peaks autonomous` (also `peaks workflow autonomous`)                                              | `diagnostic` | `src/cli/commands/workflow-planning-commands.ts:111-118` registers both; `runAutonomousWorkflow` at `src/cli/commands/workflow-tech-actions.ts:149-166` passes `dryRun: true` (line 162), and non-dry-run is refused at line 92.                                                                                                                 |
| `peaks autonomous-resume init` (also `peaks workflow autonomous-resume init`)                      | `diagnostic` | `workflow-planning-commands.ts:120-131`; `runAutonomousResumeInit` at `src/cli/commands/workflow-swarm-actions.ts:86-118` writes only with `--apply`. Its option description still says "active change-id" (`workflow-swarm-actions.ts`, `addAutonomousResumeInitOptions`), an axis removed by the change-id slice.                              |
| `peaks autonomous-swarm`                                                                           | `diagnostic` | `src/cli/commands/autonomous-swarm-commands.ts:41-49` returns `NON_DRY_RUN_UNSUPPORTED` when `--no-dry-run` is passed; registered at lines 194-199.                                                                                                                                                                                              |

The legacy change-id-keyed `swarm plan-change-id` / `swarm-plan-change-id` and
`tech plan-change-id` / `tech status-change-id` commands were removed on 2026-12-22;
the session-axis `swarm plan`, `swarm-plan`, `tech plan`, and `tech status` remain.
The v2.15 `qa-business-*` and `slice-*` business-review CLI families were archived on the
same date; `peaks terminal` was wired into the peaks-code multi-terminal reference.

## Scheduling

| command                     | class        | evidence                                                                                                                                                                                                                                                                                                                                                                        |
| --------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `peaks sub-agent wave-plan` | `diagnostic` | `src/cli/commands/wave-plan-commands.ts:22-24` imports `planFileOverlapWaves`; registered at lines 32-48 and calls it at line 123. The `--from-dag` dispatcher calls the **same** service through `planFirstLevelWaves` (`src/cli/commands/dispatch-dag-runners.ts:3,41-47`). It is a standalone, readable entry point over the canonical planner, not a second implementation. |

## Compaction and context

Three of these are invisible to the audit only because their caller is generated in `src/`,
not written in `skills/` or `.husky/`.

| command                                           | class           | evidence                                                                                                                                                                                                                                   |
| ------------------------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `peaks compact settle` (`settle`)                 | `canonical`     | `src/cli/commands/compact-settle-command.ts:163`; wired as a SessionStart hook by `HOOK_COMPACT_SETTLE_SENTINEL` / `HOOK_COMPACT_SETTLE_COMMAND` in `src/services/skills/session-start-hook-constants.ts:115,134`.                         |
| `peaks session reinject` (`reinject`)             | `canonical`     | `src/cli/commands/reinject-command.ts:204`; `HOOK_POST_COMPACT_REINJECT_SENTINEL` in `session-start-hook-constants.ts:47-50`.                                                                                                              |
| `peaks outer-cache write` (`outer-cache`)         | `canonical`     | `src/cli/commands/outer-cache-commands.ts:89`; `HOOK_OUTER_CACHE_SENTINEL` / `HOOK_OUTER_CACHE_COMMAND` in `session-start-hook-constants.ts:26,74`.                                                                                        |
| `peaks compact harness-window` (`harness-window`) | `operator-only` | `src/cli/commands/compact-harness-window-command.ts:112`. It reports or rolls back the auto-compact keys; the canonical writer is the context probe (`peaks code context-now` / `peaks code auto-compact`), and no hook invokes this verb. |

## Loop evolution

| command                                 | class       | evidence                                                                                                                                                                                                                                                                                                                        |
| --------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `peaks loop eval` (`eval`)              | `internal`  | `src/cli/commands/loop-eval-eval-command.ts:50`; the workflow spec declares the binding as `runtime calls peaks loop eval directly, no LLM scheduling` in `src/services/workflow/workflow-spec-types.ts:60`. No skill schedules it.                                                                                             |
| `peaks loop distill` (`distill`)        | `internal`  | `src/cli/commands/loop-commands.ts:57-59` delegates to `peaks memory extract`; no skill or hook names `loop distill`.                                                                                                                                                                                                           |
| `peaks evolution evaluate` (`evaluate`) | `canonical` | `src/cli/commands/evolution-evaluate-command.ts:191`; owned by peaks-maker, which names `peaks evolution propose / evaluate / mark-keep / revert` at `skills/peaks-maker/SKILL.md:106,118`. The matcher does not credit that slash-separated list, so the audit lists it as unreferenced even though the owning skill names it. |
| `peaks feedback promote` (`feedback`)   | `canonical` | `src/cli/commands/feedback-commands.ts:55`; enforced by the feedback-promotion gate (`src/services/workflow/pipeline-verify-service.ts:260,293,296`) and documented at `sops/feedback-promotion-sop.md:41,50`. `sops/` is outside the audit corpus.                                                                             |

## Capability and tech planning

| command                                                                                                                | class      | evidence                                                                                                                                                                                                                                                                                                                                              |
| ---------------------------------------------------------------------------------------------------------------------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `peaks capability status` / `peaks capability map` (`capability`, `map`)                                               | `internal` | `src/cli/commands/capability-commands.ts:29-38`; the same handlers are re-registered as the plural alias `peaks capabilities` at lines 39-41. Skills reference the plural form (`skills/bee/peaks-txt/SKILL.md:282`, `skills/peaks-code/references/external-skill-invocation.md:13`), so `capabilities` is referenced and the singular parent is not. |
| `peaks tech plan` / `peaks tech status` / `peaks tech-plan` / `peaks tech-status` (`tech`, `tech-plan`, `tech-status`) | `internal` | `src/cli/commands/workflow-planning-commands.ts:85-96` registers all four over `runTechPlan` / `runTechStatus`; no skill, script or hook names them.                                                                                                                                                                                                  |

## Migration and repair

Every row is `operator-only`: a manual migration, repair, prune or rollback with no workflow
caller. None is a candidate for a skill.

| command                                                        | evidence                                                                                                                                                                                               |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `peaks migrate` (config / preferences / workspace / standards) | `src/cli/commands/config-commands.ts:100`, `src/cli/commands/preferences-commands.ts:246`, `src/cli/commands/workspace/migrate-command.ts:25`, `src/cli/commands/core/standards-migrate-command.ts:85` |
| `peaks migrate-1-4-1`                                          | `src/cli/commands/migrate-1-4-1-command.ts:24`                                                                                                                                                         |
| `peaks migrate-v2-10-to-v2-11`                                 | `src/cli/commands/migrate-v2-10-to-v2-11-command.ts:39`                                                                                                                                                |
| `peaks migrate-skill-name`                                     | `src/cli/commands/session-migrate-skill-name.ts:31`                                                                                                                                                    |
| `peaks codegraph repair-exclude` / `repair-index`              | `src/cli/commands/codegraph-repair-commands.ts:146,156`                                                                                                                                                |
| `peaks observability repair-cycles`                            | `src/cli/commands/observability-commands.ts:238`                                                                                                                                                       |
| `peaks worktree reconcile-host`                                | `src/cli/commands/worktree-auth-manage-commands.ts:39`                                                                                                                                                 |
| `peaks comments prune`                                         | `src/cli/commands/comments-commands.ts:140`                                                                                                                                                            |
| `peaks config restore` / `peaks codegraph config-restore`      | `src/cli/commands/config-commands.ts:165`, `src/cli/commands/codegraph-config-restore-command.ts:274`                                                                                                  |

## Front-loading: avoid the gap at introduction

`peaks code control` shipped in 4.4.0 registered, tested and released with **zero**
references in `skills/`; this audit found it afterwards. That gap is avoidable at
commit time, not only measurable later.

**A new CLI command or verb must land with exactly one of:**

- (a) a reference in `skills/`, `scripts/` or `.husky/` written in the `peaks <verb> …`
  form the audit can credit — the name appears on one line as `peaks`, then zero to four
  command tokens, then the exact name; or
- (b) a row in one of the class tables above classifying it
  `diagnostic | internal | legacy | operator-only`, with the registration `file:line`
  and its callers as evidence.

Shipping unclassified is exactly the gap this audit measures. A command is not done
because it is registered, tested and released; it is done when the workflow can see it,
or when this file says why nothing should.

**Matcher blind spots — write references so they count.** Beyond the `docs/` exclusion,
a real caller can still be invisible inside the corpus:

- a hook in `src/` that shells out to the CLI is never scanned;
- a slash-separated verb list (`criterion / retro / evidence`) is not credited — each
  verb needs its own `peaks <verb>` occurrence;
- a plural alias does not credit the singular: `peaks capabilities` credits
  `capabilities`, never `capability`.

**Expected output.** This section is under `docs/`, which the corpus excludes, so
re-running the audit on the tree that contains it must still print
`registered: 378`, `referenced: 244`, `unreferenced: 134`, `matcher: OK`. A moved number
means the prose leaked into the corpus, or the tree changed somewhere else.

## Ratchet

`node scripts/audit-capability-usage.mjs --check` turns the measurement into a ratchet against
`.peaks/lint/capability-usage-baseline.json`. The baseline holds the unreferenced set at the
moment `--update` wrote it; `--check` exits 1 when a name is unreferenced now but absent from the
baseline, and lists the names it no longer finds as information only. CI runs this step in the
`test` job, so a command that lands unclassified fails the build instead of waiting to be
re-read.

When `--check` fails, do one of two things:

1. wire a reference in the `peaks <verb>` form the matcher credits — in `skills/`, `scripts/` or
   `.husky/`, never in a document; or
2. classify the command in one of the class tables above, then run
   `node scripts/audit-capability-usage.mjs --update`.

The baseline only shrinks. `--update` rewrites it from the measurement, so a run that ADDS a
name is a regression to justify in review, not a refresh to accept. A `matcher: SUSPECT` line
stops both modes at exit 0: a broken matcher must neither fail nor pass the ratchet.

## How to re-run the audit

```bash
node scripts/audit-capability-usage.mjs
```

It prints `registered`, `referenced` and `unreferenced` totals, then the sorted unreferenced
names, and validates its matcher against `sub-agent`, `workspace` and `request` before the
list is trusted. It is report-only: it exits 0 on every path and writes no file. A
`matcher: SUSPECT` line means the scan is broken, not that the workflow is clean.

To add a command to the corpus, name it in a skill, a script or a hook — not in a document.
To reclassify a row, read the cited registration and its callers; do not trust this table
after the code moves.
