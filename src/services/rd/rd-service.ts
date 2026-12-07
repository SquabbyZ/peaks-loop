import { WORKSPACE_UNAVAILABLE_NEXT_ACTIONS } from '../../shared/planner-response.js';
import { getStrongestModelId } from '../config/model-routing.js';
import { getTechStatus } from '../tech/tech-service.js';
import {
  RD_DISCOVERY_PLANNING_WAVE_SIZE,
  RD_IMPLEMENTATION_BAND_START,
  RD_QUALITY_GATE_BAND_SIZE,
  buildTaskIds,
  getTaskModelId,
  getTaskModelRole,
  hasPlannerArtifactWorkspace,
  isClearLowRiskGoal,
  normalizeGoal,
  resolveArtifactWorkspacePath,
  resolveExecutionModelId,
  resolveWorkerTarget
} from './rd-plan-helpers.js';
import {
  getConcreteTargetAreas,
  hasConcreteTargetAreas,
  selectConcreteTargetArea
} from './rd-plan-target-areas.js';
import {
  buildStandardsOverlay,
  withStandardsOverlay,
  type StandardsOverlay
} from './rd-plan-standards.js';
import {
  buildNonSwarmPlan,
  buildTechBlockedPlan,
  buildWorkerBelowTargetPlan,
  type RdPlanBase
} from './rd-plan-blocked.js';
import type {
  RdConflictGroup,
  RdPlanResult,
  RdSwarmPlanRequest,
  RdTask,
  RdWave,
  RdWaveName
} from './rd-plan-types.js';
import { runStrategicStage, type RunStrategicInput } from './strategic-stage.js';
import { runTacticalStage, type RunTacticalInput } from './tactical-stage.js';

/**
 * Plan 3 — sub-stage entry points (strategic + tactical).
 * The existing `createRdSwarmPlan` / swarm-planner surface is unchanged;
 * these thin re-exports give callers a single-import path into the
 * strategic + tactical sub-stages.
 */
export const runStrategic = runStrategicStage;
export const runTactical = runTacticalStage;
export type { RunStrategicInput, RunTacticalInput };

export type {
  RdSkill,
  RdWaveName,
  RdModelRole,
  RdSwarmPlanRequest,
  RdTask,
  RdWave,
  RdConflictGroup,
  RdPlanResult
} from './rd-plan-types.js';

function buildPlan(
  request: RdSwarmPlanRequest,
  standardsOverlay: StandardsOverlay
): Omit<Extract<RdPlanResult, { available: true }>, 'available'> {
  // no structural validation gate fires here.
  const goal = normalizeGoal(request.goal);
  const swarmMode = request.swarmMode ?? true;
  const executionModelId = request.executionModelId?.trim() || resolveExecutionModelId();
  // model is resolved dynamically (config.model → env-var fallback).
  const strongestModelId = getStrongestModelId();
  const { workerTarget, blockedReasons } = resolveWorkerTarget(request.maxWorkers);
  const artifactWorkspacePath = resolveArtifactWorkspacePath(request);
  const artifactRoot = 'rd/swarm';
  const techStatus = getTechStatus({
    sessionId: request.sessionId,
    ...(artifactWorkspacePath ? { artifactWorkspacePath } : {}),
    ...(request.workspace ? { workspace: request.workspace } : {})
  });
  const requiresTechApproval = request.requiresTechApproval ?? !isClearLowRiskGoal(goal);
  const techGateSkipped = !requiresTechApproval;
  const base: RdPlanBase = {
    sessionId: request.sessionId,
    goal,
    swarmMode,
    workerTarget,
    artifactRoot,
    requiresTechApproval,
    techStatus: techStatus.status,
    techGateSkipped,
    blockedReasons,
    standardsOverlay
  };

  if (!swarmMode) {
    return buildNonSwarmPlan(base);
  }

  if (requiresTechApproval && techStatus.status !== 'approved') {
    return buildTechBlockedPlan(base);
  }

  if (blockedReasons.includes('worker-count-below-target')) {
    return buildWorkerBelowTargetPlan(base);
  }

  const taskIds = buildTaskIds(workerTarget);
  const concreteTargetAreas = getConcreteTargetAreas(
    request,
    artifactWorkspacePath,
    techStatus.status === 'approved'
  );
  const discoveryTaskIds = taskIds.slice(0, RD_DISCOVERY_PLANNING_WAVE_SIZE);
  const planningTaskIds = taskIds.slice(
    RD_DISCOVERY_PLANNING_WAVE_SIZE,
    RD_IMPLEMENTATION_BAND_START
  );
  const implementationTaskIds = taskIds.slice(
    RD_IMPLEMENTATION_BAND_START,
    taskIds.length - RD_DISCOVERY_PLANNING_WAVE_SIZE
  );
  const unitTestTaskIds = taskIds.slice(
    taskIds.length - RD_DISCOVERY_PLANNING_WAVE_SIZE,
    taskIds.length - RD_QUALITY_GATE_BAND_SIZE
  );
  const qualityTaskIds = taskIds.slice(
    taskIds.length - RD_QUALITY_GATE_BAND_SIZE,
    taskIds.length - 1
  );
  const reducerTaskIds = taskIds.slice(taskIds.length - 1);

  const waves: RdWave[] = [
    { name: 'discovery', taskIds: [...discoveryTaskIds] },
    { name: 'planning', taskIds: [...planningTaskIds] },
    { name: 'implementation candidates', taskIds: [...implementationTaskIds] },
    { name: 'unit-test execution', taskIds: [...unitTestTaskIds] },
    { name: 'quality gates', taskIds: [...qualityTaskIds] },
    { name: 'reducer', taskIds: [...reducerTaskIds] }
  ];

  const waveDependencies: Record<RdWaveName, string[]> = {
    discovery: [],
    planning: discoveryTaskIds,
    'implementation candidates': planningTaskIds,
    'unit-test execution': implementationTaskIds,
    'quality gates': unitTestTaskIds,
    reducer: qualityTaskIds
  };

  const tasks: RdTask[] = taskIds.map((taskId, index): RdTask => {
    const wave: RdWaveName =
      index < RD_DISCOVERY_PLANNING_WAVE_SIZE
        ? 'discovery'
        : index < RD_IMPLEMENTATION_BAND_START
          ? 'planning'
          : index < taskIds.length - RD_DISCOVERY_PLANNING_WAVE_SIZE
            ? 'implementation candidates'
            : index < taskIds.length - RD_QUALITY_GATE_BAND_SIZE
              ? 'unit-test execution'
              : index < taskIds.length - 1
                ? 'quality gates'
                : 'reducer';
    const briefPath = `rd/swarm/workers/${taskId}/brief.md`;
    const implementationIndex = index - RD_IMPLEMENTATION_BAND_START;
    const targetArea =
      wave === 'implementation candidates' && hasConcreteTargetAreas(concreteTargetAreas)
        ? selectConcreteTargetArea(concreteTargetAreas, implementationIndex)
        : `area-${wave}`;
    const modelRole = getTaskModelRole(wave);
    return {
      taskId,
      wave,
      workerKind: taskId,
      purpose: `${taskId.replace(/^rd-/, '').replace(/-/g, ' ')} for ${goal}`,
      modelRole,
      modelId: getTaskModelId(modelRole, executionModelId, strongestModelId),
      inputs: [goal, artifactRoot],
      outputs: [briefPath] as [string, ...string[]],
      dependsOn: [...waveDependencies[wave]],
      conflictGroup: `group-${wave.replace(/\s+/g, '-')}`,
      targetArea,
      expectedEvidence:
        wave === 'reducer'
          ? 'reducer-report.md'
          : wave === 'implementation candidates'
            ? `${taskId}-patch-summary.md`
            : wave === 'unit-test execution'
              ? `${taskId}-test-command-result.md`
              : wave === 'quality gates'
                ? `${taskId}-qa-review.md`
                : `${taskId}.md`
    };
  });

  const conflictGroups: RdConflictGroup[] = waves.map((wave) => ({
    groupId: `group-${wave.name.replace(/\s+/g, '-')}`,
    ownedPaths: wave.taskIds.map((taskId) => `rd/swarm/workers/${taskId}/brief.md`),
    parallelismPolicy: wave.taskIds.length > 1 ? 'parallel' : 'sequential',
    reason: `${wave.name} work is isolated by worker output path`
  }));

  return {
    sessionId: request.sessionId,
    goal,
    swarmMode,
    workerTarget,
    waves,
    tasks,
    conflictGroups,
    artifactRoot,
    outputs: {
      taskGraph: 'rd/swarm/task-graph.json',
      waveManifests: waves.map(
        (_wave, index) => `rd/swarm/waves/wave-${index + 1}-${_wave.name}.json`
      ),
      workerBriefs: tasks.map((task) => task.outputs[0]),
      reducerReport: 'rd/swarm/reducer-report.md'
    },
    gateStatus: withStandardsOverlay(
      {
        techApprovalRequired: requiresTechApproval,
        techStatus: techStatus.status,
        ...(techGateSkipped
          ? { skipReason: 'tech-gate-skipped-clear-implementation-path' as const }
          : {})
      },
      standardsOverlay
    ),
    blockedReasons,
    nextActions:
      blockedReasons.length > 0
        ? ['Lower max-workers to match the current change scope or accept the capped target.']
        : []
  };
}

export function createRdSwarmPlan(request: RdSwarmPlanRequest): RdPlanResult {
  if (request.skill !== 'rd') {
    throw new Error('Unsupported skill');
  }

  const standardsOverlay = buildStandardsOverlay(request);
  const result = buildPlan(request, standardsOverlay);
  const artifactWorkspacePath = resolveArtifactWorkspacePath(request);

  if (!hasPlannerArtifactWorkspace(request, artifactWorkspacePath)) {
    return {
      available: false,
      behavior: 'preview',
      reason: 'artifact-workspace-unavailable',
      swarmMode: result.swarmMode,
      workerTarget: result.workerTarget,
      waves: result.waves,
      tasks: result.tasks,
      conflictGroups: result.conflictGroups,
      artifactRoot: result.artifactRoot,
      outputs: result.outputs,
      gateStatus: result.gateStatus,
      blockedReasons: result.blockedReasons,
      nextActions: [...WORKSPACE_UNAVAILABLE_NEXT_ACTIONS]
    };
  }

  const blockedReason = result.blockedReasons[0];
  if (blockedReason) {
    return {
      available: false,
      behavior: 'blocked',
      reason: blockedReason,
      swarmMode: result.swarmMode,
      workerTarget: result.workerTarget,
      waves: result.waves,
      tasks: result.tasks,
      conflictGroups: result.conflictGroups,
      artifactRoot: result.artifactRoot,
      outputs: result.outputs,
      gateStatus: result.gateStatus,
      blockedReasons: result.blockedReasons,
      nextActions: result.nextActions
    };
  }

  return {
    available: true,
    ...result
  };
}
