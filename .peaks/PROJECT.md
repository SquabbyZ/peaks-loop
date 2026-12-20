# Peaks Project Context

> Auto-generated project memory. Peaks reads this at the start of each session to understand
> the project's history, tech stack, conventions, and past decisions.
> Last updated: 2026-12-20T04:03:27.967Z

## Project: peaks-loop

## Conventions

- **`.peaks/` workspace underscore-prefix convention (since 2.8.0)** — any
  top-level segment under `.peaks/` whose name starts with `_` is **ephemeral**
  (gitignored by the single `.peaks/_*/` rule). Non-underscored segments are
  git-tracked source-of-truth. Two explicit exceptions are documented in
  `.gitignore`: `.peaks/runtime/` (typo guard) and `.peaks/preferences.json`
  (per-project user state). Full rule at
  `.peaks/memory/workspace-underscore-convention.md`.
- **Top-level `.peaks/<YYYY-MM-DD-*>/` is forbidden (effective 2.8.3)** —
  session-id artifacts MUST live under `.peaks/_runtime/<sid>/`
  (gitignored). Never as siblings of `.peaks/_runtime/`. **Path
  distinction** (post-`2026-06-29-change-id-root-removal`): the
  change-id is metadata-only — reviewable artifacts (RD/QA/PRD) live at
  `.peaks/_runtime/<sid>/<role>/requests/<rid>-<change-id>.md` and the
  change-id appears only as a filename slug. There is no longer a
  binding file at `.peaks/_runtime/current-change`. **Four layers of
  enforcement**: (1) root `.gitignore` rule
  `.peaks/[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]-*/` blocks untracked
  writes; (2) vitest guard at
  `tests/unit/workspace/top-level-change-id-guard.test.ts` (8 cases —
  `git check-ignore` on the rule, the live working tree + index, the
  `initWorkspace` refusal, and the two ban documents) fails CI on
  regression; (3) source-code redirect in
  `src/services/workspace/workspace-service.ts` — `initWorkspace` uses
  `lstatSync` to refuse legacy sibling dirs
  (`LegacyChangeIdSiblingError`); (4) `AGENTS.md` "Hard ban" section
  tells future AI sessions never to create the pattern. Originating
  incident: a 2.8.0-era `peaks workspace init --change-id ...` flow left
  a 4-file orphan at
  `.peaks/2026-06-22-cc-connect-orphan-cleanup/`, root-caused + fixed in
  slice `2026-06-22-top-level-change-id-cleanup` (commits `7373f81`,
  `d557ed8`, `f18a518`, `bc0423d`, plus audit followup). The change-id
  axis was fully removed in slice `2026-06-29-change-id-root-removal`.
  See `.peaks/memory/archived/2026-06-22-top-level-change-id-cleanup.md`
  for the full audit trail + the 13 audit findings remediation.

<!-- peaks-managed:session-history-start -->

## Timeline (68 sessions, showing last 15)

| Date | Directory | Title | What |
|------|-----------|-------|------|
| 2026-12-20 | `2026-12-20-session-f89b5e` | 消费者决策模型融入设计技能 | N/A — no api surface |
| 2026-12-19 | `2026-12-19-session-d2598d` | 理论对照四项改进 | N/A — no api surface |
| 2026-12-16 | `2026-12-16-session-106ca2` | Untitled | schemaVersion: 1 |
| 2026-12-15 | `2026-12-15-session-4c95a0` | Untitled | N/A — no api surface |
| 2026-12-15 | `2026-12-15-session-db5189` | Untitled | peaks-code |
| 2026-12-11 | `2026-12-11-session-ed5a3f` | 质量跑道第一块四类检查 | N/A — no api surface |
| 2026-12-10 | `2026-12-10-session-b23b7e` | OpenDesign 原型交接 | N/A — no api surface |
| 2026-12-09 | `2026-12-09-session-828965` | Untitled | peaks-compose |
| 2026-12-08 | `2026-12-08-session-ec008e` | 跨域 skill 组合能力 | N/A — no api surface |
| 2026-12-05 | `2026-12-05-session-024de6` | Untitled | N/A — no api surface. This slice adds CLI verbs (`peaks sc build-dag`, |
| 2026-12-05 | `2026-12-05-session-c40a6b` | Untitled | - |
| 2026-12-02 | `2026-12-02-session-d39beb` | 自进化差距报告与最小闭环 | peaks-code |
| 2026-11-29 | `2026-11-29-session-5c8e65` | Untitled | peaks-code |
| 2026-11-27 | `2026-11-28-session-8bdf67` | Untitled | 你是 peaks-rd。修 **B1：CI 上 `scan api-surface` 退出码 1**。项目根 D:\projects\pea |
| 2026-11-26 | `2026-11-27-session-791264` | Untitled | schemaVersion: 1 |

<!-- peaks-managed:session-history-end -->
