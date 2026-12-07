/**
 * `src/services/skill/resume-detector-terminal.ts`
 *
 * Terminal-gate classification for the resume detector: QA verdict-issued, RD
 * qa-handoff and PRD handed-off, each with its file-presence overrides. Split
 * out of `resume-detector.ts` in the size-debt batch: the check order, missing
 * artifact paths and warning strings are unchanged.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { artifactExistsByRequestId } from '../artifacts/prerequisite-path-resolver.js';
import { ridOf } from './resume-detector-helpers.js';
import { inFlightResult, resumeResult } from './resume-detector-result.js';
import type { RequestState, ResumeClassification } from './resume-detector-types.js';

export type TerminalContext = {
  primaryPrd: RequestState | null;
  primaryRd: RequestState | null;
  primaryQa: RequestState | null;
  usedLegacyPath: boolean;
  abandonedCount: number;
};

/**
 * QA verdict-issued → deepest gate is D. If the test-report is
 * missing the state is inconsistent; fall back to qa-execution.
 */
function classifyQaTerminal(sessionDir: string, ctx: TerminalContext): ResumeClassification | null {
  if (ctx.primaryQa === null || ctx.primaryQa.state !== 'verdict-issued') return null;
  const rid = ridOf(ctx.primaryQa.filename);
  const reportRelative = `qa/test-reports/${rid}.md`;
  if (!artifactExistsByRequestId(sessionDir, 'qa/test-reports', rid)) {
    return resumeResult({
      point: 'qa-execution',
      missingArtifacts: [reportRelative],
      warnings: [
        'inconsistent: qa verdict-issued but no qa/test-reports/<rid>.md; CLI gate should have blocked the transition'
      ],
      abandonedCount: ctx.abandonedCount,
      usedLegacyPath: ctx.usedLegacyPath
    });
  }
  return resumeResult({
    point: 'txt-handoff',
    missingArtifacts: ['txt/handoff.md'],
    warnings: [],
    abandonedCount: ctx.abandonedCount,
    usedLegacyPath: ctx.usedLegacyPath
  });
}

/**
 * RD qa-handoff → deepest gate is C. If the review artifacts are
 * missing the state is inconsistent; fall back to rd-review-fanout.
 */
function classifyRdTerminal(sessionDir: string, ctx: TerminalContext): ResumeClassification | null {
  if (ctx.primaryRd === null || ctx.primaryRd.state !== 'qa-handoff') return null;
  // the pre-rid names behind it, in the same order the transition gate
  // resolves: an inconsistent-looking slice here means the fan-out never ran.
  const rid = ridOf(ctx.primaryRd.filename);
  const missing: string[] = [];
  const codeReviewRelative = `rd/code-review-${rid}.md`;
  const securityRelative = `audit/security-${rid}.md`;
  const codeReviewCandidates = [codeReviewRelative, 'rd/code-review.md'];
  const securityCandidates = [
    securityRelative,
    'audit/security.md',
    `rd/security-review-${rid}.md`,
    'rd/security-review.md'
  ];
  if (!codeReviewCandidates.some((rel) => existsSync(join(sessionDir, rel)))) {
    missing.push(codeReviewRelative);
  }
  if (!securityCandidates.some((rel) => existsSync(join(sessionDir, rel)))) {
    missing.push(securityRelative);
  }
  if (missing.length > 0) {
    return resumeResult({
      point: 'rd-review-fanout',
      missingArtifacts: missing,
      warnings: [
        'inconsistent: rd qa-handoff but review artifacts missing; CLI gate should have blocked the transition'
      ],
      abandonedCount: ctx.abandonedCount,
      usedLegacyPath: ctx.usedLegacyPath
    });
  }
  return resumeResult({
    point: 'qa-validation',
    missingArtifacts: ctx.primaryQa === null ? [`qa/test-cases/${rid}.md`] : [],
    warnings: [],
    abandonedCount: ctx.abandonedCount,
    usedLegacyPath: ctx.usedLegacyPath
  });
}

/**
 * PRD handed-off → deepest gate is B. Walk "Other resume triggers"
 * in priority order: tech-doc > qa/test-cases > in-flight (swarm
 * converged, RD impl not yet started).
 */
function classifyPrdTerminal(
  sessionDir: string,
  ctx: TerminalContext
): ResumeClassification | null {
  if (ctx.primaryPrd === null || ctx.primaryPrd.state !== 'handed-off') return null;
  const missing: string[] = [];
  if (!existsSync(join(sessionDir, 'rd', 'tech-doc.md'))) {
    missing.push('rd/tech-doc.md');
  }
  // QA test-cases path: use the RD rid if present, else fall back
  // to the PRD rid. The rid is shared across roles.
  const qaCasesSource = ctx.primaryRd ?? ctx.primaryPrd;
  if (qaCasesSource !== null) {
    const qaCasesRid = ridOf(qaCasesSource.filename);
    if (!artifactExistsByRequestId(sessionDir, 'qa/test-cases', qaCasesRid)) {
      missing.push(`qa/test-cases/${qaCasesRid}.md`);
    }
  }
  if (missing.includes('rd/tech-doc.md')) {
    return resumeResult({
      point: 'rd-planning',
      missingArtifacts: missing,
      warnings: [],
      abandonedCount: ctx.abandonedCount,
      usedLegacyPath: ctx.usedLegacyPath
    });
  }
  if (missing.some((m) => m.startsWith('qa/test-cases/'))) {
    return resumeResult({
      point: 'qa-test-cases',
      missingArtifacts: missing,
      warnings: [],
      abandonedCount: ctx.abandonedCount,
      usedLegacyPath: ctx.usedLegacyPath
    });
  }
  // All post-PRD artifacts present. Either the RD is mid-impl
  // (handled upstream in Phase 3) or the swarm converged but the
  // implementation has not yet started. Report the latter as
  // in-flight:spec-locked so the user can confirm.
  return inFlightResult('spec-locked', ctx.abandonedCount, ctx.usedLegacyPath);
}

/** First matching terminal gate wins, preserving the QA → RD → PRD order. */
export function classifyTerminalGates(
  sessionDir: string,
  ctx: TerminalContext
): ResumeClassification | null {
  return (
    classifyQaTerminal(sessionDir, ctx) ??
    classifyRdTerminal(sessionDir, ctx) ??
    classifyPrdTerminal(sessionDir, ctx)
  );
}
