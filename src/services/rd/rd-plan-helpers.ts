/**
 * Small pure helpers for the RD swarm dry-run planner.
 *
 * Split out of `rd-service.ts`: goal normalization, worker-target bounds,
 * artifact-workspace resolution, task-id slicing, and model selection. None
 * of them reads the filesystem, so the planner envelope logic stays in
 * `rd-service.ts` and the target-area scan lives in `rd-plan-target-areas.ts`.
 */
import { getLocalArtifactPath, hasValidArtifactWorkspace } from '../artifacts/workspace-service.js';
import { getConfiguredExecutionModelId } from '../config/model-routing.js';
import type { RdModelRole, RdSwarmPlanRequest, RdWaveName } from './rd-plan-types.js';

/**
 * PRD-002b slice 2 — extract wave-boundary magic numbers so the
 * no-magic-numbers rule stops flagging the swarm-plan slicing math.
 * `8` = wave-size for discovery/planning/unit-test/reducer tail;
 * `16` = start of implementation-candidates band;
 * `5` = quality-gate band size;
 * `3` = padding width for the impl-N task-id.
 */
export const RD_DISCOVERY_PLANNING_WAVE_SIZE = 8;
export const RD_IMPLEMENTATION_BAND_START = 16;
export const RD_FIXED_TASK_BOUNDARY = RD_IMPLEMENTATION_BAND_START;
export const RD_QUALITY_GATE_BAND_SIZE = 5;
export const RD_TASK_ID_PAD_WIDTH = 3;

/**
 * `providers` block (legacy model config lives in
 * `.peaks/preferences.json` per spec §10.4). `buildPlan` is a pure
 * planner function and historically took its execution model from a
 * legacy provider config; with the slim default that field is
 * `undefined`, so `getConfiguredExecutionModelId` would throw. We
 * retain a sensible default here as a literal so the planner remains
 * usable when the caller has not passed an explicit `executionModelId`
 * (unit tests, dry-run previews, the `peaks swarm plan` onboarding
 * path). Production callers that have a real `ocr.llm.model` configured
 * pass it via `request.executionModelId` (or via the legacy
 * preferences.json bridge) and bypass this fallback.
 */
const DEFAULT_EXECUTION_MODEL_ID = 'claude-opus-4-7';

const MIN_SAFE_SWARM_WORKERS = 25;
const MAX_SAFE_SWARM_WORKERS = 80;

export function normalizeGoal(goal: string): string {
  const normalized = goal.trim();
  if (!normalized) {
    throw new Error('Goal must be non-empty');
  }
  return normalized;
}

export function isClearLowRiskGoal(goal: string): boolean {
  return (
    /^fix\b/i.test(goal) && /\b(typo|spelling|comment|docs?|test|lint|format|copy)\b/i.test(goal)
  );
}

export function resolveWorkerTarget(maxWorkers: number): {
  workerTarget: number;
  blockedReasons: string[];
} {
  if (!Number.isInteger(maxWorkers) || maxWorkers < 1) {
    throw new Error('max-workers must be a positive integer');
  }

  if (maxWorkers < MIN_SAFE_SWARM_WORKERS) {
    return { workerTarget: maxWorkers, blockedReasons: ['worker-count-below-target'] };
  }

  if (maxWorkers > MAX_SAFE_SWARM_WORKERS) {
    return { workerTarget: MAX_SAFE_SWARM_WORKERS, blockedReasons: ['worker-count-capped'] };
  }

  return { workerTarget: maxWorkers, blockedReasons: [] };
}

export function resolveArtifactWorkspacePath(
  request: Pick<RdSwarmPlanRequest, 'artifactWorkspacePath' | 'workspace'>
): string | undefined {
  return (
    request.artifactWorkspacePath ??
    (request.workspace ? getLocalArtifactPath(request.workspace) : undefined)
  );
}

export function hasPlannerArtifactWorkspace(
  request: RdSwarmPlanRequest,
  artifactWorkspacePath: string | undefined
): artifactWorkspacePath is string {
  return (
    !!request.workspace &&
    !!artifactWorkspacePath &&
    hasValidArtifactWorkspace(request.workspace, artifactWorkspacePath)
  );
}

export function buildTaskIds(workerTarget: number): string[] {
  const fixed = [
    'rd-discovery-1',
    'rd-discovery-2',
    'rd-discovery-3',
    'rd-discovery-4',
    'rd-discovery-5',
    'rd-discovery-6',
    'rd-discovery-7',
    'rd-discovery-8',
    'rd-planning-1',
    'rd-planning-2',
    'rd-planning-3',
    'rd-planning-4',
    'rd-planning-5',
    'rd-planning-6',
    'rd-planning-7',
    'rd-planning-8',
    'rd-test-1',
    'rd-test-2',
    'rd-test-3',
    'peaks-qa-1',
    'peaks-qa-2',
    'peaks-qa-3',
    'peaks-qa-4',
    'rd-reducer-1'
  ];

  const implementationCount = Math.max(workerTarget - fixed.length, 1);
  const implementation = Array.from(
    { length: implementationCount },
    (_, index) => `rd-impl-${String(index + 1).padStart(RD_TASK_ID_PAD_WIDTH, '0')}`
  );
  return [
    ...fixed.slice(0, RD_FIXED_TASK_BOUNDARY),
    ...implementation,
    ...fixed.slice(RD_FIXED_TASK_BOUNDARY)
  ];
}

export function getTaskModelRole(wave: RdWaveName): RdModelRole {
  return wave === 'implementation candidates' || wave === 'unit-test execution'
    ? 'execution'
    : 'strongest';
}

export function getTaskModelId(
  modelRole: RdModelRole,
  executionModelId: string,
  strongestModelId: string
): string {
  return modelRole === 'execution' ? executionModelId : strongestModelId;
}

export function resolveExecutionModelId(): string {
  try {
    return getConfiguredExecutionModelId(undefined);
  } catch {
    // 2.0.1-bug1: with the slim `~/.peaks/config.json` the legacy
    // `providers` block is gone, so the configured-model lookup is
    // expected to throw. Fall back to the pre-2.0 default so the
    // planner remains usable in unit tests and the dry-run path.
    return DEFAULT_EXECUTION_MODEL_ID;
  }
}
