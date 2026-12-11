/**
 * Gate report assembly: the blocked report, the evidence write and the human
 * Markdown summary. The verdict logic stays in `quality-gate.ts`.
 */

import { safeFileStem, writeEvidence } from './quality-evidence.js';
import { GATE_CONTROL_LOOP } from './quality-plain-language.js';
import { gateScorecard } from './quality-scorecard.js';
import {
  QUALITY_TOOL_VERSION,
  type GateCheckResult,
  type GateReport,
  type QualityConfig,
  type QualityFinding
} from './quality-types.js';

export type GateOptions = {
  readonly projectRoot: string;
  readonly config: QualityConfig;
  readonly releaseId: string;
  readonly stage: 'pre-release' | 'promote';
  readonly now?: Date;
};

export type GateOutcome = {
  readonly report: GateReport;
  readonly exitCode: 0 | 1 | 2;
  readonly code: string;
};

function markdownFor(report: GateReport): string {
  const lines = [
    `# Quality gate — ${report.releaseId} (${report.stage})`,
    '',
    `**Verdict:** ${report.status}`,
    `**Scope hash:** ${report.scopeHash ?? '—'}`,
    '',
    '## Scorecard',
    ''
  ];
  for (const dimension of report.scorecard.dimensions) {
    lines.push(
      `- ${dimension.dimension}: ${dimension.score}/100 × ${dimension.weight} — ${dimension.evidence}`
    );
  }
  lines.push('', `**Total:** ${report.scorecard.total}/100`, '');
  lines.push('## Checks', '');
  for (const check of report.checks) {
    lines.push(`- ${check.checkId}: ${check.status} — ${check.message}`);
  }
  if (report.checks.length === 0) lines.push('- no required checks configured');
  if (report.findings.length > 0) {
    lines.push('', '## Findings', '');
    for (const finding of report.findings) {
      lines.push(`- ${finding.ruleId} — ${finding.message}`);
      lines.push(
        `  发生了什么：${finding.plainLanguage.what} 为什么重要：${finding.plainLanguage.why} 怎么处理：${finding.plainLanguage.how}`
      );
    }
  }
  lines.push('', '## Control loop', '');
  lines.push(`- 反馈来自哪里：${report.controlLoop.feedbackSource}`);
  lines.push(`- 结果会不会漂移（稳定性）：${report.controlLoop.stability}`);
  lines.push(`- 内部状态可不可观察：${report.controlLoop.observability}`);
  lines.push(`- 给定输入能不能达到目标（可控性）：${report.controlLoop.controllability}`);
  lines.push('', '## Next step', '');
  lines.push(
    report.status === 'pass'
      ? 'Safe to continue; keep the gate artifact with the release.'
      : 'Run the missing or failing check, fix the finding, or add a waiver with an owner and an expiry inside 7 days.'
  );
  return `${lines.join('\n')}\n`;
}

export function writeGate(projectRoot: string, report: GateReport): string {
  const stem = `gate-${safeFileStem(report.releaseId)}`;
  const evidence = writeEvidence(projectRoot, stem, report, markdownFor(report));
  return evidence.jsonPath;
}

export type BlockedReportInput = {
  readonly options: GateOptions;
  readonly checks: readonly GateCheckResult[];
  readonly findings: readonly QualityFinding[];
  readonly scopeHash: string | null;
  readonly startedAt: string;
};

export function blockedReport(input: BlockedReportInput): GateReport {
  const { options, checks, findings, scopeHash, startedAt } = input;
  return {
    releaseId: options.releaseId,
    stage: options.stage,
    status: 'blocked',
    scopeHash,
    checks,
    findings,
    gatePath: null,
    scorecard: gateScorecard(checks),
    controlLoop: GATE_CONTROL_LOOP,
    toolVersion: QUALITY_TOOL_VERSION,
    startedAt,
    finishedAt: (options.now ?? new Date()).toISOString()
  };
}
