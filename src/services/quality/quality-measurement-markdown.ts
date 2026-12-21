/**
 * The Markdown summary shared by the api-latency, web-perf and contract checks.
 */

import type { QualityCheckReport } from './quality-types.js';

function scorecardLines(report: QualityCheckReport): string[] {
  if (report.scorecard === null) return [];
  const lines = ['## Scorecard', ''];
  for (const dimension of report.scorecard.dimensions) {
    lines.push(
      `- ${dimension.dimension}: ${dimension.score}/100 × ${dimension.weight} — ${dimension.evidence}`
    );
  }
  lines.push('', `**Total:** ${report.scorecard.total}/100`, '');
  return lines;
}

function apiLines(summary: NonNullable<QualityCheckReport['measurements']>): string[] {
  const lines: string[] = [];
  for (const endpoint of summary.endpoints) {
    lines.push(
      `- ${endpoint.endpointId} ${endpoint.method} ${endpoint.path}: samples ${endpoint.samples}, p50 ${endpoint.p50}ms, p90 ${endpoint.p90}ms, p95 ${endpoint.p95}ms (method: ${endpoint.p95Method}), p97.5 ${endpoint.p97_5}ms, p99 ${endpoint.p99}ms, budgets p95 ${endpoint.p95BudgetMs}ms / p99 ${endpoint.p99BudgetMs}ms, error rate ${endpoint.errorRate} (max ${endpoint.maxErrorRate})`
    );
  }
  if (summary.retry !== null) {
    lines.push(
      `- retry: first error rate ${summary.retry.firstErrorRate}, second ${summary.retry.secondErrorRate}`
    );
  }
  return lines;
}

function loadLines(
  load: NonNullable<NonNullable<QualityCheckReport['measurements']>['load']>
): string[] {
  const lines: string[] = [];
  for (const endpoint of load.endpoints) {
    lines.push(
      `- ${endpoint.endpointId} ${endpoint.method} ${endpoint.path}: samples ${endpoint.samples}, p50 ${endpoint.p50}ms, p95 ${endpoint.p95}ms (${endpoint.p95Method}), p97.5 ${endpoint.p97_5}ms, p99 ${endpoint.p99}ms, rps ${endpoint.rps}, error rate ${endpoint.errorRate} (max ${endpoint.maxErrorRate}), stages ${endpoint.stages}, budget p95 ${endpoint.p95BudgetMs}ms / p99 ${endpoint.p99BudgetMs}ms, min rps ${endpoint.minRps}`
    );
  }
  for (const scenario of load.scenarios) {
    lines.push(
      `- ${scenario.scenarioId} (${scenario.target}): samples ${scenario.samples}, p50 ${scenario.p50}ms, p95 ${scenario.p95}ms, p99 ${scenario.p99}ms, rps ${scenario.rps}, error rate ${scenario.errorRate} (max ${scenario.maxErrorRate}), budget p95 ${scenario.p95BudgetMs}ms / p99 ${scenario.p99BudgetMs}ms, min rps ${scenario.minRps}`
    );
  }
  return lines;
}

function e2eLines(
  e2e: NonNullable<NonNullable<QualityCheckReport['measurements']>['e2e']>
): string[] {
  const lines: string[] = [];
  for (const suite of e2e.suites) {
    lines.push(
      `- ${suite.name} (${suite.mode}): selected ${suite.selected}, passed ${suite.passed}, failed ${suite.failed}, clean deterministic ${suite.deterministicPassed}, model calls ${suite.modelCalls}, supplemental ${suite.supplemental ? 'yes' : 'no'}`
    );
    for (const step of suite.healedSteps) {
      const model = step.model === null ? '' : `, model ${step.model}`;
      const reason = step.reason === null ? '' : `, reason ${step.reason}`;
      lines.push(
        `  - ${step.test} › ${step.step}: ${step.cacheMode}, replayed ${step.replayedActions}/${step.totalActions}${model}${reason}`
      );
    }
  }
  return lines;
}

const FAILED_REASON_LINE_MAX = 240;

function aiEvalLines(
  aiEval: NonNullable<NonNullable<QualityCheckReport['measurements']>['aiEval']>
): string[] {
  const lines = [
    `- mode: ${aiEval.replay ? 'replay' : 'live'}; live allowed: ${aiEval.allowLive ? 'yes' : 'no'}; record: ${aiEval.recordPath ?? '—'}`
  ];
  for (const target of aiEval.targets) {
    lines.push(
      `- ${target.name} (${target.method} ${target.urlEnv}): samples ${target.samples}, passed ${target.passedSamples}, pass rate ${target.passRate} (min ${target.minPassRate}), mean ${target.meanScore}, variance ${target.variance}, std dev ${target.stdDev}, threshold ${target.thresholdMet ? 'met' : 'not met'}`
    );
    for (const sample of target.outcomes) {
      const failed = sample.scores
        .filter((score) => !score.passed)
        .map((score) => `${score.predicateId}: ${score.reason}`);
      const why =
        failed.length === 0 ? '' : ` — ${failed.join('; ').slice(0, FAILED_REASON_LINE_MAX)}`;
      lines.push(
        `  - sample ${sample.index}: HTTP ${sample.status}, ${sample.latencyMs}ms, ${sample.passed ? 'pass' : 'fail'}${why}`
      );
    }
  }
  return lines;
}

function webLines(
  lighthouse: NonNullable<NonNullable<QualityCheckReport['measurements']>['lighthouse']>
): string[] {
  const lines = [
    `- lighthouse ${lighthouse.version}; Chrome ${lighthouse.chromeVersion}; ${lighthouse.runs} run(s)`
  ];
  for (const metric of lighthouse.metrics) {
    lines.push(
      `- ${metric.metric}: ${metric.value} (budget ${metric.budget}, delta ${metric.delta})`
    );
  }
  for (const path of lighthouse.reportPaths) lines.push(`- report: ${path}`);
  return lines;
}

type Summary = NonNullable<QualityCheckReport['measurements']>;

function e2eOrEmpty(summary: Summary): string[] {
  const e2e = summary.e2e;
  return e2e === null || e2e === undefined ? [] : e2eLines(e2e);
}

function aiEvalOrEmpty(summary: Summary): string[] {
  const aiEval = summary.aiEval;
  return aiEval === null || aiEval === undefined ? [] : aiEvalLines(aiEval);
}

function contractLines(contract: NonNullable<Summary['contract']>): string[] {
  return [
    `- baseline ${contract.baseline ?? '—'} → current ${contract.current ?? '—'}; breaking ${contract.breaking}`
  ];
}

function sideEffectLines(sideEffects: NonNullable<Summary['sideEffects']>): string[] {
  return sideEffects.probes.map((probe) => {
    const reason = probe.reasonCode === null ? '' : ` (${probe.reasonCode})`;
    return `- ${probe.name} (${probe.kind}): ${probe.status}${reason}; expected ${probe.expected}; observed ${probe.observed ?? '—'}`;
  });
}

function cliLines(cli: NonNullable<Summary['cli']>): string[] {
  return cli.cases.map((entry) => {
    const reason = entry.reasonCode === null ? '' : ` (${entry.reasonCode})`;
    return `- ${entry.name} [${entry.args.join(' ')}]: ${entry.status}${reason}; expected ${entry.expected}; observed ${entry.observed ?? '—'}`;
  });
}

const SUMMARY_RENDERERS: Readonly<Record<Summary['kind'], (summary: Summary) => string[]>> = {
  'api-latency': (summary) => apiLines(summary),
  'web-perf': (summary) => (summary.lighthouse === null ? [] : webLines(summary.lighthouse)),
  contract: (summary) => (summary.contract === null ? [] : contractLines(summary.contract)),
  load: (summary) =>
    summary.load === null || summary.load === undefined ? [] : loadLines(summary.load),
  e2e: (summary) => e2eOrEmpty(summary),
  'ai-eval': (summary) => aiEvalOrEmpty(summary),
  'side-effects': (summary) =>
    summary.sideEffects === null || summary.sideEffects === undefined
      ? []
      : sideEffectLines(summary.sideEffects),
  cli: (summary) => (summary.cli === null || summary.cli === undefined ? [] : cliLines(summary.cli))
};

function summaryLines(summary: Summary): string[] {
  return SUMMARY_RENDERERS[summary.kind](summary);
}

function measurementLines(report: QualityCheckReport): string[] {
  const summary = report.measurements;
  if (summary === null) return [];
  return [
    '## Measurements',
    '',
    ...summaryLines(summary),
    `- environment hash: ${summary.environmentHash}`,
    ''
  ];
}

function findingLines(report: QualityCheckReport): string[] {
  const lines = ['## Findings', ''];
  if (report.findings === null) {
    lines.push('未运行（按失败处理）。发布门会阻断这条发布。', '');
    return lines;
  }
  if (report.findings.length === 0) {
    lines.push('0 findings。', '');
    return lines;
  }
  for (const finding of report.findings) {
    lines.push(`- ${finding.ruleId} — ${finding.message}`);
    lines.push(
      `  发生了什么：${finding.plainLanguage.what} 为什么重要：${finding.plainLanguage.why} 怎么处理：${finding.plainLanguage.how}`
    );
  }
  lines.push('');
  return lines;
}

function warningLines(report: QualityCheckReport): string[] {
  if (report.warnings.length === 0) return [];
  return ['**Warnings:**', ...report.warnings.map((warning) => `- ${warning}`), ''];
}

/** Render the Markdown summary for one measurement report. */
export function measurementMarkdown(report: QualityCheckReport): string {
  return [
    `# Quality ${report.kind} check — ${report.releaseId} (${report.stage})`,
    '',
    `**Status:** ${report.status}`,
    `**Tool version:** ${report.toolVersion}`,
    '',
    ...(report.reasonCode === null ? [] : [`**Not-run reason:** ${report.reasonCode}`, '']),
    ...warningLines(report),
    ...scorecardLines(report),
    ...measurementLines(report),
    ...findingLines(report),
    '## Control loop',
    '',
    `- 反馈来自哪里：${report.controlLoop.feedbackSource}`,
    `- 结果会不会漂移（稳定性）：${report.controlLoop.stability}`,
    `- 内部状态可不可观察：${report.controlLoop.observability}`,
    `- 给定输入能不能达到目标（可控性）：${report.controlLoop.controllability}`,
    '',
    '## Next step',
    '',
    report.status === 'pass'
      ? 'No action needed; every measured value is within its configured budget.'
      : 'Fix the listed breach, restore a stable environment, or provide the missing baseline; re-run the check afterwards.'
  ].join('\n');
}
