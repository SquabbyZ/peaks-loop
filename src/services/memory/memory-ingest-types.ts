/**
 * `peaks memory ingest` — option and report shapes.
 *
 * Extracted verbatim from `memory-ingest-service.ts` to keep that module under
 * the raw-line cap; the parent re-exports every name below.
 */

import type { ProjectMemoryKind } from './project-memory-service/types.js';

export interface MemoryIngestOptions {
  projectRoot: string;
  /** Override the IDE-side source dir (defaults to `~/.claude/projects/<encoded>/memory`). */
  sourceDir?: string;
  /** Injectable home dir (tests); defaults to `os.homedir()`. */
  homeDir?: string;
  apply?: boolean;
}

export interface MemoryIngestImported {
  name: string;
  kind: ProjectMemoryKind;
  sourcePath: string;
  targetPath: string;
}

export interface MemoryIngestSkipped {
  name: string;
  sourcePath: string;
  targetPath: string;
}

export interface MemoryIngestConflict {
  name: string;
  sourcePath: string;
  targetPath: string;
  reason: string;
}

export interface MemoryIngestNeedsClassification {
  name: string;
  sourcePath: string;
  rawKind: string | null;
  reason: string;
}

export interface MemoryIngestRefused {
  name: string;
  sourcePath: string;
  reason: string;
}

export interface MemoryIngestReport {
  apply: boolean;
  projectRoot: string;
  sourceDir: string;
  sourceExists: boolean;
  memoryDir: string;
  scannedFiles: number;
  imported: MemoryIngestImported[];
  skippedIdentical: MemoryIngestSkipped[];
  conflicts: MemoryIngestConflict[];
  needsClassification: MemoryIngestNeedsClassification[];
  refused: MemoryIngestRefused[];
  writtenFiles: string[];
  warnings: string[];
}
