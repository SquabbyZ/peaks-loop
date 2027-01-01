// ---------------------------------------------------------------------------
// Top-level write / dispatch surface for project memory.
//
// This module is the orchestrator. It composes the parsers + store +
// ranking helpers into the four entry points the CLI calls into:
//
//   - `createProjectMemoryExtractPlan` / `executeProjectMemoryExtract` —
//     `peaks memory extract` (artifact → .peaks/memory/<slug>.md).
//   - `createProjectMemoryBackupPlan` / `executeProjectMemoryBackup` —
//     `peaks memory backup` (.peaks/memory/ → backup workspace).
//   - `extractSessionMemories` — session-dir → .peaks/memory/. Used by
//     `peaks-txt` after a session ends.
//   - `summarizeProjectMemoryExtractResult` /
//     `summarizeProjectMemoryBackupResult` — projector to the small
//     JSON-friendly shape the CLI serializes.
//
// Idempotency notes:
//   - Both extract paths skip writes for slugs that already exist in
//     `.peaks/memory/`. The original `peaks memory extract --apply` ran
//     more than once during peaks-code / peaks-txt retries; without this
//     skip the O_EXCL write throws EEXIST and aborts the whole batch.
//   - On `--apply`, the index is regenerated whenever the write phase
//     runs (even if every write was skipped) so the index is always
//     rebuilt against the current directory.
// ---------------------------------------------------------------------------

import { mkdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import {
  isInsidePath,
  resolveInputPath,
  stablePath,
  stableRealPath
} from '../../../../shared/path-utils.js';
import type {
  ExtractSessionMemoriesOptions,
  ExtractSessionMemoriesResult,
  ExtractedProjectMemory,
  MemoryBlockDrop,
  MemoryWriteSkip,
  SessionScanFailure
} from '../types.js';
import { renderMemoryFile, slugify } from '../parsers/frontmatter.js';
import { extractStableProjectMemoriesWithDiagnostics } from '../parsers/markdown-pure.js';
import { assertSafeProjectMemoryDir, assertSafeSessionDir, normalizeRoot } from '../store/paths.js';
import { writeNewFile } from '../store/atomic-write.js';
import { generateMemoryIndexFile, readStoredMemoryNames } from './ranking.js';
import { listMarkdownFiles } from './search.js';

// The `peaks memory extract` / `backup` plan-execute-summarize surface now
// lives in `./project-memory-plan-exec.ts`. Re-exported here so the `index.ts`
// barrel and `memory-path-missing-vs-escape.test.ts` keep resolving it from
// `./index/kind-dispatch.js` unchanged.
export {
  createProjectMemoryBackupPlan,
  createProjectMemoryExtractPlan,
  executeProjectMemoryBackup,
  executeProjectMemoryExtract,
  summarizeProjectMemoryBackupResult,
  summarizeProjectMemoryExtractResult
} from './project-memory-plan-exec.js';

interface SessionScan {
  allExtracted: ExtractedProjectMemory[];
  droppedBlocks: MemoryBlockDrop[];
  scanFailures: SessionScanFailure[];
}

function scanSessionFiles(scannedFiles: readonly string[], projectRoot: string): SessionScan {
  const allExtracted: ExtractedProjectMemory[] = [];
  const droppedBlocks: MemoryBlockDrop[] = [];
  const scanFailures: SessionScanFailure[] = [];
  for (const filePath of scannedFiles) {
    const relativePath = relative(projectRoot, filePath).replaceAll('\\', '/');
    try {
      const content = readFileSync(filePath, 'utf8');
      const extracted = extractStableProjectMemoriesWithDiagnostics(content, relativePath);
      allExtracted.push(...extracted.memories);
      droppedBlocks.push(...extracted.dropped);
    } catch (error) {
      scanFailures.push({
        file: relativePath,
        detail: error instanceof Error ? error.message : String(error)
      });
    }
  }
  return { allExtracted, droppedBlocks, scanFailures };
}

function assertNoDuplicateTitles(memories: readonly ExtractedProjectMemory[]): void {
  const slugCounts = new Map<string, number>();
  for (const memory of memories) {
    const slug = slugify(memory.title);
    slugCounts.set(slug, (slugCounts.get(slug) ?? 0) + 1);
  }
  const duplicateTitles = [...slugCounts.entries()]
    .filter(([, count]) => count > 1)
    .map(([slug]) => slug);
  if (duplicateTitles.length > 0) {
    throw new Error(`Duplicate memory titles are not allowed: ${duplicateTitles.join(', ')}`);
  }
}

function writeExtractedMemories(
  memories: readonly ExtractedProjectMemory[],
  primaryMemoryDir: string,
  existingNames: ReadonlySet<string>,
  { writtenFiles, skippedWrites }: { writtenFiles: string[]; skippedWrites: MemoryWriteSkip[] }
): void {
  mkdirSync(primaryMemoryDir, { recursive: true });
  for (const memory of memories) {
    const slug = slugify(memory.title);
    if (existingNames.has(slug)) {
      skippedWrites.push({
        slug,
        title: memory.title,
        sourceArtifact: memory.sourceArtifact,
        filePath: join(primaryMemoryDir, `${slug}.md`)
      });
      continue;
    }

    const targetPath = join(primaryMemoryDir, `${slug}.md`);
    const safePath = resolveInputPath(targetPath);
    const stableSafePath = stablePath(safePath);
    if (!isInsidePath(stableSafePath, stableRealPath(primaryMemoryDir))) {
      throw new Error('Project memory write target must stay inside the project memory directory');
    }
    writeNewFile(safePath, renderMemoryFile(memory));
    writtenFiles.push(safePath);
  }
}

/**
 * Pre-read existing memory names (so a re-run does not throw EEXIST), write
 * the new memories, and regenerate the index. `writtenFiles` reports only the
 * new writes so callers can tell what the run actually produced.
 */
function persistExtractedMemories(
  memories: readonly ExtractedProjectMemory[],
  projectRoot: string,
  primaryMemoryDir: string,
  { memoryIndexPath, apply }: { memoryIndexPath: string; apply: boolean }
): { writtenFiles: string[]; skippedWrites: MemoryWriteSkip[] } {
  const existingNames = apply ? readStoredMemoryNames(primaryMemoryDir) : new Set<string>();
  const writtenFiles: string[] = [];
  const skippedWrites: MemoryWriteSkip[] = [];
  if (apply) {
    writeExtractedMemories(memories, primaryMemoryDir, existingNames, {
      writtenFiles,
      skippedWrites
    });
    generateMemoryIndexFile(projectRoot, primaryMemoryDir, memoryIndexPath);
  }
  return { writtenFiles, skippedWrites };
}

interface SessionResultBase {
  apply: boolean;
  projectRoot: string;
  sessionId: string;
  primaryMemoryDir: string;
  memoryIndexPath: string;
}

type SessionResultRest = Pick<
  ExtractSessionMemoriesResult,
  | 'scannedFiles'
  | 'extractedCount'
  | 'writtenFiles'
  | 'updatedIndex'
  | 'skippedWrites'
  | 'droppedBlocks'
  | 'scanFailures'
>;

function buildSessionResult(
  base: SessionResultBase,
  rest: SessionResultRest
): ExtractSessionMemoriesResult {
  return { ...base, ...rest };
}

/**
 * Resolve sessionDir through realpath + inside-project guard so a hostile
 * sessionId (`..`, abs path, symlink chain) cannot walk the scanner outside
 * the project root. Returns null for a benign "SESSION_DIR_NOT_FOUND"; any
 * other error rethrows.
 */
function resolveSessionDirOrMissing(projectRoot: string, sessionId: string): string | null {
  try {
    return assertSafeSessionDir(projectRoot, sessionId);
  } catch (error) {
    if (error instanceof Error && error.message === 'SESSION_DIR_NOT_FOUND') return null;
    throw error;
  }
}

function missingSessionResult(base: SessionResultBase): ExtractSessionMemoriesResult {
  return buildSessionResult(base, {
    scannedFiles: 0,
    extractedCount: 0,
    writtenFiles: [],
    updatedIndex: false,
    skippedWrites: [],
    droppedBlocks: [],
    scanFailures: []
  });
}

export function extractSessionMemories(
  options: ExtractSessionMemoriesOptions
): ExtractSessionMemoriesResult {
  const projectRoot = normalizeRoot(options.projectRoot);
  const apply = options.apply ?? false;
  const primaryMemoryDir = assertSafeProjectMemoryDir(projectRoot);
  const memoryIndexPath = join(primaryMemoryDir, 'index.json');
  const base: SessionResultBase = {
    apply,
    projectRoot,
    sessionId: options.sessionId,
    primaryMemoryDir,
    memoryIndexPath
  };

  const sessionDir = resolveSessionDirOrMissing(projectRoot, options.sessionId);
  if (sessionDir === null) return missingSessionResult(base);

  const scannedFiles = listMarkdownFiles(sessionDir, { maxDepth: 6, skipDotfiles: true });
  const { allExtracted, droppedBlocks, scanFailures } = scanSessionFiles(scannedFiles, projectRoot);

  if (allExtracted.length === 0) {
    return buildSessionResult(base, {
      scannedFiles: scannedFiles.length,
      extractedCount: 0,
      writtenFiles: [],
      updatedIndex: false,
      skippedWrites: [],
      droppedBlocks,
      scanFailures
    });
  }

  assertNoDuplicateTitles(allExtracted);

  const { writtenFiles, skippedWrites } = persistExtractedMemories(
    allExtracted,
    projectRoot,
    primaryMemoryDir,
    { memoryIndexPath, apply }
  );

  return buildSessionResult(base, {
    scannedFiles: scannedFiles.length,
    extractedCount: allExtracted.length,
    writtenFiles,
    updatedIndex: apply && writtenFiles.length > 0,
    skippedWrites,
    droppedBlocks,
    scanFailures
  });
}
