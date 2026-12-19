/**
 * Pure bounded-subtask border evaluators: no clock, no IO, no randomness.
 * The same input always returns the same verdict and message text; the
 * write layer attaches timestamps and paths separately.
 */
import { normalizeToolName } from '../role/role-registry.js';
import type {
  BorderEvaluation,
  BorderEvaluationInput,
  BorderKind,
  BorderViolation,
  ToolFaceEvaluation
} from './borders-types.js';

/** Evaluate step and cost budgets; step budget is reported first on a tie. */
export function evaluateBorders(input: BorderEvaluationInput): BorderEvaluation {
  const { borders, observedSteps, observedCostUsd } = input;
  const maxSteps = borders.stepBudget.maxSteps;
  if (observedSteps > maxSteps) {
    return {
      decision: 'step-budget-exceeded',
      violated: true,
      border: 'step-budget',
      limit: maxSteps,
      observed: observedSteps,
      message: `step-budget exceeded: observed ${observedSteps} > max ${maxSteps}`
    };
  }
  const maxCostUsd = borders.costBudget.maxCostUsd;
  if (observedCostUsd !== null && observedCostUsd > maxCostUsd) {
    return {
      decision: 'cost-budget-exceeded',
      violated: true,
      border: 'cost-budget',
      limit: maxCostUsd,
      observed: observedCostUsd,
      message: `cost-budget exceeded: observed ${observedCostUsd} > max ${maxCostUsd}`
    };
  }
  return {
    decision: 'ok',
    violated: false,
    border: null,
    limit: null,
    observed: null,
    message: observedCostUsd === null ? `ok: cost usage unavailable (cap ${maxCostUsd} kept)` : 'ok'
  };
}

/** Evaluate one raw tool invocation against a declared allowed tool face. */
export function evaluateToolFace(
  allowedTools: readonly string[],
  rawTool: string,
  role: string
): ToolFaceEvaluation {
  const tool = normalizeToolName(rawTool);
  const allowed = new Set(allowedTools.map(normalizeToolName));
  const isAllowed = allowed.has(tool);
  const message = isAllowed
    ? `tool-face allowed: tool "${tool}" for role "${role}"`
    : `tool-face denied: tool "${tool}" is not in allowed tools [${allowedTools.join(', ')}] for role "${role}"`;
  return { allowed: isAllowed, tool, rawTool, allowedTools, role, message };
}

/** Deterministic violation skeleton; the write layer fills `at` and paths. */
// eslint-disable-next-line max-params
export function buildBorderViolation(
  kind: BorderKind,
  role: string,
  limit: number | string | readonly string[] | null,
  observed: number | string | null,
  message: string
): BorderViolation {
  return {
    id: `${kind}:${String(observed ?? 'n/a')}`,
    kind,
    role,
    limit,
    observed,
    message,
    at: ''
  };
}
