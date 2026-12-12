/**
 * The human-readable Markdown summary for the design-fidelity check.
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

function designLines(report: QualityCheckReport): string[] {
  const design = report.design;
  if (design === null) return [];
  const lines = [
    '## Measurements',
    '',
    `- diff: ${design.mismatchPct}% (threshold ${design.thresholdPct}%, pixel threshold ${design.pixelThreshold})`,
    `- grid: ${design.grid.columns}x${design.grid.rows}; top hotspot share: ${design.topRegions[0]?.share ?? 0}%`,
    `- viewport: ${design.viewport.width}x${design.viewport.height} @${design.dpr}x (${design.device})`,
    `- expected: ${design.expectedPath}`,
    `- actual: ${design.actualPath}`,
    `- diff image: ${design.diffImagePath}`,
    `- environment hash: ${design.environmentHash}`
  ];
  if (design.url !== null) {
    lines.push(
      `- page URL (context): ${design.url}; HTTP ${design.httpStatus ?? 'n/a'}; attempts ${design.attempts}`
    );
  }
  for (const region of design.topRegions) {
    lines.push(
      `- hotspot x${region.x} y${region.y} ${region.w}x${region.h}: ${region.diffPixels} px (${region.share}%)`
    );
  }
  lines.push(
    '',
    '## Next step',
    '',
    `- Developer: ${design.nextSteps.developer}`,
    `- Non-developer: ${design.nextSteps.nonDeveloper}`,
    ''
  );
  return lines;
}

function findingLines(report: QualityCheckReport): string[] {
  const lines = ['## Findings', ''];
  if (report.findings === null) {
    lines.push('设计比对未运行（按失败处理）。发布门会阻断这条发布。', '');
    return lines;
  }
  if (report.findings.length === 0) {
    lines.push('0 findings；差异在阈值内。', '');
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

/** Render the Markdown summary for one design-fidelity report. */
export function designMarkdown(report: QualityCheckReport): string {
  return [
    `# Quality design check — ${report.releaseId} (${report.stage})`,
    '',
    `**Status:** ${report.status}`,
    '',
    ...(report.reasonCode === null ? [] : [`**Not-run reason:** ${report.reasonCode}`, '']),
    ...warningLines(report),
    ...scorecardLines(report),
    ...designLines(report),
    ...findingLines(report),
    '## Control loop',
    '',
    `- 反馈来自哪里：${report.controlLoop.feedbackSource}`,
    `- 结果会不会漂移（稳定性）：${report.controlLoop.stability}`,
    `- 内部状态可不可观察：${report.controlLoop.observability}`,
    `- 给定输入能不能达到目标（可控性）：${report.controlLoop.controllability}`,
    ''
  ].join('\n');
}
