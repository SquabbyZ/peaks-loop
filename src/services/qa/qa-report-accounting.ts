/**
 * Deterministic QA report accounting (`peaks qa report-audit`).
 *
 * Re-reads every `## Test Case: TC-xx` block in
 * `.peaks/_runtime/<sessionId>/qa/test-cases/<rid>.md`, recomputes the status
 * counts, compares them with the `## QA accounting` block in
 * `.peaks/_runtime/<sessionId>/qa/test-reports/<rid>.md`, and returns a
 * four-state conclusion. Never calls an LLM, the network or a test runner.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  hasResidualRisksSection,
  parseAccountingBlock,
  parseTestCases,
  QA_COUNT_KEYS,
  type QaAccountingCounts,
  type QaCountKey,
  type QaDeclaredCounts
} from './qa-report-accounting-parse.js';
import {
  assertSafeQaAuditTarget,
  assertSingleSegment,
  isSafeQaTarget
} from './qa-report-path-safety.js';

export {
  hasResidualRisksSection,
  parseAccountingBlock,
  parseTestCases,
  QA_CASE_STATUSES,
  QA_COUNT_KEYS
} from './qa-report-accounting-parse.js';
export { QaReportPathError } from './qa-report-path-safety.js';
export type {
  ParsedTestCase,
  ParseTestCasesResult,
  QaAccountingCounts,
  QaCaseStatus,
  QaCountKey,
  QaDeclaredCounts
} from './qa-report-accounting-parse.js';

export type QaReportConclusion = 'go' | 'go-with-risk' | 'no-go' | 'pending';

export interface QaReportMismatch {
  readonly key: QaCountKey;
  readonly declared: number;
  readonly recomputed: number;
}

export interface QaReportEvidence {
  readonly testCasesPath: string;
  readonly testReportPath: string;
  readonly testCasesRead: boolean;
  readonly testReportRead: boolean;
  readonly residualRisksRecorded: boolean;
}

export interface QaReportAuditResult {
  readonly rid: string;
  readonly conclusion: QaReportConclusion;
  readonly recomputed: QaAccountingCounts;
  readonly declared: QaDeclaredCounts;
  readonly mismatches: readonly QaReportMismatch[];
  readonly gateFailures: readonly string[];
  readonly evidence: QaReportEvidence;
}

export interface EvaluateQaReportInput {
  readonly rid: string;
  readonly testCasesText: string | null;
  readonly testReportText: string | null;
  readonly testCasesPath: string;
  readonly testReportPath: string;
  readonly pathFailures?: readonly string[];
}

function emptyCounts(): QaAccountingCounts {
  return { total: 0, pass: 0, fail: 0, blocked: 0, skipped: 0, pending: 0 };
}

function emptyDeclared(): QaDeclaredCounts {
  return { total: null, pass: null, fail: null, blocked: null, skipped: null, pending: null };
}

function recomputeCases(text: string, gateFailures: string[]): QaAccountingCounts {
  const recomputed = emptyCounts();
  const parsed = parseTestCases(text);
  gateFailures.push(...parsed.gateFailures);
  recomputed.total = parsed.cases.length;
  if (parsed.cases.length === 0) gateFailures.push('no-test-cases');
  for (const item of parsed.cases) {
    if (item.status !== null) recomputed[item.status] += 1;
    if (item.status === 'pass' && item.evidence.trim().length === 0) {
      gateFailures.push(`pass-without-evidence:${item.id}`);
    }
  }
  if (recomputed.pending > 0) gateFailures.push(`pending-cases:${recomputed.pending}`);
  return recomputed;
}

function inspectReport(
  reportText: string,
  gateFailures: string[]
): { declared: QaDeclaredCounts; residualRisksRecorded: boolean } {
  const accounting = parseAccountingBlock(reportText);
  gateFailures.push(...accounting.gateFailures);
  return {
    declared: accounting.declared,
    residualRisksRecorded: hasResidualRisksSection(reportText)
  };
}

function collectMismatches(
  recomputed: QaAccountingCounts,
  declared: QaDeclaredCounts
): QaReportMismatch[] {
  const mismatches: QaReportMismatch[] = [];
  for (const key of QA_COUNT_KEYS) {
    const value = declared[key];
    if (value !== null && value !== recomputed[key]) {
      mismatches.push({ key, declared: value, recomputed: recomputed[key] });
    }
  }
  return mismatches;
}

function decideConclusion(
  recomputed: QaAccountingCounts,
  mismatchCount: number,
  gateFailureCount: number,
  residualRisksRecorded: boolean
): QaReportConclusion {
  if (recomputed.fail > 0 || recomputed.blocked > 0 || mismatchCount > 0) return 'no-go';
  if (gateFailureCount > 0) return 'pending';
  if (recomputed.skipped > 0 || residualRisksRecorded) return 'go-with-risk';
  return 'go';
}

/** Pure evaluation over the two markdown bodies (null = unreadable). */
export function evaluateQaReport(input: EvaluateQaReportInput): QaReportAuditResult {
  const gateFailures: string[] = [...(input.pathFailures ?? [])];
  let recomputed = emptyCounts();
  let declared = emptyDeclared();
  let residualRisksRecorded = false;
  const testCasesRead = input.testCasesText !== null;
  const testReportRead = input.testReportText !== null;

  if (testCasesRead) {
    recomputed = recomputeCases(input.testCasesText ?? '', gateFailures);
  } else {
    gateFailures.push('test-cases-unreadable');
  }
  if (testReportRead) {
    const report = inspectReport(input.testReportText ?? '', gateFailures);
    declared = report.declared;
    residualRisksRecorded = report.residualRisksRecorded;
  } else {
    gateFailures.push('test-report-unreadable');
  }
  const mismatches = testCasesRead ? collectMismatches(recomputed, declared) : [];
  const conclusion = decideConclusion(
    recomputed,
    mismatches.length,
    gateFailures.length,
    residualRisksRecorded
  );

  return {
    rid: input.rid,
    conclusion,
    recomputed,
    declared,
    mismatches,
    gateFailures,
    evidence: {
      testCasesPath: input.testCasesPath,
      testReportPath: input.testReportPath,
      testCasesRead,
      testReportRead,
      residualRisksRecorded
    }
  };
}

export interface AuditQaReportOptions {
  readonly projectRoot: string;
  readonly sessionId: string;
  readonly rid: string;
}

function relativeQaPaths(
  sessionId: string,
  rid: string
): {
  testCasesRel: string;
  testReportRel: string;
  auditRel: string;
} {
  const base = `.peaks/_runtime/${sessionId}/qa`;
  return {
    testCasesRel: `${base}/test-cases/${rid}.md`,
    testReportRel: `${base}/test-reports/${rid}.md`,
    auditRel: `${base}/report-audit-${rid}.json`
  };
}

function readText(path: string): { readable: boolean; text: string } {
  try {
    return { readable: true, text: readFileSync(path, 'utf8') };
  } catch {
    return { readable: false, text: '' };
  }
}

/** Validated absolute output path for the optional audit JSON. */
export function qaReportAuditPath(projectRoot: string, sessionId: string, rid: string): string {
  return assertSafeQaAuditTarget(projectRoot, sessionId, rid);
}

function markUnsafe(failure: string, failures: string[]): { readable: boolean; text: string } {
  failures.push(failure);
  return { readable: false, text: '' };
}

/** Read the two artifacts under the session runtime and evaluate them. */
export function auditQaReport(options: AuditQaReportOptions): QaReportAuditResult {
  const { projectRoot, sessionId, rid } = options;
  assertSingleSegment(sessionId, 'session id');
  assertSingleSegment(rid, 'rid');
  const rel = relativeQaPaths(sessionId, rid);
  const testCasesAbs = join(projectRoot, ...rel.testCasesRel.split('/'));
  const testReportAbs = join(projectRoot, ...rel.testReportRel.split('/'));
  const pathFailures: string[] = [];
  const testCases = isSafeQaTarget(projectRoot, sessionId, testCasesAbs)
    ? readText(testCasesAbs)
    : markUnsafe('test-cases-path-escape', pathFailures);
  const testReport = isSafeQaTarget(projectRoot, sessionId, testReportAbs)
    ? readText(testReportAbs)
    : markUnsafe('test-report-path-escape', pathFailures);
  return evaluateQaReport({
    rid,
    testCasesText: testCases.readable ? testCases.text : null,
    testReportText: testReport.readable ? testReport.text : null,
    testCasesPath: rel.testCasesRel,
    testReportPath: rel.testReportRel,
    pathFailures
  });
}
