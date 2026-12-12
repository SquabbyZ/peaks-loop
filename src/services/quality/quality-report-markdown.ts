/**
 * Human-readable Markdown for the aggregate release report.
 */

import type { AggregateReport } from './quality-report-types.js';

function checkLines(report: AggregateReport): string[] {
  const lines = [
    '## Checks',
    '',
    '| Check | Required | Status | Total | Evidence |',
    '|---|---|---|---|---|'
  ];
  for (const check of report.checks) {
    lines.push(
      `| ${check.checkId} | ${check.required ? 'yes' : 'no'} | ${check.status} | ${check.total ?? '—'} | ${check.evidencePath ?? '—'} |`
    );
  }
  lines.push('');
  for (const check of report.checks) {
    if (check.dimensions.length === 0) continue;
    lines.push(`### ${check.checkId} dimensions`, '');
    for (const dimension of check.dimensions) {
      lines.push(
        `- ${dimension.dimension}: ${dimension.score}/100 × ${dimension.weight} — ${dimension.evidence}`
      );
    }
    lines.push('');
  }
  return lines;
}

function findingLines(report: AggregateReport): string[] {
  if (report.findings.length === 0) return [];
  const lines = ['## Findings', ''];
  for (const finding of report.findings) {
    lines.push(`- [${finding.checkId}] ${finding.ruleId} — ${finding.message}`);
    lines.push(
      `  发生了什么：${finding.plainLanguage.what} 为什么重要：${finding.plainLanguage.why} 怎么处理：${finding.plainLanguage.how}`
    );
  }
  lines.push('');
  return lines;
}

function roleLines(report: AggregateReport): string[] {
  return [
    '## For each audience',
    '',
    '### Developer',
    '',
    report.roles.developer,
    '',
    '### Tester',
    '',
    report.roles.tester,
    '',
    '### Product',
    '',
    report.roles.product,
    '',
    '### Designer',
    '',
    report.roles.designer,
    ''
  ];
}

/** Render the aggregate report as Markdown. */
export function reportMarkdown(report: AggregateReport): string {
  return [
    `# Quality report — ${report.releaseId} (${report.stage})`,
    '',
    `**Verdict:** ${report.status} (exit ${report.exitCode})`,
    `**GATE scorecard:** ${report.scorecard.total}/100`,
    '',
    report.summary,
    '',
    ...checkLines(report),
    ...findingLines(report),
    ...roleLines(report),
    '## Control loop',
    '',
    `- 反馈来自哪里：${report.controlLoop.feedbackSource}`,
    `- 结果会不会漂移（稳定性）：${report.controlLoop.stability}`,
    `- 内部状态可不可观察：${report.controlLoop.observability}`,
    `- 给定输入能不能达到目标（可控性）：${report.controlLoop.controllability}`,
    '',
    '## Evidence',
    '',
    ...report.evidencePaths.map((path) => `- ${path}`)
  ].join('\n');
}
