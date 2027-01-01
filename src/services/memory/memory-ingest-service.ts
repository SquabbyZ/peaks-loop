// ---------------------------------------------------------------------------
// `peaks memory ingest` — pull memories written by the IDE-side agent into
// the peaks-owned store.
//
// peaks-code workflow landed in Claude Code's own per-project memory dir
// (`~/.claude/projects/<hash>/memory/`) and never reached `.peaks/memory/`
// — a split-brain write path with no single authority.
//
// Authority contract:
//   - `.peaks/memory/` is the authoritative, peaks-owned store.
//   - `~/.claude/**` is READ-ONLY. This module never writes there (same
//     rule the project already applies to `~/.claude/agents/`). The only
//     write targets are inside the project's `.peaks/memory/`.
//   - The IDE-side memory dir is a session note, not the authority.
//
// Idempotency: identity is the filename stem. Re-running skips destination
// files that are byte-identical; when the destination exists but differs it
// is reported as a conflict and BOTH copies are left untouched (never
// overwrite user content).
//
// Classification: a memory is imported only when its kind resolves through
// the shared `resolveMemoryKind` rule (`metadata.type` → `kind:` → `type:`).
// Files with no resolvable kind are reported as needing classification —
// no type is invented silently.
// ---------------------------------------------------------------------------

import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';

import {
  isInsidePath,
  resolveInputPath,
  stablePath,
  stableRealPath
} from '../../shared/path-utils.js';
import type { ProjectMemoryKind } from './project-memory-service/types.js';
import { parseMemoryFrontmatter } from './project-memory-service/parsers/frontmatter.js';
import { assertSafeProjectMemoryDir, normalizeRoot } from './project-memory-service/store/paths.js';
import {
  assertSafeMemoryFileContent,
  writeNewFile
} from './project-memory-service/store/atomic-write.js';
import { listMarkdownFiles } from './project-memory-service/index/search.js';
import { defaultIdeMemoryDir, renderNormalizedMemory } from './memory-ingest-support.js';
import type {
  MemoryIngestImported,
  MemoryIngestNeedsClassification,
  MemoryIngestOptions,
  MemoryIngestRefused,
  MemoryIngestReport
} from './memory-ingest-types.js';

// The IDE-source-dir encoding and the frontmatter-normalisation helpers live
// in `./memory-ingest-support.ts`. Re-exported here so `memory-commands.ts`
// and the ingest test keep resolving them from `memory-ingest-service.js`
// unchanged.
export {
  defaultIdeMemoryDir,
  encodeIdeProjectDir,
  renderNormalizedMemory
} from './memory-ingest-support.js';

export type {
  MemoryIngestConflict,
  MemoryIngestImported,
  MemoryIngestNeedsClassification,
  MemoryIngestOptions,
  MemoryIngestRefused,
  MemoryIngestReport,
  MemoryIngestSkipped
} from './memory-ingest-types.js';

/** `MEMORY.md` is the IDE's own generated index, not a memory source. */
const IDE_INDEX_FILENAME = 'MEMORY.md';

function emptyReport(
  overrides: Partial<MemoryIngestReport> &
    Pick<MemoryIngestReport, 'projectRoot' | 'sourceDir' | 'memoryDir'>
): MemoryIngestReport {
  return {
    apply: false,
    sourceExists: false,
    scannedFiles: 0,
    imported: [],
    skippedIdentical: [],
    conflicts: [],
    needsClassification: [],
    refused: [],
    writtenFiles: [],
    warnings: [],
    ...overrides
  };
}

type ClassifiedSource =
  | { ok: true; stem: string; kind: ProjectMemoryKind; normalized: string }
  | {
      ok: false;
      refused?: MemoryIngestRefused;
      needsClassification?: MemoryIngestNeedsClassification;
    };

/** Read + classify + normalise one source file, or report why it cannot import. */
function classifySource(sourcePath: string): ClassifiedSource {
  const stem = basename(sourcePath, '.md');
  let content: string;
  try {
    content = readFileSync(sourcePath, 'utf8');
  } catch {
    return {
      ok: false,
      refused: { name: stem, sourcePath, reason: 'source file could not be read' }
    };
  }

  const parsed = parseMemoryFrontmatter(content);
  const kind = parsed.kind.kind;
  if (kind === null) {
    return {
      ok: false,
      needsClassification: {
        name: parsed.name ?? stem,
        sourcePath,
        rawKind: parsed.kind.rawKind,
        reason:
          parsed.kind.rawKind === null
            ? 'no metadata.type / kind / type field in frontmatter'
            : `unrecognized kind value: ${parsed.kind.rawKind}`
      }
    };
  }

  const normalized = renderNormalizedMemory({
    stem,
    kind,
    frontmatter: parsed.frontmatter,
    body: parsed.body
  });

  // Never import secrets into the peaks store. Fail-soft: report, skip.
  try {
    assertSafeMemoryFileContent(normalized);
  } catch {
    return {
      ok: false,
      refused: { name: stem, sourcePath, reason: 'refused: sensitive content pattern' }
    };
  }
  return { ok: true, stem, kind, normalized };
}

/**
 * Resolve an existing destination: identical content is skipped, different
 * content is a conflict (both copies untouched). Returns true when handled.
 */
function handleExistingTarget(
  targetPath: string,
  stem: string,
  sourcePath: string,
  { normalized, report }: { normalized: string; report: MemoryIngestReport }
): boolean {
  if (!existsSync(targetPath)) return false;
  let existing: string;
  try {
    existing = readFileSync(targetPath, 'utf8');
  } catch {
    report.conflicts.push({
      name: stem,
      sourcePath,
      targetPath,
      reason: 'destination exists but could not be read'
    });
    return true;
  }
  if (existing === normalized) {
    report.skippedIdentical.push({ name: stem, sourcePath, targetPath });
  } else {
    report.conflicts.push({
      name: stem,
      sourcePath,
      targetPath,
      reason: 'destination exists with different content; both copies left untouched'
    });
  }
  return true;
}

/** Import one already-classified source file, recording the outcome on `report`. */
function ingestOne(
  sourcePath: string,
  memoryDir: string,
  apply: boolean,
  { stableMemoryDir, report }: { stableMemoryDir: string | null; report: MemoryIngestReport }
): void {
  const classified = classifySource(sourcePath);
  if (!classified.ok) {
    if (classified.refused !== undefined) report.refused.push(classified.refused);
    if (classified.needsClassification !== undefined) {
      report.needsClassification.push(classified.needsClassification);
    }
    return;
  }

  const { stem, kind, normalized } = classified;
  const targetPath = join(memoryDir, `${stem}.md`);
  const entry: MemoryIngestImported = { name: stem, kind, sourcePath, targetPath };

  if (handleExistingTarget(targetPath, stem, sourcePath, { normalized, report })) return;

  if (!apply) {
    report.imported.push(entry);
    return;
  }

  // Defence in depth: the write target must resolve inside the project's
  // `.peaks/memory/`. This is the guard that makes "never write to
  // ~/.claude/**" structural rather than a convention.
  const stableTargetPath = stablePath(resolveInputPath(targetPath));
  if (stableMemoryDir === null || !isInsidePath(stableTargetPath, stableMemoryDir)) {
    report.refused.push({
      name: stem,
      sourcePath,
      reason: 'refused: target path escapes the project memory directory'
    });
    return;
  }
  writeNewFile(targetPath, normalized);
  report.imported.push(entry);
  report.writtenFiles.push(targetPath);
}

/**
 * Import IDE-side memories into `.peaks/memory/`. Always returns the full
 * envelope; `apply` only controls whether files are actually written.
 */
export function executeMemoryIngest(options: MemoryIngestOptions): MemoryIngestReport {
  const projectRoot = normalizeRoot(options.projectRoot);
  const memoryDir = assertSafeProjectMemoryDir(projectRoot);
  const apply = options.apply ?? false;
  const sourceDir =
    options.sourceDir !== undefined
      ? resolveInputPath(options.sourceDir)
      : defaultIdeMemoryDir(projectRoot, options.homeDir);

  if (!existsSync(sourceDir)) {
    return emptyReport({
      apply,
      projectRoot,
      sourceDir,
      memoryDir,
      warnings: [`No IDE-side memory directory at ${sourceDir}; nothing to ingest.`]
    });
  }

  const report = emptyReport({ apply, projectRoot, sourceDir, memoryDir, sourceExists: true });

  const sourceFiles = listMarkdownFiles(sourceDir);
  const indexFiles = sourceFiles.filter((filePath) => basename(filePath) === IDE_INDEX_FILENAME);
  if (indexFiles.length > 0) {
    report.warnings.push(
      `Skipped ${indexFiles.length} IDE-side index file(s) named ${IDE_INDEX_FILENAME} (generated by the IDE, not a memory).`
    );
  }
  const memoryFiles = sourceFiles.filter((filePath) => basename(filePath) !== IDE_INDEX_FILENAME);
  report.scannedFiles = memoryFiles.length;

  // Only materialise the destination directory once we know there is at
  // least one candidate and we are actually applying.
  if (apply && memoryFiles.length > 0) {
    mkdirSync(memoryDir, { recursive: true });
  }
  const stableMemoryDir = existsSync(memoryDir) ? stableRealPath(memoryDir) : null;

  for (const sourcePath of memoryFiles) {
    ingestOne(sourcePath, memoryDir, apply, { stableMemoryDir, report });
  }

  return report;
}
