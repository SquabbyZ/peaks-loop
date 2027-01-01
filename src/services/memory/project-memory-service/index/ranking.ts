// ---------------------------------------------------------------------------
// Index generation + hot/warm kind dispatch.
//
// The memory index is the always-available summary of every memory in
// `.peaks/memory/`. This module owns its write path:
//
//   - `HOT_KINDS` — the kinds whose full body is kept in the index,
//     derived from `MEMORY_KIND_TIER` in `../types.ts`. Anything not in
//     `HOT_KINDS` lands in `warm` with the same shape.
//   - `readMemoryFileMtime` / `readStoredMemoryNames` — small stat /
//     filename helpers used by the index generator and by the slug-
//     collision idempotency check.
//   - `generateMemoryIndexFile` — rebuild `index.json` from the current
//     directory contents. Called on every `--apply` extraction.
//   - `shouldRegenerateIndex` — mtime-based guard: rebuild only when at
//     least one memory.md has an mtime strictly newer than index.json.
//   - `readExistingIndex` — best-effort read; returns null on any parse
//     failure (caller will treat as "no index").
//   - `readMemoryIndex` — top-level entry point. Decides whether to
//     regenerate, falls back to whatever is on disk, and bootstraps the
//     directory + index on first read of a stock project.
// ---------------------------------------------------------------------------

import {
  closeSync,
  constants,
  existsSync,
  openSync,
  readFileSync,
  statSync,
  writeFileSync
} from 'node:fs';
import { basename, join } from 'node:path';

import {
  HOT_MEMORY_KINDS,
  MEMORY_KIND_TIER,
  PROJECT_MEMORY_KINDS,
  type MemoryIndex,
  type MemoryIndexEntry,
  type ProjectMemoryKind
} from '../types.js';
import { parseStoredMemoryFile } from '../parsers/frontmatter.js';
import { summarizeMemoryBody } from '../parsers/markdown-pure.js';
import { repoRelativeKey } from '../../../../shared/path-utils.js';
import { assertSafeProjectMemoryDir, normalizeRoot } from '../store/paths.js';
import { ensureMemoryBootstrap, listMarkdownFiles, readProjectMemories } from './search.js';

// Hot kinds: full body kept in index for always-available context.
const HOT_KINDS = new Set<ProjectMemoryKind>(HOT_MEMORY_KINDS);
const ISO_DATE_LENGTH = 10;
const INDEX_FILE_MODE = 0o644;

export function readMemoryFileMtime(filePath: string): string {
  try {
    return statSync(filePath).mtime.toISOString().slice(0, ISO_DATE_LENGTH);
  } catch {
    return new Date().toISOString().slice(0, ISO_DATE_LENGTH);
  }
}

export function readStoredMemoryNames(memoryDir: string): Set<string> {
  // Two source-of-truth fallbacks for the slug-collision check:
  //   1. Parse frontmatter (the canonical form rendered by
  //      renderMemoryFile / written by both extract paths).
  //   2. Fall back to the bare filename stem, so user-dropped files
  //      without frontmatter (e.g. hand-written memories, legacy
  //      content) still count as a collision and are not overwritten
  //      by an idempotent re-extract.
  const names = new Set<string>();
  for (const filePath of listMarkdownFiles(memoryDir)) {
    const stem = basename(filePath, '.md');
    if (stem.length > 0 && stem !== 'index') names.add(stem);
    try {
      const parsed = parseStoredMemoryFile(readFileSync(filePath, 'utf8'), filePath);
      if (parsed) names.add(parsed.name);
    } catch (error: unknown) {
      // ignore unreadable files
      void error;
    }
  }
  return names;
}

/**
 * Build the hot/warm index object from the current `.peaks/memory/` contents
 * without touching disk. Pure read + in-memory assembly; `generateMemoryIndexFile`
 * serializes the result. Exposed so `peaks memory reindex` can reuse the exact
 * same entry construction for its counts + `MEMORY.md` regeneration instead of
 * duplicating it.
 */
export function buildMemoryIndex(projectRoot: string): MemoryIndex {
  const memories = readProjectMemories(projectRoot);

  // Full-shape hot/warm buckets, derived from the canonical tier map so a
  // newly accepted kind cannot be silently absent from the index.
  const hot: Record<string, MemoryIndexEntry[]> = {};
  const warm: Record<string, MemoryIndexEntry[]> = {};
  for (const kind of PROJECT_MEMORY_KINDS) {
    (MEMORY_KIND_TIER[kind] === 'hot' ? hot : warm)[kind] = [];
  }

  for (const memory of memories.memories) {
    const entry: MemoryIndexEntry = {
      name: memory.name,
      kind: memory.kind,
      description: memory.body ? summarizeMemoryBody(memory.body) : memory.title,
      sourcePath: repoRelativeKey(memory.filePath, projectRoot),
      sourceArtifact: memory.sourceArtifact,
      updatedAt: readMemoryFileMtime(memory.filePath)
    };

    if (HOT_KINDS.has(memory.kind)) {
      hot[memory.kind]!.push(entry);
    } else {
      warm[memory.kind]!.push(entry);
    }
  }

  for (const kind of [...Object.keys(hot), ...Object.keys(warm)]) {
    const arr = hot[kind] ?? warm[kind];
    if (arr) arr.sort((a, b) => a.name.localeCompare(b.name));
  }

  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    hot: hot,
    warm: warm
  };
}

export function generateMemoryIndexFile(
  projectRoot: string,
  memoryDir: string,
  indexPath: string,
  prebuilt?: MemoryIndex
): void {
  const index = prebuilt ?? buildMemoryIndex(projectRoot);

  const fd = openSync(
    indexPath,
    constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC,
    INDEX_FILE_MODE
  );
  try {
    writeFileSync(fd, JSON.stringify(index, null, 2), 'utf8');
  } finally {
    closeSync(fd);
  }
}

export function readExistingIndex(indexPath: string): MemoryIndex | null {
  if (!existsSync(indexPath)) return null;
  try {
    const raw = readFileSync(indexPath, 'utf8');
    const parsed = JSON.parse(raw) as MemoryIndex;
    if (parsed.version === 1) return parsed;
    return null;
  } catch (error: unknown) {
    // Unreadable or malformed memory index: treat as absent.
    void error;
    return null;
  }
}

// Decide whether readMemoryIndex should rebuild the on-disk index.json.
// The rule is: rebuild iff index.json is missing OR any memory.md has an
// mtime strictly greater than index.json's mtime. Any statSync failure
// falls back to "rebuild" — a safe default that matches the prior
// always-rebuild behaviour and avoids serving a stale index from a
// partially-corrupt dir.
function shouldRegenerateIndex(indexPath: string, memoryFiles: string[]): boolean {
  let indexMtimeMs = 0;
  try {
    indexMtimeMs = statSync(indexPath).mtimeMs;
  } catch {
    return true; // no index → must regenerate
  }
  for (const memoryPath of memoryFiles) {
    try {
      const memoryMtimeMs = statSync(memoryPath).mtimeMs;
      if (memoryMtimeMs > indexMtimeMs) return true;
    } catch {
      return true; // unreadable file → safe default is regenerate
    }
  }
  return false;
}

export function readMemoryIndex(projectRoot: string): MemoryIndex | null {
  const normalizedRoot = normalizeRoot(projectRoot);
  const memoryDir = assertSafeProjectMemoryDir(normalizedRoot);
  const indexPath = join(memoryDir, 'index.json');

  // Read-side bootstrap: if the memory dir is missing entirely, build it and
  // return whatever index is on disk (likely null on a fresh project). We
  // deliberately do NOT pre-write an empty index here: the mtime-based
  // regeneration guard below is the sole authority on whether index.json
  // gets materialised, and pre-writing an empty index would race the guard
  // (giving it a current-time mtime that defeats "memory older than index"
  // detection on the first read).
  if (!existsSync(memoryDir)) {
    ensureMemoryBootstrap(normalizedRoot);
    return readExistingIndex(indexPath);
  }

  const files = listMarkdownFiles(memoryDir);
  if (files.length > 0 && shouldRegenerateIndex(indexPath, files)) {
    try {
      generateMemoryIndexFile(normalizedRoot, memoryDir, indexPath);
    } catch (error: unknown) {
      // fall through to read existing
      void error;
    }
  }

  return readExistingIndex(indexPath);
}
