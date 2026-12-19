/**
 * Read-side parsers for the additive border fields on a dispatch record.
 * Malformed values fail closed to "absent" (the record simply has no
 * declaration) instead of crashing or becoming an invalid cap.
 */
import type {
  BorderKind,
  BorderViolation,
  DispatchBorders,
  FailureExitRef
} from './borders-types.js';

const BORDER_KINDS: ReadonlySet<string> = new Set<BorderKind>([
  'step-budget',
  'cost-budget',
  'tool-face',
  'stop-assertion'
]);

const FAILURE_PATH = 'repair-loop-blocked-txt';
const FAILURE_CYCLES = 3;
const FAILURE_BLOCK_COMMAND = 'peaks job block';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseFailureExit(value: unknown): FailureExitRef | null {
  if (!isRecord(value)) return null;
  if (
    value.path !== FAILURE_PATH ||
    value.maxRepairCycles !== FAILURE_CYCLES ||
    value.blockCommand !== FAILURE_BLOCK_COMMAND
  ) {
    return null;
  }
  return {
    path: 'repair-loop-blocked-txt',
    maxRepairCycles: 3,
    blockCommand: 'peaks job block'
  };
}

function parseStepBudget(value: unknown): DispatchBorders['stepBudget'] | null {
  if (!isRecord(value)) return null;
  const maxSteps = value.maxSteps;
  if (typeof maxSteps !== 'number' || !Number.isInteger(maxSteps) || maxSteps <= 0) return null;
  return { maxSteps };
}

function parseCostBudget(value: unknown): DispatchBorders['costBudget'] | null {
  if (!isRecord(value)) return null;
  const maxCostUsd = value.maxCostUsd;
  if (typeof maxCostUsd !== 'number' || !Number.isFinite(maxCostUsd) || maxCostUsd < 0) {
    return null;
  }
  return { maxCostUsd };
}

function parseToolFace(value: unknown): DispatchBorders['toolFace'] | null {
  if (!isRecord(value)) return null;
  const { role, allowedTools, source } = value;
  if (typeof role !== 'string' || role.length === 0) return null;
  if (!Array.isArray(allowedTools)) return null;
  const tokens: string[] = [];
  for (const item of allowedTools) {
    if (typeof item !== 'string') return null;
    tokens.push(item);
  }
  if (source !== 'role-registry' && source !== 'default') return null;
  return { role, allowedTools: tokens, source };
}

function parseStopAssertion(value: unknown): DispatchBorders['stopAssertion'] | null {
  if (!isRecord(value)) return null;
  const { gate, ref } = value;
  if (typeof gate !== 'string' || typeof ref !== 'string') return null;
  return { gate, ref };
}

/** Parse the `borders` field; any malformed shape reads as absent (null). */
export function parseBordersField(value: unknown): DispatchBorders | null {
  if (!isRecord(value)) return null;
  if (value.version !== 1) return null;
  const stepBudget = parseStepBudget(value.stepBudget);
  const costBudget = parseCostBudget(value.costBudget);
  const toolFace = parseToolFace(value.toolFace);
  const stopAssertion = parseStopAssertion(value.stopAssertion);
  const failureExit = parseFailureExit(value.failureExit);
  if (stepBudget === null || costBudget === null || toolFace === null || stopAssertion === null) {
    return null;
  }
  if (failureExit === null) return null;
  return {
    version: 1,
    stepBudget,
    costBudget,
    toolFace,
    stopAssertion,
    failureExit
  };
}

/** Parse `observedSteps`: a finite non-negative integer, else absent (null). */
export function parseObservedStepsField(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value)) {
    return null;
  }
  return value >= 0 ? value : null;
}

function isLimit(value: unknown): value is number | string | readonly string[] | null {
  if (value === null) return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value === 'string') return true;
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isBorderKind(value: unknown): value is BorderKind {
  return typeof value === 'string' && BORDER_KINDS.has(value);
}

function isObservation(value: unknown): value is number | string | null {
  return value === null || typeof value === 'number' || typeof value === 'string';
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

type ViolationCore = Pick<
  BorderViolation,
  'id' | 'kind' | 'role' | 'limit' | 'observed' | 'message' | 'at'
>;

function parseViolationCore(value: Record<string, unknown>): ViolationCore | null {
  const { id, kind, role, limit, observed, message, at } = value;
  if (!isNonEmptyString(id) || !isBorderKind(kind)) return null;
  if (!isNonEmptyString(role) || typeof message !== 'string' || typeof at !== 'string') {
    return null;
  }
  if (!isLimit(limit) || !isObservation(observed)) return null;
  return { id, kind, role, limit, observed, message, at };
}

function parseFailureExitField(
  value: unknown
): { readonly ok: true; readonly failureExit?: FailureExitRef } | { readonly ok: false } {
  if (value === undefined) return { ok: true };
  const parsed = parseFailureExit(value);
  if (parsed === null) return { ok: false };
  return { ok: true, failureExit: parsed };
}

function parseOneViolation(value: unknown): BorderViolation | null {
  if (!isRecord(value)) return null;
  const core = parseViolationCore(value);
  if (core === null) return null;
  const failure = parseFailureExitField(value.failureExit);
  if (!failure.ok) return null;
  const recordPath = typeof value.recordPath === 'string' ? value.recordPath : undefined;
  const evidence = typeof value.evidence === 'string' ? value.evidence : undefined;
  return {
    ...core,
    ...(recordPath !== undefined ? { recordPath } : {}),
    ...(evidence !== undefined ? { evidence } : {}),
    ...(failure.failureExit !== undefined ? { failureExit: failure.failureExit } : {})
  };
}

/** Keep valid violation entries, drop malformed elements; non-array is absent. */
export function parseBorderViolationsField(value: unknown): readonly BorderViolation[] | null {
  if (!Array.isArray(value)) return null;
  const out: BorderViolation[] = [];
  for (const item of value) {
    const parsed = parseOneViolation(item);
    if (parsed !== null) out.push(parsed);
  }
  return out;
}
