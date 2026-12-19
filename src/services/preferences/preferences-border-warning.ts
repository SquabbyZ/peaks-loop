/**
 * Load-time warning for invalid border-budget values in
 * `.peaks/preferences.json`; the merge falls back to defaults regardless.
 */
import { writeLogEntry } from '../log/logger.js';
import { isValidSubtaskMaxCostUsd, isValidSubtaskMaxSteps } from './preferences-types.js';

function showValue(value: unknown): string {
  if (typeof value === 'number') return String(value);
  const serialized = JSON.stringify(value);
  return serialized === undefined ? typeof value : serialized;
}

export function warnInvalidBorderBudgets(raw: Record<string, unknown>, filePath: string): void {
  const problems: string[] = [];
  if (raw.subtaskMaxSteps !== undefined && !isValidSubtaskMaxSteps(raw.subtaskMaxSteps)) {
    problems.push(`subtaskMaxSteps=${showValue(raw.subtaskMaxSteps)}`);
  }
  if (raw.subtaskMaxCostUsd !== undefined && !isValidSubtaskMaxCostUsd(raw.subtaskMaxCostUsd)) {
    problems.push(`subtaskMaxCostUsd=${showValue(raw.subtaskMaxCostUsd)}`);
  }
  if (problems.length === 0) return;
  writeLogEntry({
    ts: new Date().toISOString(),
    level: 'warn',
    command: 'preferences.load',
    msg: `BORDERS_CONFIG_INVALID: ${problems.join(', ')}; using defaults`,
    data: { filePath }
  });
}
