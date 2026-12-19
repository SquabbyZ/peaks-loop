/**
 * Bounded-subtask borders: shared types, defaults and pure-value constants.
 *
 * A dispatch record written by `peaks sub-agent dispatch` carries an additive
 * `borders` declaration with four bounds: step budget, cost budget, tool face
 * and stop assertion, plus the fixed failure exit reference. Older records
 * without the field read as "no declaration".
 */
import type { DispatchBordersPayload } from 'peaks-loop-internal-runtime';

export const BORDERS_VERSION = 1 as const;

/**
 * Default step budget for a bounded subtask. Measured heartbeats on existing
 * records top out at 15 (p95 6), so 24 leaves headroom while remaining a cap.
 * Override in `.peaks/preferences.json` via `subtaskMaxSteps` (positive
 * integer).
 */
export const DEFAULT_SUBTASK_MAX_STEPS = 24;

/**
 * Default cost budget in USD for a bounded subtask. Existing records carry no
 * recorded spend; 5 USD is a conservative finite ceiling rather than an
 * unbounded allowance. Override via `subtaskMaxCostUsd` (finite number >= 0).
 * Observed cost is read only from `tokenUsage.totalCostUsd` (finite >= 0);
 * token counts without a cost are treated as unavailable (no invented price
 * conversion, no violation, and the declared cap is kept).
 */
export const DEFAULT_SUBTASK_MAX_COST_USD = 5;

export type BorderKind = 'step-budget' | 'cost-budget' | 'tool-face' | 'stop-assertion';

/** Fixed failure exit: repair loop cap 3, blocked TXT, and `peaks job block`. */
export type FailureExitRef = DispatchBorders['failureExit'];

export const FAILURE_EXIT_REF: FailureExitRef = {
  path: 'repair-loop-blocked-txt',
  maxRepairCycles: 3,
  blockCommand: 'peaks job block'
};

/**
 * The four-border declaration persisted on every new dispatch record. The
 * canonical shape lives in the runtime package so the detached payload type
 * and this declaration cannot drift apart.
 */
export type DispatchBorders = DispatchBordersPayload;

/** One recorded border violation; `at` is the only non-deterministic field. */
export interface BorderViolation {
  readonly id: string;
  readonly kind: BorderKind;
  readonly role: string;
  readonly limit: number | string | readonly string[] | null;
  readonly observed: number | string | null;
  readonly message: string;
  readonly at: string;
  readonly recordPath?: string;
  readonly evidence?: string;
  readonly failureExit?: FailureExitRef;
}

/** Result of resolving a role's tool face from the registry or defaults. */
export interface ResolvedToolFace {
  readonly role: string;
  readonly allowedTools: readonly string[];
  readonly source: 'role-registry' | 'default';
}

/** Pure step/cost budget evaluation input. */
export interface BorderEvaluationInput {
  readonly role: string;
  readonly borders: DispatchBorders;
  readonly observedSteps: number;
  readonly observedCostUsd: number | null;
}

/** Pure step/cost budget evaluation result. */
export interface BorderEvaluation {
  readonly decision: 'ok' | 'step-budget-exceeded' | 'cost-budget-exceeded';
  readonly violated: boolean;
  readonly border: 'step-budget' | 'cost-budget' | null;
  readonly limit: number | null;
  readonly observed: number | null;
  readonly message: string;
}

/** Pure tool-face evaluation result. */
export interface ToolFaceEvaluation {
  readonly allowed: boolean;
  readonly tool: string;
  readonly rawTool: string;
  readonly allowedTools: readonly string[];
  readonly role: string;
  readonly message: string;
}

/** Result of evaluating a record's stop assertion against existing gates. */
export interface StopAssertionEvaluation {
  readonly applicable: boolean;
  readonly satisfied: boolean;
  readonly gate: string;
  readonly role: string;
  readonly requestId: string;
  readonly missing: readonly string[];
  readonly reason: string;
}
