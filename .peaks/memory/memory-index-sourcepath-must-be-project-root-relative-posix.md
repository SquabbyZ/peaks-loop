---
name: memory-index-sourcepath-must-be-project-root-relative-posix
description: Memory index sourcePath must be project-root-relative POSIX
metadata:
  type: rule
  sourceArtifact: .peaks/_runtime/2026-12-28-session-969edb/txt/handoff.md
---

The `.peaks/memory/index.json` `sourcePath` must always be a project-root-relative POSIX path like `.peaks/memory/<name>.md`, never an OS-absolute path (neither `/Users/...` nor `C:\...`). The index is git-tracked, so an absolute path breaks every other checkout and OS. All readers resolve entries through `resolveMemorySourcePath(projectRoot, sourcePath)` in `src/services/memory/project-memory-service/index/source-path.ts`: relative paths join to the project root and are refused if they escape it; legacy absolute POSIX/Windows entries are re-anchored by their `.peaks/memory/` suffix under the current project root; a missing foreign absolute path resolves to itself so the orphan is still reported. New writers (`ranking.ts`) emit the relative path via `repoRelativeKey`; `reindex.ts` and doctor `l3-memory-health.ts` use the same resolver.
