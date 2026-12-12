/**
 * Shared evidence, ledger and result-hash plumbing for the slice-D checks.
 */

import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { hashValue, sha256Hex } from './quality-canonical.js';
import { safeFileStem, writeEvidence } from './quality-evidence.js';
import { appendLedger, ledgerRecordFor } from './quality-ledger.js';
import { loadBuildManifest } from './quality-manifest.js';
import { measurementMarkdown } from './quality-measurement-markdown.js';
import { loadFrozenScope } from './quality-scope-io.js';
import {
  QualityInputError,
  QUALITY_CHECK_VERSION,
  QUALITY_TOOL_VERSION,
  type ControlLoop,
  type QualityCheckKind,
  type QualityCheckReport,
  type QualityConfig,
  type QualityStage
} from './quality-types.js';

/* eslint-disable-next-line no-magic-numbers -- a short run id keeps evidence unique */
const RUN_ID_LENGTH = 8;

export type MeasurementCheckOptions = {
  readonly projectRoot: string;
  readonly config: QualityConfig;
  readonly releaseId: string;
  readonly stage: QualityStage;
  readonly now?: Date;
  readonly owner?: string;
};

export type LedgerContext = {
  readonly scopeHash: string | null;
  readonly commit: string;
  readonly buildId: string;
};

export function ledgerContext(projectRoot: string, config: QualityConfig): LedgerContext {
  let scopeHash: string | null = null;
  let commit = '';
  try {
    const scope = loadFrozenScope(projectRoot, config);
    scopeHash = scope.scopeHash;
    commit = scope.headCommit;
  } catch (error) {
    if (!(error instanceof QualityInputError)) throw error;
  }
  let buildId = '';
  if (existsSync(join(projectRoot, config.buildManifestPath))) {
    const manifest = loadBuildManifest(projectRoot, config.buildManifestPath, 'head');
    buildId = manifest.buildId;
    if (commit.length === 0) commit = manifest.commit;
  }
  return { scopeHash, commit, buildId };
}

/** A stable hash of the environment coordinates, never a secret. */
export function environmentHash(extra: string): string {
  return sha256Hex(
    `${process.platform}\n${process.arch}\n${process.version}\n${process.env['HOSTNAME'] ?? ''}\n${extra}`
  );
}

export function baseMeasurementReport(input: {
  readonly options: MeasurementCheckOptions;
  readonly kind: Exclude<QualityCheckKind, 'routes' | 'style' | 'testcases'>;
  readonly controlLoop: ControlLoop;
  readonly startedAt: string;
}): QualityCheckReport {
  const { options, kind, controlLoop, startedAt } = input;
  return {
    checkId: kind,
    version: QUALITY_CHECK_VERSION,
    kind,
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
    controlLoop,
    toolVersion: QUALITY_TOOL_VERSION,
    startedAt,
    finishedAt: startedAt
  };
}

function hashableMeasurements(measurements: QualityCheckReport['measurements']): unknown {
  if (measurements === null) return null;
  if (measurements.lighthouse === null) return measurements;
  return {
    ...measurements,
    lighthouse: { ...measurements.lighthouse, reportPaths: [] }
  };
}

export function finishMeasurementReport(input: {
  readonly options: MeasurementCheckOptions;
  readonly report: QualityCheckReport;
  readonly context: LedgerContext;
}): QualityCheckReport {
  const { options, report, context } = input;
  const runId = randomUUID().replace(/-/g, '').slice(0, RUN_ID_LENGTH);
  const stem = `${report.checkId}-${safeFileStem(options.releaseId)}-${options.stage}-${runId}`;
  const finishedAt = (options.now ?? new Date()).toISOString();
  const withResult: QualityCheckReport = {
    ...report,
    scopeHash: context.scopeHash,
    resultHash: hashValue({
      status: report.status,
      findings: report.findings,
      scorecard: report.scorecard,
      measurements: hashableMeasurements(report.measurements)
    }),
    finishedAt
  };
  const evidence = writeEvidence(
    options.projectRoot,
    stem,
    withResult,
    measurementMarkdown(withResult)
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
