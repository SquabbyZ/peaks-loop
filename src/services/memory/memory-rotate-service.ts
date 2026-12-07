// ---------------------------------------------------------------------------
// `peaks memory rotate` — tier-driven retention for `.peaks/memory/`.
//
// Implements the mechanism prescribed by
// `.peaks/memory/2026-07-24-sediment-pruning-policy.md` (tier 1: archive
// only, never hard-delete). The policy shipped without a mechanism; this
// service is that mechanism.
//
// Retention: 6 months (user override 2026-09-10 — the policy's original 12
// months is superseded). See `MEMORY_ROTATION_RETENTION_MONTHS`.
//
// Actions:
//   - Tier C, older than the retention window, not pinned → archive (move
//     into `.peaks/memory/archived/`). Age basis is frontmatter
//     `updatedAt:` / `updated:` / `modified:` when parseable, else file
//     mtime; every candidate reports which basis was used.
//   - Tier D, not pinned → reported as a delete-candidate ONLY. Never
//     deleted, even with `--apply` (tier-1 decision).
//
// Safety gates (all mandatory):
//   - Tier A/B are never selected — an internal assertion turns a violation
//     into a hard refusal rather than an archive.
//   - Every candidate must pass a reference grep against `src/` + `skills/`;
//     any hit excludes it with the referencing path.
//   - `--apply` refuses when the candidate list is empty or any gate fails.
//   - Dry-run is the default; nothing is written without `--apply`.
//
// Reads are fail-soft per file (an unreadable memory is reported, not
// dropped). Writes are rename-only and never overwrite an existing archive.
//
// Tier assignment is in `memory-rotate-tiers.ts`, the scan in
// `memory-rotate-scan.ts`, per-file classification in `memory-rotate-plan.ts`
// and the apply half in `memory-rotate-apply.ts`.
// ---------------------------------------------------------------------------

import { existsSync, readFileSync } from 'node:fs';
import { basename, join, sep } from 'node:path';

import { MEMORY_MD_FILENAME } from './project-memory-service/index/reindex.js';
import { listMarkdownFiles } from './project-memory-service/index/search.js';
import { assertSafeProjectMemoryDir, normalizeRoot } from './project-memory-service/store/paths.js';
import { stableRealPath } from '../../shared/path-utils.js';
import type { MemoryRotationTier } from './memory-rotate-tiers.js';
import { classifyRotationFile } from './memory-rotate-plan.js';
import { applyRotationPlan, collectGateFailures } from './memory-rotate-apply.js';
import type {
  MemoryRotateOptions,
  MemoryRotationReport,
  RotationContext
} from './memory-rotate-types.js';

export { readExplicitTier, type MemoryRotationTier } from './memory-rotate-tiers.js';
export {
  findReferenceHits,
  isPinnedInMemoryIndex,
  resolveMemoryAge
} from './memory-rotate-scan.js';
export type {
  MemoryRotateOptions,
  MemoryRotationAction,
  MemoryRotationCandidate,
  MemoryRotationExcluded,
  MemoryRotationReport
} from './memory-rotate-types.js';

/** User override 2026-09-10: the policy's 12-month window is now 6 months. */
export const MEMORY_ROTATION_RETENTION_MONTHS = 6;

export const MEMORY_ROTATION_ARCHIVED_DIRNAME = 'archived';

/** Default reference-grep roots, relative to the project root. */
export const MEMORY_ROTATION_REFERENCE_ROOTS = ['src', 'skills'] as const;

function emptyTierCounts(): Record<MemoryRotationTier, number> {
  return { A: 0, B: 0, C: 0, D: 0 };
}

function readMemoryIndexText(memoryDir: string, report: MemoryRotationReport): string {
  const memoryIndexPath = join(memoryDir, MEMORY_MD_FILENAME);
  if (!existsSync(memoryIndexPath)) {
    report.warnings.push(`No ${MEMORY_MD_FILENAME} found; no memory is treated as pinned.`);
    return '';
  }
  try {
    return readFileSync(memoryIndexPath, 'utf8');
  } catch {
    report.warnings.push(`Could not read ${MEMORY_MD_FILENAME}; pinning cannot be detected.`);
    return '';
  }
}

interface ReportSeed {
  apply: boolean;
  projectRoot: string;
  memoryDir: string;
  archivedDir: string;
  retentionMonths: number;
  referenceRoots: string[];
}

function createReport(seed: ReportSeed): MemoryRotationReport {
  return {
    ...seed,
    tierCounts: emptyTierCounts(),
    candidates: [],
    archived: [],
    excluded: [],
    refused: false,
    refusalReasons: [],
    gateFailures: [],
    warnings: []
  };
}

function beginRotation(options: MemoryRotateOptions): {
  ctx: RotationContext;
  report: MemoryRotationReport;
} {
  const projectRoot = normalizeRoot(options.projectRoot);
  const apply = options.apply ?? false;
  const retentionMonths = options.retentionMonths ?? MEMORY_ROTATION_RETENTION_MONTHS;
  const memoryDir = assertSafeProjectMemoryDir(projectRoot);
  const archivedDir = join(memoryDir, MEMORY_ROTATION_ARCHIVED_DIRNAME);
  const now = options.now ?? new Date();
  const referenceRoots =
    options.referenceRoots ??
    MEMORY_ROTATION_REFERENCE_ROOTS.map((root) => join(projectRoot, root));

  const report = createReport({
    apply,
    projectRoot,
    memoryDir,
    archivedDir,
    retentionMonths,
    referenceRoots
  });

  const memoryIndexText = readMemoryIndexText(memoryDir, report);
  const stableMemoryDir = existsSync(memoryDir) ? stableRealPath(memoryDir) : null;
  const archivedPrefix = `${archivedDir}${sep}`;
  const cutoff = new Date(now);
  cutoff.setMonth(cutoff.getMonth() - retentionMonths);
  const diskFiles = listMarkdownFiles(memoryDir).filter(
    (filePath) => basename(filePath) !== MEMORY_MD_FILENAME
  );

  return {
    ctx: {
      projectRoot,
      memoryDir,
      archivedDir,
      retentionMonths,
      referenceRoots,
      now,
      apply,
      memoryIndexText,
      stableMemoryDir,
      archivedPrefix,
      cutoff,
      diskFiles
    },
    report
  };
}

/**
 * Plan (and with `apply: true`, perform) a tier-driven rotation pass.
 * Always returns the full envelope; `apply` only controls whether tier-C
 * archives are moved.
 */
export function executeMemoryRotate(options: MemoryRotateOptions): MemoryRotationReport {
  const { ctx, report } = beginRotation(options);
  for (const filePath of ctx.diskFiles) {
    classifyRotationFile(filePath, ctx, report);
  }
  collectGateFailures(ctx, report);
  if (ctx.apply) applyRotationPlan(ctx, report);
  return report;
}
