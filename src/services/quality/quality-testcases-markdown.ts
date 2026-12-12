/**
 * The human-readable Markdown summary for the test-case score.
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

function findingLines(report: QualityCheckReport): string[] {
  const lines = ['## Deductions and findings', ''];
  if (report.findings === null) {
    lines.push('未运行（按失败处理）。发布门会阻断这条发布。', '');
    return lines;
  }
  if (report.findings.length === 0) {
    lines.push('0 findings。', '');
    return lines;
  }
  for (const finding of report.findings) {
    lines.push(`- ${finding.ruleId} (${finding.ticketStatus ?? '—'}) — ${finding.message}`);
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

/** Render the Markdown summary for one test-case report. */
export function testcaseMarkdown(report: QualityCheckReport): string {
  const summary = report.testCases;
  return [
    `# Quality test-case check — ${report.releaseId} (${report.stage})`,
    '',
    `**Verdict:** ${summary?.verdict ?? report.status}`,
    `**Status:** ${report.status}`,
    `**Cases:** ${summary?.cases ?? 0}`,
    `**Threshold:** ${summary?.threshold ?? '—'}`,
    `**Dimension minimum:** ${summary?.dimensionMinimum ?? '—'}`,
    `**Input:** ${summary?.inputPath ?? '—'}`,
    `**Mutation evidence:** ${summary?.mutEvidence === null || summary?.mutEvidence === undefined ? 'not provided' : `${summary.mutEvidence.path} (score ${summary.mutEvidence.mutationScore}%)`}`,
    '',
    ...(report.reasonCode === null ? [] : [`**Not-run reason:** ${report.reasonCode}`, '']),
    ...warningLines(report),
    ...scorecardLines(report),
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
      ? 'No action needed; every dimension met its minimum and the total met the threshold.'
      : 'Fix the deductions by case id, then re-run the score; a lowered threshold needs a recorded human confirmation.'
  ].join('\n');
}
