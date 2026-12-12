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

function measurementLines(report: QualityCheckReport): string[] {
  const summary = report.measurements;
  if (summary === null) return [];
  const lines = ['## Measurements', ''];
  if (summary.kind === 'api-latency') lines.push(...apiLines(summary));
  if (summary.kind === 'web-perf' && summary.lighthouse !== null) {
    lines.push(...webLines(summary.lighthouse));
  }
  if (summary.kind === 'contract' && summary.contract !== null) {
    lines.push(
      `- baseline ${summary.contract.baseline ?? '—'} → current ${summary.contract.current ?? '—'}; breaking ${summary.contract.breaking}`
    );
  }
  lines.push(`- environment hash: ${summary.environmentHash}`, '');
  return lines;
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
