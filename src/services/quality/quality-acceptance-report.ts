/**
 * Render the acceptance report: the verified / not-verified / blocking-gap ids,
 * the next action, the plain-language product conclusion through the shared
 * report contract, and the JSON plus Markdown evidence files.
 */

import { safeFileStem, writeEvidence } from './quality-evidence.js';
import {
  ACCEPTANCE_SCHEMA,
  type AcceptanceReport,
  type CriterionResult,
  type ProposedVerdict,
  type RecordedDecision
} from './quality-acceptance-types.js';
import { renderRoleSummary } from './quality-report-roles.js';
import type { AggregateCheck } from './quality-report-types.js';

const CONTROL_LOOP = {
  feedbackSource: 'the acceptance criteria and the linked check evidence',
  stability: 'the same criteria and evidence give the same verdict',
  observability: 'every criterion lists its evidence paths and reason',
  controllability: 'adding evidence or fixing a gap changes the status; no model changes it'
} as const;

type Ids = {
  readonly verified: string[];
  readonly notVerified: string[];
  readonly blockingGaps: string[];
  readonly coverage: number;
};

function idsFor(results: readonly CriterionResult[]): Ids {
  const verified = results
    .filter((result) => result.status === 'covered')
    .map((result) => result.criterion.id);
  const notVerified = results
    .filter((result) => result.status === 'not-run')
    .map((result) => result.criterion.id);
  const blockingGaps = results
    .filter((result) => result.status === 'gap')
    .map((result) => result.criterion.id);
  return {
    verified,
    notVerified,
    blockingGaps,
    coverage: Math.round((verified.length / results.length) * 100)
  };
}

function nextActionFor(
  verdict: ProposedVerdict,
  gaps: readonly string[],
  notVerified: readonly string[]
): string {
  if (verdict === 'accept') return '请产品确认验收；这次不需要改代码。';
  if (verdict === 'reject') {
    return `请修复阻塞缺口 ${gaps.join('、')} 后重新验收；不会自动修复。`;
  }
  return `请补齐 ${notVerified.join('、')} 的缺失证据后重新验收；未运行不算通过。`;
}

function productSummaryOf(input: {
  readonly results: readonly CriterionResult[];
  readonly verdict: ProposedVerdict;
  readonly verified: readonly string[];
  readonly notVerified: readonly string[];
  readonly gaps: readonly string[];
  readonly nextAction: string;
  readonly coverage: number;
}): string {
  const checks: AggregateCheck[] = input.results.map((result) => ({
    checkId: result.criterion.id,
    required: true,
    status: result.status === 'covered' ? 'pass' : result.status === 'gap' ? 'fail' : 'blocked',
    total: null,
    dimensions: [],
    evidencePath: result.evidencePaths[0] ?? null,
    message: result.reason
  }));
  const rendered = renderRoleSummary(
    {
      status: input.verdict === 'accept' ? 'pass' : input.verdict === 'reject' ? 'fail' : 'blocked',
      total: input.coverage,
      checks,
      findings: []
    },
    'product'
  );
  const verified = input.verified.length === 0 ? '无' : input.verified.join('、');
  const missing = input.notVerified.length === 0 ? '无' : input.notVerified.join('、');
  const gaps = input.gaps.length === 0 ? '无' : input.gaps.join('、');
  // The renderer's own closing line is written for a release check, not for
  // acceptance, and it would be a second, contradictory next step. Keep the
  // renderer's status and risks, and carry exactly one next step.
  const renderedBody = rendered
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('下一步：'))
    .join('\n');
  return [
    `产品结论：已核对 ${verified}；未核对 ${missing}；阻塞验收的缺口 ${gaps}。`,
    `下一步：${input.nextAction}`,
    '',
    renderedBody
  ].join('\n');
}

function acceptanceMarkdown(report: AcceptanceReport): string {
  return [
    `# Product acceptance — ${report.releaseId}`,
    '',
    report.productSummary,
    '',
    '## Criteria',
    '',
    '| id | criterion | status | evidence | reason |',
    '| --- | --- | --- | --- | --- |',
    ...report.criteria.map(
      (result) =>
        `| ${result.criterion.id} | ${result.criterion.text} | ${result.status} | ${result.evidencePaths.join('<br>') || '(none)'} | ${result.reason} |`
    ),
    '',
    `Proposed verdict: **${report.proposedVerdict}**; human confirmation required.`
  ].join('\n');
}

function reportOf(input: {
  readonly now: string;
  readonly releaseId: string;
  readonly stage: string;
  readonly decision: RecordedDecision | null;
  readonly results: readonly CriterionResult[];
  readonly proposedVerdict: ProposedVerdict;
  readonly ids: Ids;
  readonly nextAction: string;
  readonly productSummary: string;
}): AcceptanceReport {
  return {
    schemaVersion: ACCEPTANCE_SCHEMA,
    generatedAt: input.now,
    releaseId: input.releaseId,
    stage: input.stage,
    proposedVerdict: input.proposedVerdict,
    decision: input.decision,
    humanConfirmationRequired: true,
    criteria: input.results,
    verified: input.ids.verified,
    notVerified: input.ids.notVerified,
    blockingGaps: input.ids.blockingGaps,
    nextAction: input.nextAction,
    productSummary: input.productSummary,
    scorecard: {
      total: input.ids.coverage,
      dimensions: [
        {
          dimension: 'acceptance_coverage',
          score: input.ids.coverage,
          weight: 1,
          evidence: `${input.ids.verified.length}/${input.results.length} criteria covered`
        }
      ]
    },
    controlLoop: CONTROL_LOOP,
    evidencePath: null
  };
}

export function finalizeAcceptance(input: {
  readonly projectRoot: string;
  readonly now: string;
  readonly releaseId: string;
  readonly stage: string;
  readonly decision: RecordedDecision | null;
  readonly results: readonly CriterionResult[];
  readonly proposedVerdict: ProposedVerdict;
}): AcceptanceReport {
  const ids = idsFor(input.results);
  const nextAction = nextActionFor(input.proposedVerdict, ids.blockingGaps, ids.notVerified);
  const productSummary = productSummaryOf({
    results: input.results,
    verdict: input.proposedVerdict,
    verified: ids.verified,
    notVerified: ids.notVerified,
    gaps: ids.blockingGaps,
    nextAction,
    coverage: ids.coverage
  });
  const report = reportOf({
    now: input.now,
    releaseId: input.releaseId,
    stage: input.stage,
    decision: input.decision,
    results: input.results,
    proposedVerdict: input.proposedVerdict,
    ids,
    nextAction,
    productSummary
  });
  // The release id reaches a filename, so it is sanitised here as well as
  // validated by the CLI: a second caller must not be able to leave the
  // quality directory through a separator or a parent segment.
  const written = writeEvidence(
    input.projectRoot,
    safeFileStem(`acceptance-${input.releaseId}`),
    report,
    acceptanceMarkdown(report)
  );
  return { ...report, evidencePath: written.jsonPath };
}
