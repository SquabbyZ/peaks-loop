/**
 * Resolve the four-border declaration for a new dispatch from the existing
 * project configuration surfaces: `.peaks/preferences.json` (step/cost caps)
 * and `.peaks/role-registry.json` (role tool face). Invalid values fall back
 * to the finite defaults with a warning; the file is never modified here.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  isValidSubtaskMaxCostUsd,
  isValidSubtaskMaxSteps,
  PREFERENCES_SCHEMA_VERSION
} from '../preferences/preferences-types.js';
import { resolveRoleToolFace } from '../role/role-registry.js';
import {
  BORDERS_VERSION,
  DEFAULT_SUBTASK_MAX_COST_USD,
  DEFAULT_SUBTASK_MAX_STEPS,
  FAILURE_EXIT_REF,
  type DispatchBorders
} from './borders-types.js';

export interface ResolveBordersInput {
  readonly projectRoot: string;
  readonly role: string;
  readonly requestId: string;
  readonly sessionId: string;
}

type PreferencesRaw =
  | { readonly state: 'missing' | 'ok'; readonly raw: Record<string, unknown> }
  | { readonly state: 'corrupt'; readonly message: string };

function readPreferencesRaw(projectRoot: string): PreferencesRaw {
  const file = join(projectRoot, '.peaks', 'preferences.json');
  if (!existsSync(file)) return { state: 'missing', raw: {} };
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    return { state: 'corrupt', message: (error as Error).message };
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { state: 'corrupt', message: 'preferences root must be an object' };
  }
  const raw = parsed as Record<string, unknown>;
  if (raw.schema_version !== PREFERENCES_SCHEMA_VERSION) {
    return {
      state: 'corrupt',
      message: `schema_version must be ${PREFERENCES_SCHEMA_VERSION}`
    };
  }
  return { state: 'ok', raw };
}

function showValue(value: unknown): string {
  return typeof value === 'number' ? String(value) : JSON.stringify(value);
}

function resolveBudget(
  raw: Record<string, unknown>,
  spec: {
    readonly key: 'subtaskMaxSteps' | 'subtaskMaxCostUsd';
    readonly valid: (value: unknown) => boolean;
    readonly fallback: number;
  },
  warnings: string[]
): number {
  const key = spec.key;
  if (!Object.prototype.hasOwnProperty.call(raw, key) || raw[key] === undefined)
    return spec.fallback;
  const value = raw[key];
  if (spec.valid(value)) return value as number;
  warnings.push(
    `BORDERS_CONFIG_INVALID: ${key}=${showValue(value)} is invalid; using default ${spec.fallback}`
  );
  return spec.fallback;
}

/** Default stop gate for a role's dispatch: reuse existing request gates. */
export function resolveDefaultStopGate(role: string): string {
  if (role === 'qa-test-cases-writer') return 'qa:running';
  const isQaVerdict =
    role === 'qa' ||
    role === 'qa-business' ||
    role.startsWith('qa-business-') ||
    role === 'qa-perf' ||
    role === 'qa-security';
  return isQaVerdict ? 'qa:verdict-issued' : 'prd:handed-off';
}

/** Build the complete border declaration plus any configuration warnings. */
export function resolveBordersDeclaration(input: ResolveBordersInput): {
  declaration: DispatchBorders;
  warnings: string[];
} {
  const warnings: string[] = [];
  const prefs = readPreferencesRaw(input.projectRoot);
  let maxSteps = DEFAULT_SUBTASK_MAX_STEPS;
  let maxCostUsd = DEFAULT_SUBTASK_MAX_COST_USD;
  if (prefs.state === 'corrupt') {
    warnings.push(
      `BORDERS_CONFIG_INVALID: preferences.json unreadable (${prefs.message}); ` +
        `using defaults subtaskMaxSteps=${DEFAULT_SUBTASK_MAX_STEPS}, ` +
        `subtaskMaxCostUsd=${DEFAULT_SUBTASK_MAX_COST_USD}`
    );
  } else if (prefs.state === 'ok') {
    maxSteps = resolveBudget(
      prefs.raw,
      {
        key: 'subtaskMaxSteps',
        valid: isValidSubtaskMaxSteps,
        fallback: DEFAULT_SUBTASK_MAX_STEPS
      },
      warnings
    );
    maxCostUsd = resolveBudget(
      prefs.raw,
      {
        key: 'subtaskMaxCostUsd',
        valid: isValidSubtaskMaxCostUsd,
        fallback: DEFAULT_SUBTASK_MAX_COST_USD
      },
      warnings
    );
  }
  const face = resolveRoleToolFace(input.projectRoot, input.role);
  const declaration: DispatchBorders = {
    version: BORDERS_VERSION,
    stepBudget: { maxSteps },
    costBudget: { maxCostUsd },
    toolFace: { role: face.role, allowedTools: face.allowedTools, source: face.source },
    stopAssertion: {
      gate: resolveDefaultStopGate(input.role),
      ref: `request:${input.requestId}`
    },
    failureExit: { ...FAILURE_EXIT_REF }
  };
  return { declaration, warnings };
}
