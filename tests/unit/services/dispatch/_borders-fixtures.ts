import {
  BORDERS_VERSION,
  DEFAULT_SUBTASK_MAX_COST_USD,
  DEFAULT_SUBTASK_MAX_STEPS,
  FAILURE_EXIT_REF,
  type DispatchBorders
} from '../../../../src/services/dispatch/borders-types.js';

export const DEF_DEFAULTS = {
  maxSteps: DEFAULT_SUBTASK_MAX_STEPS,
  maxCostUsd: DEFAULT_SUBTASK_MAX_COST_USD
};

export interface BordersOverrides {
  readonly maxSteps?: number;
  readonly maxCostUsd?: number;
  readonly role?: string;
  readonly allowedTools?: readonly string[];
  readonly source?: 'role-registry' | 'default';
  readonly gate?: string;
  readonly ref?: string;
}

export function makeBorders(overrides: BordersOverrides = {}): DispatchBorders {
  const role = overrides.role ?? 'rd';
  return {
    version: BORDERS_VERSION,
    stepBudget: { maxSteps: overrides.maxSteps ?? DEF_DEFAULTS.maxSteps },
    costBudget: { maxCostUsd: overrides.maxCostUsd ?? DEF_DEFAULTS.maxCostUsd },
    toolFace: {
      role,
      allowedTools: overrides.allowedTools ?? ['read', 'write', 'edit', 'shell', 'search'],
      source: overrides.source ?? 'default'
    },
    stopAssertion: {
      gate: overrides.gate ?? 'prd:handed-off',
      ref: overrides.ref ?? 'request:rid-border'
    },
    failureExit: { ...FAILURE_EXIT_REF }
  };
}
