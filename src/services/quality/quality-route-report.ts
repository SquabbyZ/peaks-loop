/**
 * Report assembly for the routes check: the base report, the human Markdown
 * summary and the evidence/ledger write. The verdict logic stays in
 * `quality-route-check.ts`; this module only records it.
 */

import { randomUUID } from 'node:crypto';
import { join } from 'node:path';

import { hashValue } from './quality-canonical.js';
import { qualityDir, safeFileStem, toProjectRelative, writeEvidence } from './quality-evidence.js';
import { appendLedger, ledgerRecordFor } from './quality-ledger.js';
import { ROUTE_CONTROL_LOOP } from './quality-plain-language.js';
import { routeScorecard } from './quality-scorecard.js';
import {
  QUALITY_CHECK_VERSION,
  QUALITY_ROUTE_CHECK_ID,
  QUALITY_TOOL_VERSION,
  type QualityCheckReport,
  type QualityConfig,
  type QualityStage,
  type Scorecard
} from './quality-types.js';

export type RouteCheckOptions = {
  readonly projectRoot: string;
  readonly config: QualityConfig;
  readonly releaseId: string;
  readonly stage: QualityStage;
  readonly previewUrl?: string | undefined;
  readonly now?: Date;
  readonly fetchImpl?: typeof fetch;
  readonly owner?: string;
};

export type RouteReportFinishInput = {
  readonly options: RouteCheckOptions;
  readonly report: QualityCheckReport;
  readonly commit: string;
  readonly buildId: string;
  readonly productionCount: number;
};

/* eslint-disable-next-line no-magic-numbers -- a short run id keeps evidence files unique */
const RUN_ID_LENGTH = 8;

export function baseRouteReport(
  options: RouteCheckOptions,
  status: QualityCheckReport['status'],
  startedAt: string
): QualityCheckReport {
  return {
    checkId: QUALITY_ROUTE_CHECK_ID,
    version: QUALITY_CHECK_VERSION,
    kind: 'routes',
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
    controlLoop: ROUTE_CONTROL_LOOP,
    toolVersion: QUALITY_TOOL_VERSION,
    startedAt,
    finishedAt: startedAt
  };
}

function scorecardLines(scorecard: Scorecard | null): string[] {
  if (scorecard === null) return [];
  const lines = ['## Scorecard', ''];
  for (const dimension of scorecard.dimensions) {
    lines.push(
      `- ${dimension.dimension}: ${dimension.score}/100 × ${dimension.weight} — ${dimension.evidence}`
    );
  }
  lines.push('', `**Total:** ${scorecard.total}/100`, '');
  return lines;
}

function findingLines(report: QualityCheckReport): string[] {
  const lines = ['## Findings', ''];
  if (report.findings === null) {
    lines.push('未运行（按失败处理）。发布门会阻断这条发布。', '');
    return lines;
  }
  if (report.findings.length === 0) {
    lines.push('0 findings，已运行检查 1 项。', '');
    return lines;
  }
  for (const finding of report.findings) {
    const where =
      finding.sourceFile === null ? '' : ` (${finding.sourceFile}:${finding.line ?? '?'})`;
    lines.push(`- ${finding.ruleId} ${finding.route ?? ''}${where} — ${finding.message}`);
    lines.push(
      `  发生了什么：${finding.plainLanguage.what} 为什么重要：${finding.plainLanguage.why} 怎么处理：${finding.plainLanguage.how}`
    );
  }
  lines.push('');
  return lines;
}

function controlLoopLines(report: QualityCheckReport): string[] {
  return [
    '## Control loop',
    '',
    `- 反馈来自哪里：${report.controlLoop.feedbackSource}`,
    `- 结果会不会漂移（稳定性）：${report.controlLoop.stability}`,
    `- 内部状态可不可观察：${report.controlLoop.observability}`,
    `- 给定输入能不能达到目标（可控性）：${report.controlLoop.controllability}`,
    ''
  ];
}

function markdownFor(report: QualityCheckReport): string {
  const lines = [
    `# Quality route check — ${report.releaseId} (${report.stage})`,
    '',
    `**Verdict:** ${report.status}`,
    `**Check:** ${report.checkId} v${report.version}`,
    `**Scope hash:** ${report.scopeHash ?? '—'}`,
    `**Allowlist hash:** ${report.allowlistHash ?? '—'}`,
    `**Findings:** ${report.findings?.length ?? 0}`,
    '',
    ...(report.reasonCode === null ? [] : [`**Not-run reason:** ${report.reasonCode}`, '']),
    ...scorecardLines(report.scorecard),
    ...findingLines(report),
    ...(report.previewUrl === null
      ? []
      : [`**Preview:** ${report.previewUrl} (HTTP ${report.httpStatus ?? '—'})`, '']),
    ...(report.domPath === null ? [] : [`**DOM evidence:** ${report.domPath}`, '']),
    ...controlLoopLines(report),
    '## Next step',
    '',
    report.status === 'pass'
      ? 'No action needed; the frozen scope and the observed routes agree.'
      : 'Give the page a requirement or bug ticket, mark that ticket accepted/verified, or remove the page from the build. Then re-run the check.'
  ];
  return `${lines.join('\n')}\n`;
}

function evidenceStem(options: RouteCheckOptions): string {
  const runId = randomUUID().replace(/-/g, '').slice(0, RUN_ID_LENGTH);
  return `routes-${safeFileStem(options.releaseId)}-${options.stage}-${runId}`;
}

function appendRouteLedger(input: {
  readonly options: RouteCheckOptions;
  readonly report: QualityCheckReport;
  readonly commit: string;
  readonly buildId: string;
  readonly evidencePath: string;
  readonly evidenceHash: string;
}): void {
  appendLedger(
    input.options.projectRoot,
    ledgerRecordFor({
      report: input.report,
      commit: input.commit,
      buildId: input.buildId,
      owner: input.options.owner ?? 'peaks-quality',
      evidencePath: input.evidencePath,
      evidenceHash: input.evidenceHash
    })
  );
}

export function finishRouteReport(input: RouteReportFinishInput): QualityCheckReport {
  const { options, report, commit, buildId, productionCount } = input;
  const stem = evidenceStem(options);
  const finishedAt = (options.now ?? new Date()).toISOString();
  const evidencePath = toProjectRelative(
    options.projectRoot,
    join(qualityDir(options.projectRoot), `${stem}.json`)
  );
  const withResult: QualityCheckReport = {
    ...report,
    scorecard: routeScorecard({
      status: report.status,
      findings: report.findings,
      scopeHash: report.scopeHash,
      allowlistHash: report.allowlistHash,
      evidencePath,
      productionCount
    }),
    resultHash: hashValue({
      scopeHash: report.scopeHash,
      allowlistHash: report.allowlistHash,
      findings: report.findings,
      commit,
      buildId
    }),
    finishedAt
  };
  const evidence = writeEvidence(options.projectRoot, stem, withResult, markdownFor(withResult));
  const finished: QualityCheckReport = {
    ...withResult,
    evidencePath: evidence.jsonPath,
    evidenceHash: evidence.jsonHash
  };
  appendRouteLedger({
    options,
    report: finished,
    commit,
    buildId,
    evidencePath: evidence.jsonPath,
    evidenceHash: evidence.jsonHash
  });
  return finished;
}
