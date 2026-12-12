/**
 * Evidence, ledger and base report for the design-fidelity check.
 */

import { randomUUID } from 'node:crypto';

import { hashValue } from './quality-canonical.js';
import { safeFileStem, writeEvidence } from './quality-evidence.js';
import { appendLedger, ledgerRecordFor } from './quality-ledger.js';
import { DESIGN_CONTROL_LOOP } from './quality-plain-language.js';
import type { LedgerContext, MeasurementCheckOptions } from './quality-measurement-report.js';
import { designMarkdown } from './quality-design-markdown.js';
import {
  QUALITY_CHECK_VERSION,
  QUALITY_TOOL_VERSION,
  type QualityCheckReport
} from './quality-types.js';

/* eslint-disable-next-line no-magic-numbers -- a short run id keeps evidence unique */
const RUN_ID_LENGTH = 8;

export type DesignCheckOptions = MeasurementCheckOptions & {
  readonly expected: string;
  readonly actual: string;
  readonly url?: string;
};

export function baseDesignReport(
  options: DesignCheckOptions,
  startedAt: string
): QualityCheckReport {
  return {
    checkId: 'design',
    version: QUALITY_CHECK_VERSION,
    kind: 'design',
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
    controlLoop: DESIGN_CONTROL_LOOP,
    toolVersion: QUALITY_TOOL_VERSION,
    startedAt,
    finishedAt: startedAt
  };
}

function hashableDesign(design: QualityCheckReport['design']): unknown {
  if (design === null) return null;
  return { ...design, diffImagePath: '' };
}

export function finishReport(input: {
  readonly options: DesignCheckOptions;
  readonly report: QualityCheckReport;
  readonly context: LedgerContext;
}): QualityCheckReport {
  const { options, report, context } = input;
  const runId = randomUUID().replace(/-/g, '').slice(0, RUN_ID_LENGTH);
  const stem = `design-${safeFileStem(options.releaseId)}-${options.stage}-${runId}`;
  const finishedAt = (options.now ?? new Date()).toISOString();
  const withResult: QualityCheckReport = {
    ...report,
    scopeHash: context.scopeHash,
    resultHash: hashValue({
      status: report.status,
      findings: report.findings,
      scorecard: report.scorecard,
      design: hashableDesign(report.design)
    }),
    finishedAt
  };
  const evidence = writeEvidence(options.projectRoot, stem, withResult, designMarkdown(withResult));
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

export function notRun(input: {
  readonly options: DesignCheckOptions;
  readonly context: LedgerContext;
  readonly base: QualityCheckReport;
  readonly code: string;
  readonly message: string;
}): QualityCheckReport {
  return finishReport({
    options: input.options,
    context: input.context,
    report: { ...input.base, reasonCode: input.code, warnings: [input.message] }
  });
}
