/**
 * The Markdown summary for the style check.
 *
 * Kept apart from the check and evidence plumbing so the report module stays
 * under the source line cap. It reads only the finished report.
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
  const lines = ['## Findings', ''];
  if (report.findings === null) {
    lines.push('未运行（按失败处理）。发布门会阻断这条发布。', '');
    return lines;
  }
  if (report.findings.length === 0) {
    lines.push(`0 findings，已运行检查 1 项，扫描 ${report.style?.scannedFiles ?? 0} 个文件。`, '');
    return lines;
  }
  for (const finding of report.findings) {
    const where =
      finding.sourceFile === null
        ? ''
        : ` (${finding.sourceFile}:${finding.line ?? '?'}:${finding.column ?? '?'})`;
    lines.push(`- ${finding.ruleId} ${where} ${finding.hitValue ?? ''} — ${finding.message}`);
    lines.push(
      `  发生了什么：${finding.plainLanguage.what} 为什么重要：${finding.plainLanguage.why} 怎么处理：${finding.plainLanguage.how}`
    );
  }
  lines.push('');
  return lines;
}

function allowlistLines(report: QualityCheckReport): string[] {
  const entries = report.style?.validAllowlistEntries ?? [];
  const lines = ['## Allowlist', ''];
  if (entries.length === 0) {
    lines.push('没有有效的允许清单条目。', '');
    return lines;
  }
  for (const entry of entries) {
    const property = entry.property === null ? '' : ` ${entry.property}`;
    lines.push(
      `- ${entry.file} ${entry.selector}${property}=${entry.value} — owner: ${entry.owner}, expires: ${entry.expiresAt}, reason: ${entry.reason}`
    );
  }
  lines.push('');
  return lines;
}

/** Render the human-readable Markdown summary for one style report. */
export function styleMarkdown(report: QualityCheckReport): string {
  return [
    `# Quality style check — ${report.releaseId} (${report.stage})`,
    '',
    `**Verdict:** ${report.status}`,
    `**Check:** ${report.checkId} v${report.version}`,
    `**Files scanned:** ${report.style?.scannedFiles ?? 0}`,
    `**Token rules:** ${report.style?.tokenRulesVersion ?? '—'}`,
    `**Allowlist file:** ${report.style?.allowlistFile ?? '—'}`,
    `**Allowlist hash:** ${report.allowlistHash ?? '—'}`,
    '',
    ...(report.reasonCode === null ? [] : [`**Not-run reason:** ${report.reasonCode}`, '']),
    ...scorecardLines(report),
    ...findingLines(report),
    ...allowlistLines(report),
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
      ? 'No action needed; the scanned files use tokens and the allowlist is clean.'
      : 'Replace the literal with a token, remove !important, or add an exact allowlist entry with an owner and an expiry inside 7 days.'
  ].join('\n');
}
