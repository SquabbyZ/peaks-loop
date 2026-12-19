/**
 * Argument validation for the additive `--steps` / `--cost-usd` heartbeat
 * options. Cumulative values only; the border evaluator decides violation.
 */
import type { ProgramIO } from '../cli-helpers.js';
import { failHeartbeat, type HeartbeatActionOptions } from './heartbeat-commands-validation.js';

export type BorderUsageCheck =
  | { readonly ok: true; readonly steps?: number; readonly costUsd?: number }
  | { readonly ok: false };

function rejectUsage(
  io: ProgramIO,
  asJson: boolean,
  input: {
    readonly recordPath: string;
    readonly code: string;
    readonly message: string;
    readonly nextAction: string;
  }
): void {
  failHeartbeat(io, { asJson, ...input });
}

function parseSteps(
  io: ProgramIO,
  asJson: boolean,
  options: HeartbeatActionOptions,
  recordPath: string
): { ok: true; value: number | undefined } | { ok: false } {
  const raw = options.steps;
  if (raw === undefined) return { ok: true, value: undefined };
  const trimmed = raw.trim();
  const parsed = Number(trimmed);
  if (trimmed.length === 0 || !Number.isInteger(parsed) || parsed < 0) {
    rejectUsage(io, asJson, {
      recordPath,
      code: 'INVALID_STEPS',
      message: `--steps must be a non-negative integer (got ${raw})`,
      nextAction:
        'Report cumulative observed steps as a non-negative integer; it is compared against borders.stepBudget.maxSteps.'
    });
    return { ok: false };
  }
  return { ok: true, value: parsed };
}

function parseCostUsd(
  io: ProgramIO,
  asJson: boolean,
  options: HeartbeatActionOptions,
  recordPath: string
): { ok: true; value: number | undefined } | { ok: false } {
  const raw = options.costUsd;
  if (raw === undefined) return { ok: true, value: undefined };
  const trimmed = raw.trim();
  const parsed = Number(trimmed);
  if (trimmed.length === 0 || !Number.isFinite(parsed) || parsed < 0) {
    rejectUsage(io, asJson, {
      recordPath,
      code: 'INVALID_COST_USD',
      message: `--cost-usd must be a finite number >= 0 (got ${raw})`,
      nextAction:
        'Report cumulative observed spend in USD as a finite number >= 0; it is compared against borders.costBudget.maxCostUsd.'
    });
    return { ok: false };
  }
  return { ok: true, value: parsed };
}

/** Parse both additive usage flags; a bad value prints a reject envelope. */
export function parseBorderUsage(
  io: ProgramIO,
  asJson: boolean,
  options: HeartbeatActionOptions,
  recordPath: string
): BorderUsageCheck {
  const steps = parseSteps(io, asJson, options, recordPath);
  if (!steps.ok) return { ok: false };
  const costUsd = parseCostUsd(io, asJson, options, recordPath);
  if (!costUsd.ok) return { ok: false };
  return {
    ok: true,
    ...(steps.value !== undefined ? { steps: steps.value } : {}),
    ...(costUsd.value !== undefined ? { costUsd: costUsd.value } : {})
  };
}
