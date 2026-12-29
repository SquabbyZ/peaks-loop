---
name: posttooluse-feedback-uses-exit-2-stderr-never-emitblock-s-pretooluse-json-new-source-files-need-gate-baseline-rows
description: PostToolUse feedback uses exit 2 + stderr, never emitBlock's PreToolUse JSON; new source files need gate-baseline rows
metadata:
  type: rule
  sourceArtifact: .peaks/_runtime/2026-12-29-session-518718/txt/handoff.md
---

`emitBlock()` (`src/services/hooks/output.ts`) writes a PreToolUse-shaped JSON envelope (`hookEventName: 'PreToolUse'` + `permissionDecision`), so a `PostToolUse` hook must not reuse it; the repo-pinned feedback path for PostToolUse is exit 2 + stderr only (`emitPostEditFeedback`), which the host hands back to the model. Claude Code `PostToolUse` entries are registered through `resolveHookEntries('claude-code')` alongside `peaks code-gate` and land in the committed `.claude/settings.json`; any new entry needs a sentinel in `resolveLegacySentinels` so uninstall/status round-trip. Adding new source files makes `node .husky/peaks-gate.mjs repo` exit 1 until the lint gate baseline has a row for them: stage the files and run `node .husky/peaks-gate-baseline.mjs` before committing (the ceiling rows themselves are unaffected).
