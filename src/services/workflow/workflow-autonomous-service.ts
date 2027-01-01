import { join } from 'node:path';
// was removed with the change-id axis. Path-safety helpers now live
// at `shared/path-safety.ts` if this module ever needs them.
import { WORKSPACE_UNAVAILABLE_NEXT_ACTIONS } from '../../shared/planner-response.js';
import { createRdSwarmPlan, type RdPlanResult } from '../rd/rd-service.js';
import { MAX_WORKERS } from '../rd-swarm/rd-swarm-graph-builder.js';
import { createWorkflowRouterPlan, type WorkflowRouterPlan } from './workflow-router-service.js';
import {
  AUTONOMOUS_CONSTRAINTS,
  createGoalCommand,
  createGoalPackage,
  hasArtifactWorkspace,
  normalizeGoal,
  resolveArtifactWorkspacePath,
  RESUME_ARTIFACTS_INVALID_NEXT_ACTIONS,
  RESUME_ARTIFACTS_MISSING_NEXT_ACTIONS,
  uniqueStrings
} from './workflow-autonomous-helpers.js';
import { createCapabilityPlan } from './workflow-autonomous-capability.js';
import type {
  AutonomousCapabilityPlan,
  AutonomousMvpPackage,
  AutonomousWorkflowPlan,
  AutonomousWorkflowRequest
} from './workflow-autonomous-types.js';

// Re-export the resume validation surface so external callers (CLI,
// tests) keep importing from this module unchanged. The helpers
// (`getResumeRequiredArtifacts`, `getResumeArtifactsStatus`,
// `createResumePlan`) live in the sibling
// `workflow-autonomous-resume-helpers.ts` module — see v2.18.3
// file-split for the rationale. Function signatures and behaviour
// are unchanged (verbatim move).
import {
  getResumeRequiredArtifacts,
  getResumeArtifactsStatus,
  createResumePlan
} from './workflow-autonomous-resume-helpers.js';
export {
  getResumeRequiredArtifacts,
  getResumeArtifactsStatus,
  createResumePlan
} from './workflow-autonomous-resume-helpers.js';

export type {
  AutonomousCapabilityPlan,
  AutonomousGoalCommand,
  AutonomousGoalPackage,
  AutonomousMvpPackage,
  AutonomousResumePlan,
  AutonomousStoragePlan,
  AutonomousWorkflowPlan,
  AutonomousWorkflowRequest,
  CapabilityActivation,
  CapabilityCandidate,
  CapabilityPurpose,
  CapabilitySurface,
  CapabilityTrustLevel
} from './workflow-autonomous-types.js';

function createMvpPackage(
  request: AutonomousWorkflowRequest,
  routePlan: WorkflowRouterPlan,
  rdPlan: RdPlanResult,
  { capabilityPlan, ready }: { capabilityPlan: AutonomousCapabilityPlan; ready: boolean }
): AutonomousMvpPackage {
  return {
    mode: request.mode,
    codeMode: routePlan.codeMode,
    executionMode: 'preview',
    dryRun: true,
    routePolicy: routePlan.routePolicy,
    rdWaveNames: rdPlan.waves.map((wave) => wave.name),
    capabilitySurfaces: [...capabilityPlan.surfaces],
    capabilityCountBySurface: { ...capabilityPlan.surfaceSummary },
    ready
  };
}

interface AutonomousPlans {
  readonly routePlan: WorkflowRouterPlan;
  readonly rdPlan: RdPlanResult;
}

/** Route + RD swarm plans, sharing one workspace-option set. */
function createPlans(
  request: AutonomousWorkflowRequest,
  goal: string,
  maxWorkers: number,
  artifactWorkspacePath: string | undefined
): AutonomousPlans {
  const sharedWorkspaceOptions = {
    ...(artifactWorkspacePath ? { artifactWorkspacePath } : {}),
    ...(request.workspace ? { workspace: request.workspace } : {})
  };
  const routePlan = createWorkflowRouterPlan({
    mode: request.mode,
    ...(request.codeMode !== undefined ? { codeMode: request.codeMode } : {}),
    sessionId: request.sessionId,
    goal,
    maxWorkers,
    dryRun: true,
    ...(request.config ? { config: request.config } : {}),
    ...sharedWorkspaceOptions
  });
  const rdPlan = createRdSwarmPlan({
    skill: 'rd',
    sessionId: request.sessionId,
    goal,
    maxWorkers,
    dryRun: true,
    ...(request.config?.swarmMode !== undefined ? { swarmMode: request.config.swarmMode } : {}),
    executionModelId: routePlan.modeStatus.executionModelId,
    ...sharedWorkspaceOptions
  });
  return { routePlan, rdPlan };
}

/** Merge plan + workspace + resume-artifact reasons into one blocked list. */
function computeBlockedReasons(
  routePlan: WorkflowRouterPlan,
  rdPlan: RdPlanResult,
  available: boolean,
  resumeArtifactsStatus: 'ready' | 'missing' | 'invalid'
): string[] {
  return uniqueStrings([
    ...routePlan.blockedReasons,
    ...rdPlan.blockedReasons,
    ...(available ? [] : ['artifact-workspace-unavailable']),
    ...(resumeArtifactsStatus === 'missing' ? ['resume-artifacts-missing'] : []),
    ...(resumeArtifactsStatus === 'invalid' ? ['resume-artifacts-invalid'] : [])
  ]);
}

/** The user-local storage plan declared by the envelope. */
function buildStoragePlan(
  artifactWorkspacePath: string | undefined,
  memoryBackupPath: string | null
): AutonomousWorkflowPlan['storagePlan'] {
  return {
    scope: 'user-local',
    artifactWorkspacePath: artifactWorkspacePath ?? null,
    memoryBackupPath: memoryBackupPath ?? null
  };
}

/** Resume-artifact status; no workspace means none can exist. */
function resolveResumeStatus(
  available: boolean,
  artifactWorkspacePath: string | undefined,
  sessionId: string,
  goal: string
): 'ready' | 'missing' | 'invalid' {
  if (!available || !artifactWorkspacePath) return 'missing';
  const requiredArtifacts = getResumeRequiredArtifacts(sessionId);
  return getResumeArtifactsStatus(artifactWorkspacePath, requiredArtifacts, sessionId, goal);
}

/** Merge next actions, or the workspace-unavailable set. */
function computeNextActions(
  available: boolean,
  routePlan: WorkflowRouterPlan,
  rdPlan: RdPlanResult,
  resumeArtifactsStatus: 'ready' | 'missing' | 'invalid'
): string[] {
  if (!available) return [...WORKSPACE_UNAVAILABLE_NEXT_ACTIONS];
  return uniqueStrings([
    ...routePlan.nextActions,
    ...rdPlan.nextActions,
    ...(resumeArtifactsStatus === 'missing' ? RESUME_ARTIFACTS_MISSING_NEXT_ACTIONS : []),
    ...(resumeArtifactsStatus === 'invalid' ? RESUME_ARTIFACTS_INVALID_NEXT_ACTIONS : [])
  ]);
}

export function createAutonomousWorkflowPlan(
  request: AutonomousWorkflowRequest
): AutonomousWorkflowPlan {
  // no structural validation gate fires here.
  const goal = normalizeGoal(request.goal);
  const maxWorkers = request.maxWorkers ?? MAX_WORKERS;
  const artifactWorkspacePath = resolveArtifactWorkspacePath(request);
  const memoryBackupPath = artifactWorkspacePath
    ? join(artifactWorkspacePath, '.peaks', 'memory-backups', 'project-memory-primary')
    : null;
  const goalPackage = createGoalPackage(request.sessionId, goal);
  const available = hasArtifactWorkspace(request, artifactWorkspacePath);
  const { routePlan, rdPlan } = createPlans(request, goal, maxWorkers, artifactWorkspacePath);
  const resumeArtifactsStatus = resolveResumeStatus(
    available,
    artifactWorkspacePath,
    request.sessionId,
    goal
  );
  const blockedReasons = computeBlockedReasons(routePlan, rdPlan, available, resumeArtifactsStatus);
  const ready = available && blockedReasons.length === 0;
  const capabilityPlan = createCapabilityPlan(request);
  const mvpPackage = createMvpPackage(request, routePlan, rdPlan, { capabilityPlan, ready });

  return {
    available: ready,
    behavior: ready ? 'ready' : 'preview',
    sessionId: request.sessionId,
    goal,
    mode: request.mode,
    dryRun: true,
    goalPackage,
    goalCommand: createGoalCommand(goalPackage),
    capabilityPlan,
    storagePlan: buildStoragePlan(artifactWorkspacePath, memoryBackupPath),
    routePlan,
    modelAssignments: routePlan.modelAssignments,
    rdPlan,
    resumePlan: createResumePlan(request.sessionId, ready),
    mvpPackage,
    constraints: [...AUTONOMOUS_CONSTRAINTS],
    blockedReasons,
    nextActions: computeNextActions(available, routePlan, rdPlan, resumeArtifactsStatus)
  };
}
