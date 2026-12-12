/**
 * The style check report: scan, allowlist, evidence, ledger and Markdown.
 *
 * The check writes its own stage/run evidence file, so a later run never
 * invalidates an earlier ledger record. A parser refusal is a not-run report,
 * never a pass.
 */

import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { hashValue, sha256Hex } from './quality-canonical.js';
import { safeFileStem, writeEvidence } from './quality-evidence.js';
import { appendLedger, ledgerRecordFor } from './quality-ledger.js';
import { loadBuildManifest } from './quality-manifest.js';
import { STYLE_CONTROL_LOOP } from './quality-plain-language.js';
import { styleScorecard } from './quality-scorecard.js';
import {
  loadStyleAllowlist,
  styleFindingsForInvalidEntries,
  type StyleAllowlistEntry
} from './quality-style-allowlist.js';
import { scanStyles } from './quality-style-scan.js';
import { styleMarkdown } from './quality-style-report-markdown.js';
import { STYLE_TOKEN_RULES_VERSION } from './quality-style-rules.js';
import { loadFrozenScope } from './quality-scope-io.js';
import type { StyleAllowlistSummary } from './quality-style-types.js';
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

export type StyleCheckOptions = {
  readonly projectRoot: string;
  readonly config: QualityConfig;
  readonly releaseId: string;
  readonly stage: QualityStage;
  readonly now?: Date;
  readonly owner?: string;
};

type LedgerContext = {
  readonly scopeHash: string | null;
  readonly commit: string;
  readonly buildId: string;
};

export type StyleReportFinishInput = {
  readonly options: StyleCheckOptions;
  readonly report: QualityCheckReport;
  readonly allowlistHash: string | null;
  readonly context: LedgerContext;
};

function baseStyleReport(
  options: StyleCheckOptions,
  status: QualityCheckReport['status'],
  startedAt: string
): QualityCheckReport {
  return {
    checkId: 'style',
    version: QUALITY_CHECK_VERSION,
    kind: 'style',
    stage: options.stage,
    status,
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
    controlLoop: STYLE_CONTROL_LOOP,
    toolVersion: QUALITY_TOOL_VERSION,
    startedAt,
    finishedAt: startedAt
  };
}

function ledgerContext(options: StyleCheckOptions): LedgerContext {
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

function allowlistHashFor(options: StyleCheckOptions): string | null {
  const file = join(options.projectRoot, options.config.style.allowlistPath);
  return existsSync(file) ? sha256Hex(readFileSync(file, 'utf8')) : null;
}

function validAllowlistSummary(entries: readonly StyleAllowlistEntry[]): StyleAllowlistSummary[] {
  return entries.flatMap((entry) =>
    entry.selector === null
      ? []
      : [
          {
            file: entry.file,
            selector: entry.selector,
            property: entry.property,
            value: entry.value,
            owner: entry.owner,
            reason: entry.reason,
            expiresAt: entry.expiresAt
          }
        ]
  );
}

export function finishStyleReport(input: StyleReportFinishInput): QualityCheckReport {
  const { options, report, allowlistHash, context } = input;
  const runId = randomUUID().replace(/-/g, '').slice(0, RUN_ID_LENGTH);
  const stem = `style-${safeFileStem(options.releaseId)}-${options.stage}-${runId}`;
  const finishedAt = (options.now ?? new Date()).toISOString();
  const withResult: QualityCheckReport = {
    ...report,
    scopeHash: context.scopeHash,
    allowlistHash,
    scorecard: styleScorecard({ status: report.status, findings: report.findings }),
    resultHash: hashValue({
      status: report.status,
      findings: report.findings,
      scannedFiles: report.style?.scannedFiles ?? 0,
      tokenRulesVersion: report.style?.tokenRulesVersion ?? null,
      allowlistEntries: report.style?.validAllowlistEntries ?? null,
      allowlistHash
    }),
    finishedAt
  };
  const evidence = writeEvidence(options.projectRoot, stem, withResult, styleMarkdown(withResult));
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

/** Run the style check. Refusals become a not-run report, not a thrown tool error. */
export async function runStyleCheck(options: StyleCheckOptions): Promise<QualityCheckReport> {
  const startedAt = (options.now ?? new Date()).toISOString();
  let context: LedgerContext = { scopeHash: null, commit: '', buildId: '' };
  let allowlistHash: string | null = null;
  try {
    context = ledgerContext(options);
    allowlistHash = allowlistHashFor(options);
    const allowlist = loadStyleAllowlist(options.projectRoot, options.config.style.allowlistPath);
    const scan = scanStyles({
      projectRoot: options.projectRoot,
      config: options.config,
      allowlist,
      now: options.now ?? new Date()
    });
    const invalidFindings = styleFindingsForInvalidEntries(allowlist, scan.invalid);
    const findings: QualityFinding[] = [...scan.findings, ...invalidFindings];
    const validAllowlistEntries = validAllowlistSummary(scan.valid);
    const report: QualityCheckReport = {
      ...baseStyleReport(options, findings.length === 0 ? 'pass' : 'fail', startedAt),
      style: {
        scannedFiles: scan.scannedFiles,
        tokenRulesVersion: STYLE_TOKEN_RULES_VERSION,
        allowlistFile: allowlist.file,
        validAllowlistEntries
      },
      findings
    };
    return finishStyleReport({ options, report, allowlistHash, context });
  } catch (error) {
    if (!(error instanceof QualityInputError)) throw error;
    if (error.code === 'QUALITY_LEDGER_TAMPERED') throw error;
    return finishStyleReport({
      options,
      report: {
        ...baseStyleReport(options, 'not-run', startedAt),
        reasonCode: error.code,
        warnings: [error.message]
      },
      allowlistHash,
      context
    });
  }
}
