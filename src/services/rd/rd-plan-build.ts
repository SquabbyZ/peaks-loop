// Plan composition for the RD swarm planner.

import { getStrongestModelId } from '../config/model-routing.js';
import { getTechStatus } from '../tech/tech-service.js';
import {
  isClearLowRiskGoal,
  normalizeGoal,
  resolveArtifactWorkspacePath,
  resolveExecutionModelId,
  resolveWorkerTarget
} from './rd-plan-helpers.js';
import { getConcreteTargetAreas } from './rd-plan-target-areas.js';
import { withStandardsOverlay, type StandardsOverlay } from './rd-plan-standards.js';
import {
  buildNonSwarmPlan,
  buildTechBlockedPlan,
  buildWorkerBelowTargetPlan,
  type RdPlanBase
} from './rd-plan-blocked.js';
import type { RdPlanResult, RdSwarmPlanRequest } from './rd-plan-types.js';
import {
  buildConflictGroups,
  buildPlanOutputs,
  buildTasks,
  buildWaveSlices
} from './rd-plan-waves.js';

function buildPlanBase(
  request: RdSwarmPlanRequest,
  plan: {
    goal: string;
    swarmMode: boolean;
    workerTarget: number;
    blockedReasons: string[];
    techStatus: { status: RdPlanBase['techStatus'] };
    standardsOverlay: StandardsOverlay;
  }
): RdPlanBase {
  const { goal, swarmMode, workerTarget, blockedReasons, techStatus, standardsOverlay } = plan;
  const requiresTechApproval = request.requiresTechApproval ?? !isClearLowRiskGoal(goal);
  return {
    sessionId: request.sessionId,
    goal,
    swarmMode,
    workerTarget,
    artifactRoot: 'rd/swarm',
    requiresTechApproval,
    techStatus: techStatus.status,
    techGateSkipped: !requiresTechApproval,
    blockedReasons,
    standardsOverlay
  };
}

interface PlanSetup {
  readonly goal: string;
  readonly swarmMode: boolean;
  readonly executionModelId: string;
  readonly strongestModelId: string;
  readonly workerTarget: number;
  readonly blockedReasons: string[];
  readonly artifactWorkspacePath: string | undefined;
  readonly artifactRoot: string;
  readonly techStatus: ReturnType<typeof getTechStatus>;
  readonly requiresTechApproval: boolean;
  readonly techGateSkipped: boolean;
  readonly standardsOverlay: StandardsOverlay;
  readonly base: RdPlanBase;
}

/** Resolve the plan's inputs, tech status and refusal base. */
function derivePlanSetup(
  request: RdSwarmPlanRequest,
  standardsOverlay: StandardsOverlay
): PlanSetup {
  const goal = normalizeGoal(request.goal);
  const swarmMode = request.swarmMode ?? true;
  const executionModelId = request.executionModelId?.trim() || resolveExecutionModelId();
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
  const base = buildPlanBase(request, {
    goal,
    swarmMode,
    workerTarget,
    blockedReasons,
    techStatus,
    standardsOverlay
  });
  return {
    goal,
    swarmMode,
    executionModelId,
    strongestModelId,
    workerTarget,
    blockedReasons,
    artifactWorkspacePath,
    artifactRoot,
    techStatus,
    requiresTechApproval,
    techGateSkipped: !requiresTechApproval,
    standardsOverlay,
    base
  };
}

export type PlanDraft = Omit<Extract<RdPlanResult, { available: true }>, 'available'>;

/** The non-swarm / tech-blocked / below-target refusals. */
function planRefusal(setup: PlanSetup): PlanDraft | null {
  if (!setup.swarmMode) return buildNonSwarmPlan(setup.base);
  if (setup.requiresTechApproval && setup.techStatus.status !== 'approved') {
    return buildTechBlockedPlan(setup.base);
  }
  if (setup.blockedReasons.includes('worker-count-below-target')) {
    return buildWorkerBelowTargetPlan(setup.base);
  }
  return null;
}

export function buildPlan(
  request: RdSwarmPlanRequest,
  standardsOverlay: StandardsOverlay
): PlanDraft {
  const setup = derivePlanSetup(request, standardsOverlay);
  const refusal = planRefusal(setup);
  if (refusal !== null) return refusal;

  const concreteTargetAreas = getConcreteTargetAreas(
    request,
    setup.artifactWorkspacePath,
    setup.techStatus.status === 'approved'
  );
  const { waves, waveDependencies, taskIds } = buildWaveSlices(setup.workerTarget);
  const tasks = buildTasks({
    taskIds,
    goal: setup.goal,
    artifactRoot: setup.artifactRoot,
    concreteTargetAreas,
    waveDependencies,
    executionModelId: setup.executionModelId,
    strongestModelId: setup.strongestModelId
  });
  const conflictGroups = buildConflictGroups(waves);

  return {
    sessionId: request.sessionId,
    goal: setup.goal,
    swarmMode: setup.swarmMode,
    workerTarget: setup.workerTarget,
    waves,
    tasks,
    conflictGroups,
    artifactRoot: setup.artifactRoot,
    outputs: buildPlanOutputs(waves, tasks),
    gateStatus: withStandardsOverlay(
      {
        techApprovalRequired: setup.requiresTechApproval,
        techStatus: setup.techStatus.status,
        ...(setup.techGateSkipped
          ? { skipReason: 'tech-gate-skipped-clear-implementation-path' as const }
          : {})
      },
      setup.standardsOverlay
    ),
    blockedReasons: setup.blockedReasons,
    nextActions:
      setup.blockedReasons.length > 0
        ? ['Lower max-workers to match the current change scope or accept the capped target.']
        : []
  };
}
