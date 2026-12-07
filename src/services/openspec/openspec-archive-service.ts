import { mkdir, rename } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { isDirectory } from 'peaks-loop-shared/fs';

import { validateChangeId } from './artifact-boundary.js';
import {
  findStaleChangeFiles,
  parseCapabilityMapping,
  readC8Summary,
  resolveCoverageSummaryPath,
  validateCapabilityCoverage,
  type CoverageSummary
} from './coverage-evidence-reader.js';
import {
  changeHasSpecs,
  evaluateGate,
  parseCoverageEvidence
} from './openspec-archive-evidence.js';
import {
  OpenSpecArchiveError,
  type CoverageEvidence,
  type OpenSpecArchiveOptions,
  type OpenSpecArchiveResult
} from './openspec-archive-types.js';

export type {
  CoverageEvidence,
  CoverageRequirementRow,
  OpenSpecArchiveOptions,
  OpenSpecArchiveResult
} from './openspec-archive-types.js';
export { OpenSpecArchiveError } from './openspec-archive-types.js';
export { parseCoverageEvidence } from './openspec-archive-evidence.js';

function defaultOpenSpecRoot(): string {
  return join(process.cwd(), 'openspec');
}

export async function archiveOpenSpecChange(
  changeId: string,
  options: OpenSpecArchiveOptions = {}
): Promise<OpenSpecArchiveResult | null> {
  const changeIdResult = validateChangeId(changeId);
  if (!changeIdResult.ok) {
    throw new Error(`changeId ${changeId} does not match [A-Za-z0-9][A-Za-z0-9._-]*`);
  }

  const openspecRoot = options.openspecRoot ?? defaultOpenSpecRoot();
  const archiveDir = options.archiveDirName ?? 'archive';
  const from = join(openspecRoot, 'changes', changeId);
  const to = join(openspecRoot, 'changes', archiveDir, changeId);

  if (!(await isDirectory(from))) {
    return null;
  }

  // Pre-cond 2 (Fix-6A + Fix-6B): Coverage Evidence gate.
  // Only enforce when the change declares at least one spec (otherwise there
  // are no requirements to gate on — backward-compat for design-only changes).
  let coverage: CoverageEvidence | undefined;
  let coverageGateBypassed: boolean | undefined;
  let coverageMismatchBypassed: boolean | undefined;

  if (options.apply === true && (await changeHasSpecs(from))) {
    const proposalPath = join(from, 'proposal.md');

    // --- Fix-6A: parse Coverage Evidence block (declarative half) ---
    const evidence = await parseCoverageEvidence(proposalPath);
    coverage = evidence;

    if (!evidence.present) {
      throw new OpenSpecArchiveError(
        'OPENSPEC_COVERAGE_GATE_FAILED',
        `Refusing to archive "${changeId}": proposal.md is missing a "## Coverage Evidence" block. ` +
          'Add a Coverage Evidence table listing every Requirement from specs/*/spec.md with status covered/partial/uncovered, ' +
          'or re-run with --force to bypass the gate.',
        { changeId, reason: 'no-coverage-evidence-block', coverage }
      );
    }
    const verdict = evaluateGate(evidence);
    if (!verdict.ok) {
      if (options.force === true) {
        coverageGateBypassed = true;
      } else {
        throw new OpenSpecArchiveError(
          'OPENSPEC_COVERAGE_GATE_PARTIAL',
          `Refusing to archive "${changeId}": ${verdict.failing.length} requirement(s) not fully covered. ` +
            'Re-run with --force to bypass the gate, or update the Coverage Evidence table to mark each requirement as covered.',
          {
            changeId,
            reason: verdict.reason,
            failing: verdict.failing.map((r) => ({
              capability: r.capability,
              requirement: r.requirement,
              status: r.status,
              testAnchor: r.testAnchor,
              line: r.line
            })),
            coverage
          }
        );
      }
    }

    // --- Fix-6B: parse Capability Mapping block + validate against the summary ---
    const mapping = await parseCapabilityMapping(proposalPath);
    coverage = {
      ...coverage,
      capabilityRows: mapping.rows
    };

    if (mapping.rows.length === 0) {
      // No mapping → cannot enforce per-capability. Refuse with the same
      // gate-failed code but a distinct reason in detail (Fix-6B AC3).
      throw new OpenSpecArchiveError(
        'OPENSPEC_COVERAGE_GATE_FAILED',
        `Refusing to archive "${changeId}": proposal.md is missing a "## Capability Mapping" block. ` +
          'Add a Capability Mapping table listing each declared capability alongside its source file or subtree, ' +
          'or re-run with --force to bypass the gate.',
        { changeId, reason: 'no-capability-mapping-block', coverage }
      );
    }

    // Discover coverage-summary.json
    const projectRoot = resolve(openspecRoot, '..');
    const summaryPathResult = await resolveCoverageSummaryPath({
      projectRoot,
      ...(options.coverageSummaryPath !== undefined
        ? { explicitPath: options.coverageSummaryPath }
        : {})
    });
    if (!summaryPathResult.ok) {
      // AC1: missing or not-readable
      const triedPaths =
        summaryPathResult.error.code === 'missing'
          ? summaryPathResult.error.triedPaths
          : [summaryPathResult.error.path];
      throw new OpenSpecArchiveError(
        'OPENSPEC_COVERAGE_EVIDENCE_MISSING',
        `Refusing to archive "${changeId}": no coverage-summary.json found at any of: ${triedPaths.join(', ')}. ` +
          'Generate coverage/coverage-summary.json with the project coverage run (`.husky/coverage-ratchet.mjs` here), ' +
          'or pass --coverage-summary <path> to point at an existing summary, ' +
          'or re-run with --force to bypass.',
        {
          changeId,
          triedPaths,
          coverage
        }
      );
    }

    // Parse summary + check freshness (AC2)
    let summary: CoverageSummary;
    try {
      summary = await readC8Summary(summaryPathResult.value);
    } catch (error) {
      throw new OpenSpecArchiveError(
        'OPENSPEC_COVERAGE_EVIDENCE_MISSING',
        `Refusing to archive "${changeId}": coverage-summary.json at ${summaryPathResult.value} is malformed (${(error as Error).message}). ` +
          'Re-generate coverage/coverage-summary.json, or pass --coverage-summary <path> to point at a valid summary.',
        { changeId, path: summaryPathResult.value, coverage }
      );
    }
    coverage = {
      ...coverage,
      summaryPath: summary.path
    };

    const staleFiles = await findStaleChangeFiles({
      projectRoot,
      openspecRoot,
      changeId,
      summary
    });
    if (staleFiles.length > 0) {
      coverage = {
        ...coverage,
        summaryStatus: 'stale',
        staleFiles
      };
      throw new OpenSpecArchiveError(
        'OPENSPEC_COVERAGE_EVIDENCE_STALE',
        `Refusing to archive "${changeId}": coverage-summary.json is older than ${staleFiles.length} change file(s). ` +
          'Re-generate coverage/coverage-summary.json to refresh, or re-run with --force to bypass.',
        { changeId, staleFiles, summaryPath: summary.path, coverage }
      );
    }
    coverage = {
      ...coverage,
      summaryStatus: 'fresh'
    };

    // Per-capability coverage check (AC4)
    const validation = await validateCapabilityCoverage({
      projectRoot,
      summary,
      rows: mapping.rows
    });
    if (!validation.ok) {
      coverage = {
        ...coverage,
        capabilityValidation: 'mismatch',
        mismatches: validation.mismatches
      };
      if (options.force === true) {
        coverageMismatchBypassed = true;
      } else {
        throw new OpenSpecArchiveError(
          'OPENSPEC_COVERAGE_EVIDENCE_MISMATCH',
          `Refusing to archive "${changeId}": ${validation.mismatches.length} capability row(s) claim "covered" in proposal.md but the coverage summary reports < 100% coverage. ` +
            'Re-generate coverage/coverage-summary.json after closing the gap, or re-run with --force to bypass.',
          {
            changeId,
            mismatches: validation.mismatches,
            coverage
          }
        );
      }
    } else {
      coverage = {
        ...coverage,
        capabilityValidation: 'ok'
      };
    }
  } else if (options.apply === true) {
    // Spec-less change — surface coverage evidence for visibility, never fail.
    const proposalPath = join(from, 'proposal.md');
    coverage = await parseCoverageEvidence(proposalPath);
  }

  if (options.apply !== true) {
    return {
      changeId,
      from,
      to,
      applied: false,
      ...(coverage !== undefined ? { coverage } : {})
    };
  }

  if (await isDirectory(to)) {
    throw new Error(`Refusing to archive: target already exists at ${to}`);
  }

  await mkdir(dirname(to), { recursive: true });
  await rename(from, to);

  return {
    changeId,
    from,
    to,
    applied: true,
    ...(coverage !== undefined ? { coverage } : {}),
    ...(coverageGateBypassed === true ? { coverageGateBypassed: true } : {}),
    ...(coverageMismatchBypassed === true ? { coverageMismatchBypassed: true } : {})
  };
}
