/**
 * The `--apply` half of the memory-rotation service: gate the plan, then
 * rename tier-C candidates into `archived/`.
 *
 * Writes are rename-only and never overwrite an existing archive. A candidate
 * whose source or destination escapes the memory tree refuses the whole run.
 */
import { existsSync, mkdirSync, renameSync } from 'node:fs';
import { basename, join } from 'node:path';
import {
  isInsidePath,
  resolveInputPath,
  stablePath,
  stableRealPath
} from '../../shared/path-utils.js';
import { excludedRow } from './memory-rotate-plan.js';
import type {
  MemoryRotationCandidate,
  MemoryRotationReport,
  RotationContext
} from './memory-rotate-types.js';

/** Safety gate 2: every reference root must be verifiable before applying. */
export function collectGateFailures(ctx: RotationContext, report: MemoryRotationReport): void {
  for (const root of ctx.referenceRoots) {
    if (!existsSync(root)) {
      report.gateFailures.push(`reference-grep root not found: ${root}`);
    }
  }
}

/** The refusal reason for a candidate whose source or destination escapes, or null. */
function escapeReason(
  candidate: MemoryRotationCandidate,
  ctx: RotationContext,
  stableArchivedDir: string
): string | null {
  const source = stablePath(resolveInputPath(candidate.filePath));
  if (ctx.stableMemoryDir === null || !isInsidePath(source, ctx.stableMemoryDir)) {
    return `candidate escapes the memory directory: ${candidate.filePath}`;
  }
  const destination = join(ctx.archivedDir, basename(candidate.filePath));
  const stableDestination = stablePath(resolveInputPath(destination));
  if (!isInsidePath(stableDestination, stableArchivedDir)) {
    return `archive destination escapes archived/: ${destination}`;
  }
  return null;
}

function archiveCandidatesToDisk(
  ctx: RotationContext,
  report: MemoryRotationReport,
  archiveCandidates: MemoryRotationCandidate[]
): void {
  mkdirSync(ctx.archivedDir, { recursive: true });
  const stableArchivedDir = stableRealPath(ctx.archivedDir);
  for (const candidate of archiveCandidates) {
    const reason = escapeReason(candidate, ctx, stableArchivedDir);
    if (reason !== null) {
      report.gateFailures.push(reason);
      report.refused = true;
      report.refusalReasons.push(reason);
      break;
    }
    const destination = join(ctx.archivedDir, basename(candidate.filePath));
    if (existsSync(destination)) {
      report.excluded.push(
        excludedRow(
          candidate.name,
          candidate.filePath,
          candidate.tier,
          `archive destination already exists: ${basename(destination)}`
        )
      );
      continue;
    }
    renameSync(candidate.filePath, destination);
    report.archived.push(destination);
  }
}

export function applyRotationPlan(ctx: RotationContext, report: MemoryRotationReport): void {
  if (report.candidates.length === 0) {
    report.refused = true;
    report.refusalReasons.push('no rotation candidates; refusing to apply an empty plan');
  }
  if (report.gateFailures.length > 0) {
    report.refused = true;
    report.refusalReasons.push(...report.gateFailures);
  }
  const archiveCandidates = report.candidates.filter((candidate) => candidate.action === 'archive');
  if (report.refused || archiveCandidates.length === 0) return;
  archiveCandidatesToDisk(ctx, report, archiveCandidates);
}
