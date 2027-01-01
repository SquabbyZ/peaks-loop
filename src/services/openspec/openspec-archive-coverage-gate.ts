/**
 * Coverage-evidence gate for `archiveOpenSpecChange`: declarative evidence,
 * capability mapping, summary discovery/freshness, and per-capability
 * coverage. Imported by `openspec-archive-service.ts`.
 */

import { join, resolve } from 'node:path';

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
  type OpenSpecArchiveOptions
} from './openspec-archive-types.js';

export interface CoverageGateState {
  coverage?: CoverageEvidence;
  coverageGateBypassed?: boolean;
  coverageMismatchBypassed?: boolean;
}

/**
 * Pre-cond 2 (Fix-6A + Fix-6B): Coverage Evidence gate.
 * Only enforce when the change declares at least one spec (otherwise there
 * are no requirements to gate on — backward-compat for design-only changes).
 */
export async function evaluateCoverageGate(input: {
  changeId: string;
  from: string;
  openspecRoot: string;
  options: OpenSpecArchiveOptions;
}): Promise<CoverageGateState> {
  if (input.options.apply !== true) return {};
  const proposalPath = join(input.from, 'proposal.md');
  if (!(await changeHasSpecs(input.from))) {
    // Spec-less change — surface coverage evidence for visibility, never fail.
    return { coverage: await parseCoverageEvidence(proposalPath) };
  }

  const declarative = await checkDeclarativeEvidence(input.changeId, proposalPath, input.options);
  const resolved = await discoverCoverageSummary(
    input.changeId,
    input.openspecRoot,
    input.options,
    declarative.evidence
  );
  const fresh = await checkSummaryFreshness(
    input.changeId,
    resolved.projectRoot,
    input.openspecRoot,
    {
      summary: resolved.summary,
      evidence: resolved.evidence
    }
  );
  const capability = await checkCapabilityCoverage(
    input.changeId,
    resolved.projectRoot,
    resolved.summary,
    { options: input.options, evidence: fresh }
  );
  return {
    coverage: capability.evidence,
    ...(declarative.gateBypassed ? { coverageGateBypassed: true } : {}),
    ...(capability.mismatchBypassed ? { coverageMismatchBypassed: true } : {})
  };
}

async function checkDeclarativeEvidence(
  changeId: string,
  proposalPath: string,
  options: OpenSpecArchiveOptions
): Promise<{ evidence: CoverageEvidence; gateBypassed: boolean }> {
  const { evidence, gateBypassed } = await checkCoverageEvidenceBlock(
    changeId,
    proposalPath,
    options
  );
  const withMapping = await checkCapabilityMappingBlock(changeId, proposalPath, evidence);
  return { evidence: withMapping, gateBypassed };
}

/** Fix-6A: parse the Coverage Evidence block (declarative half). */
async function checkCoverageEvidenceBlock(
  changeId: string,
  proposalPath: string,
  options: OpenSpecArchiveOptions
): Promise<{ evidence: CoverageEvidence; gateBypassed: boolean }> {
  const evidence = await parseCoverageEvidence(proposalPath);

  if (!evidence.present) {
    throw new OpenSpecArchiveError(
      'OPENSPEC_COVERAGE_GATE_FAILED',
      `Refusing to archive "${changeId}": proposal.md is missing a "## Coverage Evidence" block. ` +
        'Add a Coverage Evidence table listing every Requirement from specs/*/spec.md with status covered/partial/uncovered, ' +
        'or re-run with --force to bypass the gate.',
      { changeId, reason: 'no-coverage-evidence-block', coverage: evidence }
    );
  }
  const verdict = evaluateGate(evidence);
  if (!verdict.ok) {
    if (options.force === true) {
      return { evidence, gateBypassed: true };
    }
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
        coverage: evidence
      }
    );
  }
  return { evidence, gateBypassed: false };
}

/** Fix-6B: parse the Capability Mapping block. */
async function checkCapabilityMappingBlock(
  changeId: string,
  proposalPath: string,
  evidence: CoverageEvidence
): Promise<CoverageEvidence> {
  const mapping = await parseCapabilityMapping(proposalPath);
  const updated: CoverageEvidence = {
    ...evidence,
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
      { changeId, reason: 'no-capability-mapping-block', coverage: updated }
    );
  }
  return updated;
}

/** Discover and parse coverage-summary.json (Fix-6B AC1 + AC2). */
async function discoverCoverageSummary(
  changeId: string,
  openspecRoot: string,
  options: OpenSpecArchiveOptions,
  evidence: CoverageEvidence
): Promise<{ projectRoot: string; summary: CoverageSummary; evidence: CoverageEvidence }> {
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
        coverage: evidence
      }
    );
  }

  // Parse summary (AC2)
  let summary: CoverageSummary;
  try {
    summary = await readC8Summary(summaryPathResult.value);
  } catch (error) {
    throw new OpenSpecArchiveError(
      'OPENSPEC_COVERAGE_EVIDENCE_MISSING',
      `Refusing to archive "${changeId}": coverage-summary.json at ${summaryPathResult.value} is malformed (${(error as Error).message}). ` +
        'Re-generate coverage/coverage-summary.json, or pass --coverage-summary <path> to point at a valid summary.',
      { changeId, path: summaryPathResult.value, coverage: evidence }
    );
  }
  return { projectRoot, summary, evidence: { ...evidence, summaryPath: summary.path } };
}

/** Check summary freshness against the change files (Fix-6B AC2). */
async function checkSummaryFreshness(
  changeId: string,
  projectRoot: string,
  openspecRoot: string,
  { summary, evidence }: { summary: CoverageSummary; evidence: CoverageEvidence }
): Promise<CoverageEvidence> {
  const staleFiles = await findStaleChangeFiles({
    projectRoot,
    openspecRoot,
    changeId,
    summary
  });
  if (staleFiles.length > 0) {
    const staleEvidence: CoverageEvidence = {
      ...evidence,
      summaryStatus: 'stale',
      staleFiles
    };
    throw new OpenSpecArchiveError(
      'OPENSPEC_COVERAGE_EVIDENCE_STALE',
      `Refusing to archive "${changeId}": coverage-summary.json is older than ${staleFiles.length} change file(s). ` +
        'Re-generate coverage/coverage-summary.json to refresh, or re-run with --force to bypass.',
      { changeId, staleFiles, summaryPath: summary.path, coverage: staleEvidence }
    );
  }
  return {
    ...evidence,
    summaryStatus: 'fresh'
  };
}

/** Per-capability coverage check (Fix-6B AC4). */
async function checkCapabilityCoverage(
  changeId: string,
  projectRoot: string,
  summary: CoverageSummary,
  { options, evidence }: { options: OpenSpecArchiveOptions; evidence: CoverageEvidence }
): Promise<{ evidence: CoverageEvidence; mismatchBypassed: boolean }> {
  const validation = await validateCapabilityCoverage({
    projectRoot,
    summary,
    rows: evidence.capabilityRows
  });
  if (!validation.ok) {
    const mismatchEvidence: CoverageEvidence = {
      ...evidence,
      capabilityValidation: 'mismatch',
      mismatches: validation.mismatches
    };
    if (options.force === true) {
      return { evidence: mismatchEvidence, mismatchBypassed: true };
    }
    throw new OpenSpecArchiveError(
      'OPENSPEC_COVERAGE_EVIDENCE_MISMATCH',
      `Refusing to archive "${changeId}": ${validation.mismatches.length} capability row(s) claim "covered" in proposal.md but the coverage summary reports < 100% coverage. ` +
        'Re-generate coverage/coverage-summary.json after closing the gap, or re-run with --force to bypass.',
      {
        changeId,
        mismatches: validation.mismatches,
        coverage: mismatchEvidence
      }
    );
  }
  return {
    evidence: {
      ...evidence,
      capabilityValidation: 'ok'
    },
    mismatchBypassed: false
  };
}
