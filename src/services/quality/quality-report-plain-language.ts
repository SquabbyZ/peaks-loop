/**
 * Control loop and plain summary for the aggregate release report.
 */

import type { AggregateCheck } from './quality-report-types.js';
import type { ControlLoop, GateStatus } from './quality-types.js';

export const AGGREGATE_CONTROL_LOOP: ControlLoop = {
  feedbackSource:
    'The ledger records and their evidence files for every check in this release; the gate verdict is the authority and no model opinion is read.',
  stability:
    'The same required checks, records and evidence produce the same totals and the same exit code; a missing, stale, not-run or unreadable record is shown as blocked, never as a pass.',
  observability:
    'Every check lists its status, total, dimensions and evidence path; missing and not-run checks stay visible in the roll-up.',
  controllability:
    'Run the missing check, fix the failing finding, or add a valid waiver; the next gate run can reach pass, and no score is changed by this report.'
};

function countBy(checks: readonly AggregateCheck[], statuses: readonly string[]): number {
  return checks.filter((check) => statuses.includes(check.status)).length;
}

export function aggregateSummary(
  status: GateStatus,
  checks: readonly AggregateCheck[],
  total: number
): string {
  const passed = countBy(checks, ['pass', 'waived']);
  const failed = countBy(checks, ['fail']);
  const notRun = countBy(checks, ['not-run', 'blocked', 'missing']);
  const verdict =
    status === 'pass' ? '质量门通过' : status === 'fail' ? '质量门失败' : '质量门被拦住';
  return `本次发布：${verdict}；${checks.length} 项检查里 ${passed} 项通过或豁免、${failed} 项失败、${notRun} 项未运行/缺失；规则算出的总分是 ${total}/100。未运行和缺失的检查不会被算作通过。`;
}
