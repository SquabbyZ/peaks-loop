import { type ModelProviderConfig } from '../config/config-types.js';
import { getConfiguredExecutionModelId, getStrongestModelId } from '../config/model-routing.js';
import { getLocalArtifactPath } from '../artifacts/workspace-service.js';
import { createRdSwarmPlan } from '../rd/rd-service.js';
import { MAX_WORKERS } from '../rd-swarm/rd-swarm-graph-builder.js';
import { createTechPlan, getTechStatus } from '../tech/tech-service.js';
// was removed with the change-id axis. Path-safety helpers now live
// at `shared/path-safety.ts` if this module ever needs them.
import { WORKSPACE_UNAVAILABLE_NEXT_ACTIONS } from '../../shared/planner-response.js';
import type {
  CodeMode,
  WorkflowModeStatus,
  WorkflowRouterPlan,
  WorkflowRouterRequest
} from './workflow-router-types.js';
import {
  assertCodeModeAllowed,
  assertSupportedMode,
  createModelAssignments,
  createModelRouting,
  getCodeMode,
  getDecisionProfileSummary,
  getTechPlanBlockedReasons,
  getTechPlanNextActions,
  normalizeGoal,
  uniqueStrings,
  WORKFLOW_CONSTRAINTS
} from './workflow-router-helpers.js';
import { createSoloStepsForMode, createTeamSteps } from './workflow-router-steps.js';

export type {
  CodeMode,
  ModelRole,
  ModelTier,
  WorkflowMode,
  WorkflowModelAssignment,
  WorkflowModelRouting,
  WorkflowModeStatus,
  WorkflowRouterPlan,
  WorkflowRouterRequest,
  WorkflowRouterStep,
  WorkflowRoutePolicy,
  WorkflowStepOwner,
  WorkflowStepStage
} from './workflow-router-types.js';
export { isCodeMode, isWorkflowMode } from './workflow-router-helpers.js';

interface ModeStatusModel {
  readonly executionModelSource: string;
  readonly strongestModelId: string;
}

function createModeStatus(
  economyMode: boolean,
  swarmMode: boolean,
  executionModelId: string,
  { executionModelSource, strongestModelId }: ModeStatusModel
): WorkflowModeStatus {
  const economySummary = economyMode
    ? `Economy mode enabled: code worker and test worker strictly use ${executionModelId} from config providers.`
    : `Economy mode disabled: code worker and test worker use ${strongestModelId}, matching planner/reviewer.`;
  const swarmSummary = swarmMode
    ? 'Swarm mode enabled: peaks-rd coding, unit-test, and peaks-qa quality work must be represented as swarm worker tasks.'
    : 'Swarm mode disabled: swarm worker graph generation is bypassed.';
  return {
    economyModeEnabled: economyMode,
    swarmModeEnabled: swarmMode,
    executionModelId,
    executionModelSource,
    summary: `${economySummary} ${swarmSummary}`
  };
}

interface Routing {
  readonly goal: string;
  readonly maxWorkers: number;
  readonly economyMode: boolean;
  readonly swarmMode: boolean;
  readonly executionModelId: string;
  readonly strongestModelId: string;
  readonly modeStatus: WorkflowModeStatus;
  readonly codeMode: CodeMode | undefined;
  readonly decisionProfile: string;
}

/** Resolve goal, worker target, model routing and mode status. */
function resolveRouting(request: WorkflowRouterRequest): Routing {
  // no structural validation gate fires here.
  const goal = normalizeGoal(request.goal);
  const maxWorkers = request.maxWorkers ?? MAX_WORKERS;
  // Project policy defaults: both flags are opt-outs, so the absence of an
  // explicit `false` means "enabled" (matches the pre-2.0.1 implicit default).
  const economyMode = request.config?.economyMode ?? true;
  const swarmMode = request.config?.swarmMode ?? true;
  // Pre-2.0.1 DEFAULT_CONFIG carried an implicit provider for test fixtures
  // that did not pass `config.providers`; re-supply it only when the caller
  // passed no providers at all.
  const effectiveProviders: ModelProviderConfig = request.config?.providers ?? {
    anthropic: { model: 'claude-opus-4-7' }
  };
  const strongestModelId = getStrongestModelId(request.config as { model?: unknown });
  const executionModelId =
    economyMode !== false ? getConfiguredExecutionModelId(effectiveProviders) : strongestModelId;
  const modeStatus = createModeStatus(economyMode, swarmMode, executionModelId, {
    executionModelSource: economyMode ? 'config.providers' : 'planner-reviewer-strongest-model',
    strongestModelId
  });
  const codeMode = getCodeMode(request.mode, request.codeMode);
  const decisionProfile = getDecisionProfileSummary(request.mode, codeMode);
  return {
    goal,
    maxWorkers,
    economyMode,
    swarmMode,
    executionModelId,
    strongestModelId,
    modeStatus,
    codeMode,
    decisionProfile
  };
}

interface WorkspacePlans {
  readonly techStatus: ReturnType<typeof getTechStatus>;
  readonly techPlan: ReturnType<typeof createTechPlan>;
  readonly rdPlan: ReturnType<typeof createRdSwarmPlan>;
}

/** Tech status + tech plan + RD plan over one workspace-option set. */
function createWorkspacePlans(request: WorkflowRouterRequest, routing: Routing): WorkspacePlans {
  const artifactWorkspacePath =
    request.artifactWorkspacePath ??
    (request.workspace ? getLocalArtifactPath(request.workspace) : undefined);
  const sharedWorkspaceOptions = {
    ...(artifactWorkspacePath ? { artifactWorkspacePath } : {}),
    ...(request.workspace ? { workspace: request.workspace } : {})
  };
  const techStatus = getTechStatus({ sessionId: request.sessionId, ...sharedWorkspaceOptions });
  const techPlan = createTechPlan({
    sessionId: request.sessionId,
    goal: routing.goal,
    swarm: routing.swarmMode,
    dryRun: true,
    ...sharedWorkspaceOptions
  });
  const rdPlan = createRdSwarmPlan({
    skill: 'rd',
    sessionId: request.sessionId,
    goal: routing.goal,
    maxWorkers: routing.maxWorkers,
    swarmMode: routing.swarmMode,
    executionModelId: routing.executionModelId,
    dryRun: true,
    ...sharedWorkspaceOptions
  });
  return { techStatus, techPlan, rdPlan };
}

export function createWorkflowRouterPlan(request: WorkflowRouterRequest): WorkflowRouterPlan {
  assertSupportedMode(request.mode);
  assertCodeModeAllowed(request.mode, request.codeMode);
  const routing = resolveRouting(request);
  const { techStatus, techPlan, rdPlan } = createWorkspacePlans(request, routing);
  const steps = routing.codeMode
    ? createSoloStepsForMode(
        routing.codeMode,
        routing.executionModelId,
        routing.strongestModelId,
        routing.economyMode
      )
    : createTeamSteps(routing.executionModelId, routing.strongestModelId, routing.economyMode);
  const blockedReasons = uniqueStrings([
    ...techStatus.blockedReasons,
    ...getTechPlanBlockedReasons(techPlan),
    ...rdPlan.blockedReasons
  ]);
  const nextActions = blockedReasons.includes('artifact-workspace-unavailable')
    ? [...WORKSPACE_UNAVAILABLE_NEXT_ACTIONS]
    : uniqueStrings([
        ...techStatus.nextActions,
        ...getTechPlanNextActions(techPlan),
        ...rdPlan.nextActions
      ]);
  const { goal, codeMode, decisionProfile, executionModelId, strongestModelId, modeStatus } =
    routing;

  return {
    sessionId: request.sessionId,
    goal,
    mode: request.mode,
    ...(codeMode ? { codeMode } : {}),
    executionMode: 'autonomous',
    decisionProfile,
    dryRun: true,
    routePolicy: request.mode === 'code' ? 'code-broad-multi-model' : 'team-rd-limited-multi-model',
    modelRouting: createModelRouting(steps, executionModelId, strongestModelId),
    modelAssignments: createModelAssignments(steps),
    modeStatus,
    techStatus,
    techPlan,
    rdPlan,
    steps,
    blockedReasons,
    nextActions,
    constraints: [...WORKFLOW_CONSTRAINTS]
  };
}
