/**
 * Envelope and context shapes for the memory-rotation service.
 *
 * Pure type definitions: the report is returned to the CLI, and the context
 * carries the resolved roots/timestamps of one rotation pass.
 */
import type { MemoryRotationTier } from './memory-rotate-tiers.js';

export type MemoryRotationAction = 'archive' | 'delete-candidate';

export interface MemoryRotationCandidate {
  name: string;
  filePath: string;
  tier: MemoryRotationTier;
  tierReason: string;
  action: MemoryRotationAction;
  reason: string;
  ageDays: number;
  ageBasis: 'frontmatter' | 'mtime';
}

export interface MemoryRotationExcluded {
  name: string;
  filePath: string;
  tier: MemoryRotationTier;
  reason: string;
}

export interface MemoryRotationReport {
  apply: boolean;
  projectRoot: string;
  memoryDir: string;
  archivedDir: string;
  retentionMonths: number;
  referenceRoots: string[];
  /** Every memory file on disk, bucketed by resolved tier. */
  tierCounts: Record<MemoryRotationTier, number>;
  /** Concrete actionable list: tier-C archives + tier-D delete-candidates. */
  candidates: MemoryRotationCandidate[];
  /** Paths actually moved into `archived/` (apply only). */
  archived: string[];
  /** Candidates dropped by a safety gate, each with the reason. */
  excluded: MemoryRotationExcluded[];
  /** True when `--apply` declined to act. */
  refused: boolean;
  refusalReasons: string[];
  /** Safety-gate failures that block `--apply` (e.g. unverifiable grep root). */
  gateFailures: string[];
  warnings: string[];
}

export interface MemoryRotateOptions {
  projectRoot: string;
  apply?: boolean;
  /** Override the retention window (months). Defaults to 6. */
  retentionMonths?: number;
  /** Override the reference-grep roots (tests). Defaults to `<root>/src`, `<root>/skills`. */
  referenceRoots?: string[];
  /** Injectable clock (tests). */
  now?: Date;
}

/** The resolved inputs of one rotation pass. */
export interface RotationContext {
  projectRoot: string;
  memoryDir: string;
  archivedDir: string;
  retentionMonths: number;
  referenceRoots: string[];
  now: Date;
  apply: boolean;
  memoryIndexText: string;
  stableMemoryDir: string | null;
  archivedPrefix: string;
  cutoff: Date;
  diskFiles: string[];
}
