/**
 * The QA test-case check: parse, score five dimensions, write evidence + ledger.
 *
 * Every number is rule-computed. A missing input, missing required column,
 * unconfirmed lowered threshold or missing required peaks-mut evidence is a
 * not-run report, never a score.
 */

import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';

import { normalizePath } from '../../shared/path-utils.js';
import { hashValue } from './quality-canonical.js';
import { safeFileStem, writeEvidence } from './quality-evidence.js';
import { appendLedger, ledgerRecordFor } from './quality-ledger.js';
import { loadBuildManifest } from './quality-manifest.js';
import {
  TESTCASE_CONTROL_LOOP,
  testCaseDeductionFinding,
  testCaseSensitiveFinding
} from './quality-plain-language.js';
import { loadFrozenScope } from './quality-scope-io.js';
import { parseTestCaseInput, type TestCaseRecord } from './quality-testcases-input.js';
import { TESTCASE_DIMENSION_MINIMUM, scoreTestCases } from './quality-testcases-score.js';
import { loadMutEvidence } from './quality-testcases-mut.js';
import { findSensitiveData, redactSensitive } from './quality-testcases-sensitivity.js';
import { testcaseMarkdown } from './quality-testcases-markdown.js';
import type {
  TestCaseDeduction,
  TestCaseMutEvidence,
  TestCaseSummary
} from './quality-testcase-types.js';
import {
  QualityInputError,
  QUALITY_CHECK_VERSION,
  QUALITY_TOOL_VERSION,
  type QualityCheckReport,
  type QualityConfig,
  type QualityFinding,
  type QualityStage
} from './quality-types.js';

/* eslint-disable-next-line no-magic-numbers -- a short run id keeps evidence unique */
const RUN_ID_LENGTH = 8;
const MIN_THRESHOLD_WITH_CONFIRMATION = 85;

export type TestCaseCheckOptions = {
  readonly projectRoot: string;
  readonly config: QualityConfig;
  readonly releaseId: string;
  readonly stage: QualityStage;
  readonly inputPath: string;
  readonly now?: Date;
  readonly owner?: string;
};

type LedgerContext = {
  readonly scopeHash: string | null;
  readonly commit: string;
  readonly buildId: string;
};

function baseReport(options: TestCaseCheckOptions, startedAt: string): QualityCheckReport {
  return {
    checkId: 'testcases',
    version: QUALITY_CHECK_VERSION,
    kind: 'testcases',
    stage: options.stage,
    status: 'not-run',
    releaseId: options.releaseId,
    scopeHash: null,
    allowlistHash: null,
    findings: null,
    warnings: [],
    previewUrl: null,
    previewRoutes: null,
    httpStatus: null,
    domPath: null,
    style: null,
    testCases: null,
    measurements: null,
    design: null,
    evidencePath: null,
    evidenceHash: null,
    resultHash: null,
    reasonCode: null,
    scorecard: null,
    controlLoop: TESTCASE_CONTROL_LOOP,
    toolVersion: QUALITY_TOOL_VERSION,
    startedAt,
    finishedAt: startedAt
  };
}

function resolveInput(projectRoot: string, inputPath: string): { absolute: string; rel: string } {
  const absolute = resolve(projectRoot, inputPath);
  const rel = normalizePath(relative(projectRoot, absolute));
  if (rel.startsWith('..') || isAbsolute(rel)) {
    throw new QualityInputError(
      'QUALITY_TESTCASES_INPUT_OUTSIDE',
      `test-case input must stay under the project root: ${inputPath}`
    );
  }
  if (!existsSync(absolute)) {
    throw new QualityInputError(
      'QUALITY_TESTCASES_INPUT_MISSING',
      `test-case input not found: ${rel}`
    );
  }
  return { absolute, rel };
}

function assertThresholdConfirmed(config: QualityConfig): void {
  const { threshold, thresholdConfirmedBy, thresholdConfirmedAt } = config.testCases;
  if (threshold >= MIN_THRESHOLD_WITH_CONFIRMATION) return;
  if (thresholdConfirmedBy !== null && thresholdConfirmedAt !== null) return;
  throw new QualityInputError(
    'QUALITY_TESTCASES_THRESHOLD_UNCONFIRMED',
    `threshold ${threshold} is below ${MIN_THRESHOLD_WITH_CONFIRMATION} and has no confirmation record`
  );
}

function ledgerContext(options: TestCaseCheckOptions): LedgerContext {
  let scopeHash: string | null = null;
  let commit = '';
  try {
    const scope = loadFrozenScope(options.projectRoot, options.config);
    scopeHash = scope.scopeHash;
    commit = scope.headCommit;
  } catch (error) {
    if (!(error instanceof QualityInputError)) throw error;
  }
  let buildId = '';
  if (existsSync(join(options.projectRoot, options.config.buildManifestPath))) {
    const manifest = loadBuildManifest(
      options.projectRoot,
      options.config.buildManifestPath,
      'head'
    );
    buildId = manifest.buildId;
    if (commit.length === 0) commit = manifest.commit;
  }
  return { scopeHash, commit, buildId };
}

function safeDeductions(deductions: readonly TestCaseDeduction[]): TestCaseDeduction[] {
  return deductions.map((deduction) => ({
    caseId: redactSensitive(deduction.caseId),
    dimension: deduction.dimension,
    reason: redactSensitive(deduction.reason)
  }));
}

function summaryFor(input: {
  readonly records: readonly TestCaseRecord[];
  readonly threshold: number;
  readonly inputPath: string;
  readonly verdict: TestCaseSummary['verdict'];
  readonly deductions: readonly TestCaseDeduction[];
  readonly mut: TestCaseMutEvidence | null;
}): TestCaseSummary {
  return {
    cases: input.records.length,
    threshold: input.threshold,
    verdict: input.verdict,
    dimensionMinimum: TESTCASE_DIMENSION_MINIMUM,
    inputPath: input.inputPath,
    deductions: safeDeductions(input.deductions),
    mutEvidence: input.mut
  };
}

function finishReport(input: {
  readonly options: TestCaseCheckOptions;
  readonly report: QualityCheckReport;
  readonly context: LedgerContext;
}): QualityCheckReport {
  const { options, report, context } = input;
  const runId = randomUUID().replace(/-/g, '').slice(0, RUN_ID_LENGTH);
  const stem = `testcases-${safeFileStem(options.releaseId)}-${options.stage}-${runId}`;
  const finishedAt = (options.now ?? new Date()).toISOString();
  const withResult: QualityCheckReport = {
    ...report,
    scopeHash: context.scopeHash,
    resultHash: hashValue({
      status: report.status,
      findings: report.findings,
      scorecard: report.scorecard,
      testCases: report.testCases
    }),
    finishedAt
  };
  const evidence = writeEvidence(
    options.projectRoot,
    stem,
    withResult,
    testcaseMarkdown(withResult)
  );
  const finished: QualityCheckReport = {
    ...withResult,
    evidencePath: evidence.jsonPath,
    evidenceHash: evidence.jsonHash
  };
  appendLedger(
    options.projectRoot,
    ledgerRecordFor({
      report: finished,
      commit: context.commit,
      buildId: context.buildId,
      owner: options.owner ?? 'peaks-quality',
      evidencePath: evidence.jsonPath,
      evidenceHash: evidence.jsonHash
    })
  );
  return finished;
}

function notRunReport(
  options: TestCaseCheckOptions,
  error: QualityInputError,
  startedAt: string
): QualityCheckReport {
  const warning =
    error.code === 'QUALITY_TESTCASES_MUT_MISSING'
      ? `变异/弱断言证据未运行（按失败处理）: ${error.message}`
      : error.message;
  return {
    ...baseReport(options, startedAt),
    reasonCode: error.code,
    warnings: [warning]
  };
}

export function runTestCaseCheck(options: TestCaseCheckOptions): QualityCheckReport {
  const startedAt = (options.now ?? new Date()).toISOString();
  let context: LedgerContext = { scopeHash: null, commit: '', buildId: '' };
  try {
    assertThresholdConfirmed(options.config);
    context = ledgerContext(options);
    const input = resolveInput(options.projectRoot, options.inputPath);
    const records = parseTestCaseInput(input.rel, readFileSync(input.absolute, 'utf8'));
    const mut = loadMutEvidence(options.projectRoot, options.config);
    const score = scoreTestCases({
      records,
      threshold: options.config.testCases.threshold,
      mut
    });
    const sensitive = findSensitiveData(records);
    const deductions = safeDeductions(score.deductions);
    const verdict = sensitive.length > 0 ? 'reject' : score.verdict;
    const findings: QualityFinding[] = [
      ...deductions.map((deduction) => testCaseDeductionFinding(deduction)),
      ...sensitive.map((hit) => testCaseSensitiveFinding(hit.caseId, hit.kind))
    ];
    const report: QualityCheckReport = {
      ...baseReport(options, startedAt),
      status: sensitive.length > 0 ? 'fail' : verdict === 'pass' ? 'pass' : 'fail',
      findings,
      scorecard: { total: score.total, dimensions: score.dimensions },
      testCases: summaryFor({
        records,
        threshold: options.config.testCases.threshold,
        inputPath: input.rel,
        verdict,
        deductions,
        mut
      })
    };
    return finishReport({ options, report, context });
  } catch (error) {
    if (!(error instanceof QualityInputError)) throw error;
    if (error.code === 'QUALITY_LEDGER_TAMPERED') throw error;
    return finishReport({
      options,
      report: notRunReport(options, error, startedAt),
      context
    });
  }
}
