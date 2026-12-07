import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findMockViolations } from '../audit/enforcers/mock-placement.js';
import { runRedLinesAudit } from '../audit/red-lines-service.js';
import { verifyPipeline } from '../workflow/pipeline-verify-service.js';
import type { SliceCheckStage } from './slice-check-types.js';
import { runCommand } from './slice-check-runner.js';

const GIT_DIFF_TIMEOUT_MS = 30_000;
const AUDIT_MIN_RED_LINES = 60;
const MOCK_PLACEMENT_DESCRIPTION =
  'mock-placement: no inline mock data in src/ or skills/ (L2.1 P0 #5)';

export async function runGateVerifyPipeline(
  projectRoot: string,
  rid: string,
  sessionId: string
): Promise<SliceCheckStage> {
  const start = Date.now();
  try {
    const result = await verifyPipeline({ projectRoot, rid, sessionId });
    const duration = Date.now() - start;
    return {
      name: 'gate-verify-pipeline',
      description:
        'peaks workflow verify-pipeline (RD/QA gate checks against .peaks/_runtime/change/<sessionId>/)',
      status: result.complete ? 'pass' : 'fail',
      durationMs: duration,
      detail: result.complete
        ? `All gates passed in ${duration}ms.`
        : `${result.violations.length} violation(s): ${result.violations.join('; ')}`,
      data: {
        rdGates: result.rdPhase.gates.length,
        qaGates: result.qaPhase.gates.length,
        rdState: result.rdPhase.state,
        qaState: result.qaPhase.state,
        violations: result.violations,
        nextActions: result.nextActions
      }
    };
  } catch (error: unknown) {
    return {
      name: 'gate-verify-pipeline',
      description:
        'peaks workflow verify-pipeline (RD/QA gate checks against .peaks/_runtime/change/<sessionId>/)',
      status: 'fail',
      durationMs: Date.now() - start,
      detail: error instanceof Error ? error.message : 'verify-pipeline threw',
      data: {}
    };
  }
}

export async function runAuditRegression(projectRoot: string): Promise<SliceCheckStage> {
  const start = Date.now();
  try {
    const result = runRedLinesAudit({ projectRoot });
    const durationMs = Date.now() - start;
    const issues: string[] = [];
    if (result.audit.totalRedLines < AUDIT_MIN_RED_LINES) {
      issues.push(`totalRedLines ${result.audit.totalRedLines} < 60`);
    }
    const orphanFindings = result.audit.enforcerFindings.filter(
      (f) =>
        f.enforcerId === 'rl-audit-no-orphan-enforcer-001' ||
        f.enforcerId === 'rl-audit-no-orphan-catalog-001'
    );
    if (orphanFindings.length > 0) {
      issues.push(`${orphanFindings.length} orphan-enforcer / orphan-catalog finding(s)`);
    }
    if (issues.length > 0) {
      return {
        name: 'audit-regression',
        description: 'audit-regression: catalog integrity + runtime budget (L2.4 P2-b stage 6)',
        status: 'fail',
        durationMs,
        detail: issues.join('; ')
      };
    }
    return {
      name: 'audit-regression',
      description: 'audit-regression: catalog integrity + runtime budget (L2.4 P2-b stage 6)',
      status: 'pass',
      durationMs,
      detail: `catalog: ${result.audit.totalRedLines} entries (${result.audit.cliBacked} cli-backed, ${result.audit.proseOnly} prose-only); audit ran in ${durationMs}ms`
    };
  } catch (error: unknown) {
    return {
      name: 'audit-regression',
      description: 'audit-regression: catalog integrity + runtime budget (L2.4 P2-b stage 6)',
      status: 'fail',
      durationMs: Date.now() - start,
      detail: 'audit-regression failed: ' + (error instanceof Error ? error.message : String(error))
    };
  }
}

function skippedMockPlacement(detail: string, start: number): SliceCheckStage {
  return {
    name: 'mock-placement',
    description: MOCK_PLACEMENT_DESCRIPTION,
    status: 'skipped',
    durationMs: Date.now() - start,
    detail
  };
}

/** Read the changed `src/` / `skills/` text files that still exist on disk. */
function readChangedSources(
  projectRoot: string,
  changed: readonly string[]
): Array<{ filePath: string; content: string }> {
  return changed
    .filter((p) => p.startsWith('src/') || p.startsWith('skills/'))
    .filter(
      (p) => p.endsWith('.ts') || p.endsWith('.tsx') || p.endsWith('.js') || p.endsWith('.mjs')
    )
    .map((filePath) => {
      const abs = join(projectRoot, filePath);
      if (!existsSync(abs)) return null;
      const content = readFileSync(abs, 'utf-8');
      return { filePath, content };
    })
    .filter((f): f is { filePath: string; content: string } => f !== null);
}

export async function runMockPlacement(projectRoot: string): Promise<SliceCheckStage> {
  const start = Date.now();
  // List changed files via git. `--name-only` produces one path per line; we
  // filter to text files in scope and read each.
  const diffResult = runCommand(
    'git',
    ['diff', '--name-only', '--diff-filter=ACMR', 'HEAD'],
    projectRoot,
    GIT_DIFF_TIMEOUT_MS
  );
  if (diffResult.status !== 'pass') {
    return skippedMockPlacement(
      'git diff failed or returned no changed files; mock-placement scan skipped.',
      start
    );
  }
  const changed = diffResult.stdout
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (changed.length === 0) {
    return skippedMockPlacement(
      'no changed files in HEAD diff; mock-placement scan skipped.',
      start
    );
  }
  const files = readChangedSources(projectRoot, changed);
  const violations = findMockViolations(files);
  return {
    name: 'mock-placement',
    description: MOCK_PLACEMENT_DESCRIPTION,
    status: violations.length === 0 ? 'pass' : 'fail',
    durationMs: Date.now() - start,
    detail:
      violations.length === 0
        ? `Scanned ${files.length} changed file(s); no inline mock data found.`
        : `${violations.length} violation(s): ${violations.map((v) => `${v.filePath} (${v.snippet})`).join('; ')}`,
    data: {
      scannedFiles: files.length,
      violations: violations.map((v) => ({
        filePath: v.filePath,
        pattern: v.pattern,
        snippet: v.snippet
      }))
    }
  };
}
