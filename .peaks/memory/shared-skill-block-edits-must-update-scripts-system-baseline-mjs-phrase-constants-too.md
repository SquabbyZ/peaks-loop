---
name: shared-skill-block-edits-must-update-scripts-system-baseline-mjs-phrase-constants-too
description: Shared skill block edits must update scripts/system-baseline.mjs phrase constants too
metadata:
  type: rule
  sourceArtifact: .peaks/_runtime/2026-12-29-session-518718/txt/handoff.md
---

Shared skill text lives in `config/skill-blocks/*.md` and is synced verbatim into 30 `skills/peaks-*/SKILL.md` by `node scripts/sync-skill-blocks.mjs --write` (verify with `--check`; parity tests live in `tests/unit/scripts/skill-block-sync.test.ts` and `tests/unit/skills/concurrency-block-parity.test.ts`). `scripts/system-baseline.mjs` counts these skills by matching a literal `CONCURRENCY_PHRASE` / `LOOP_HYGIENE_PHRASE` substring, so rewording a shared bullet silently drops the `concurrencySkills` count unless the constant is updated in the same commit. Observability categories in `src/services/observability/observability-schema.ts` are append-only (index stability); a new category also needs a row in `.peaks/docs/observability-category-audit.md`, and `peaks exec` runs are recorded only when not `--dry-run`.
