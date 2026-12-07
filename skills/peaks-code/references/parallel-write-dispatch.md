# File-set parallel-write dispatch — the one contract

Both code lanes cite this file: peaks-code from its sub-agent fan-out section,
peaks-race-code from its parallel-write section. It is the single source for the
file-set dispatch, so neither lane restates the steps. The primitive already
exists — `peaks sub-agent dispatch --from-dag <dag> --lane fast` — and this file
does not rebuild it.

## When

- Two or more **independent** items: separate files, separate assumptions, no
  shared fix.
- Their declared file sets are **pairwise disjoint**.
- No risk surface is hit. The list is §2 of
  `skills/peaks-code/references/fast-lane-norm.md`; it is not restated here.
- The fast-lane probe (`peaks code orchestrator-can-do --lane race …`) did not
  ask for a risk handoff. `mustHandoff: true` with `parallelWriteEligible: true`
  is the case this contract carries (size-only crossing). When
  `parallelWriteEligible` is false and `mustHandoff` is true, a risk surface was
  hit — do not dispatch; hand the task to peaks-code.

## How

1. Build the slice DAG with a non-empty `files[]` on every node, written to
   `.peaks/_runtime/<sessionId>/sc/slice-dag.json` (gitignored, so the path is
   not a tracked citation).
2. `peaks sub-agent dispatch --from-dag <dag> --lane fast`. The CLI refuses
   before any work when a node declares no `files[]`
   (`FAST_LANE_FILES_REQUIRED`) or two nodes share a file
   (`FAST_LANE_FILES_OVERLAP`, naming the file and the node ids).
3. The orchestrator emits the envelope's one-line spawn prose
   (`orchestratorVisibleHint`) once for the whole fan-out, then fires every
   returned toolCall in the same turn.
4. The main window merges what comes back.
5. `peaks sub-agent verify-files --dag <dag> --project . --json` reports
   `declared`, `changed` and `outside`. `outside` must be empty; a non-empty one
   is `FAST_LANE_FILES_ESCAPED` — abort the merge and settle the escaped file by
   hand.
6. ONE unified acceptance gate, exactly as §1 of
   `skills/peaks-code/references/fast-lane-norm.md` names it. Never one per item.
7. ONE commit from the main window. There is no per-item commit and no per-item
   QA loop.

## What it does not create

- no rid
- no artifact contract
- no worktree lease
- no per-item QA loop

## Overlap fallback

When the file sets cannot be made disjoint, dispatch each writer with
`--isolation worktree` (one lease per writer), let the main window merge, and
still run one `verify-files` and one commit. When the change also hits a risk
surface, route the task to peaks-code instead: the file-set dispatch does not
soften the risk list.

## Who runs it

The person never types any of this. The LLM runs the dispatch, the verify and
the gate on the person's behalf; the person only speaks or picks.

## Cross-reference

- `skills/peaks-code/references/fast-lane-norm.md` — the acceptance gate (§1) and the risk list (§2).
- `skills/peaks-code/references/sub-agent-dispatch.md` — the dispatch envelope and the spawn-prose obligation.
- `skills/peaks-race-code/SKILL.md` — the fast lane's parallel-write section.
