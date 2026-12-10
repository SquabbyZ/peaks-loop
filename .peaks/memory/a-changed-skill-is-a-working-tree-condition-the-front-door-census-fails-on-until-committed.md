---
name: a-changed-skill-is-a-working-tree-condition-the-front-door-census-fails-on-until-committed
description: A changed skill is a working-tree condition the front-door census fails on until committed
metadata:
  type: lesson
  sourceArtifact: .peaks/_runtime/2026-12-10-session-b23b7e/txt/handoff.md
---

`tests/unit/skills/peaks-front-door-census.test.ts` compares the working tree against `HEAD` and allows only `peaks-compose` / `peaks-solo` SKILL.md to differ. Any other uncommitted skill edit (here, the Task 7 `peaks-design` / `peaks-race-design` sections) makes the whole unit suite red with "only the two front-door skills may move".

**Why:** the census is a commit-boundary invariant, not a source defect, so RD/QA cannot make it green by editing code; it only clears once the change is in a commit.

**How to apply:** when a slice edits a skill outside the two front-door skills, treat the census failure as the named pre-commit condition, commit the skill edits (orchestrator-owned), then re-run `tests/unit/` to confirm green. Do not return to RD or weaken the test. Also keep the Task 7 skill text naming the LLM as the command runner so `peaks-maker-skill-quality-baseline` does not flag `cli-verb-bypass`.
