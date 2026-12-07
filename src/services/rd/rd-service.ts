import { WORKSPACE_UNAVAILABLE_NEXT_ACTIONS } from '../../shared/planner-response.js';
import { hasPlannerArtifactWorkspace, resolveArtifactWorkspacePath } from './rd-plan-helpers.js';
import { buildStandardsOverlay } from './rd-plan-standards.js';
import type { RdPlanResult, RdSwarmPlanRequest } from './rd-plan-types.js';
import { runStrategicStage, type RunStrategicInput } from './strategic-stage.js';
import { runTacticalStage, type RunTacticalInput } from './tactical-stage.js';
import { buildPlan } from './rd-plan-build.js';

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
