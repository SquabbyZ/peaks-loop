import { type ModelProviderConfig } from '../config/config-types.js';
import { getConfiguredExecutionModelId, getStrongestModelId } from '../config/model-routing.js';
import { getLocalArtifactPath } from '../artifacts/workspace-service.js';
import { createRdSwarmPlan } from '../rd/rd-service.js';
import { createTechPlan, getTechStatus } from '../tech/tech-service.js';
// was removed with the change-id axis. Path-safety helpers now live
// at `shared/path-safety.ts` if this module ever needs them.
import { WORKSPACE_UNAVAILABLE_NEXT_ACTIONS } from '../../shared/planner-response.js';
import type {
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

function createModeStatus(
  economyMode: boolean,
  swarmMode: boolean,
  executionModelId: string,
  executionModelSource: string,
  strongestModelId: string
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

export function createWorkflowRouterPlan(request: WorkflowRouterRequest): WorkflowRouterPlan {
  assertSupportedMode(request.mode);
  assertCodeModeAllowed(request.mode, request.codeMode);
  // no structural validation gate fires here.
  const goal = normalizeGoal(request.goal);
  const maxWorkers = request.maxWorkers ?? 40;
  // Slice 2.0.1-bug1 round 3: project policy defaults. The slim 2.0.1 DEFAULT_CONFIG
  // so we cannot fall back to `DEFAULT_CONFIG.economyMode` / `swarmMode` here. Both
  // flags are project-policy opt-outs: the absence of an explicit `false` means
  // "enabled" (matches the pre-2.0.1 implicit default).
  const economyMode = request.config?.economyMode ?? true;
  const swarmMode = request.config?.swarmMode ?? true;
  // Pre-2.0.1 DEFAULT_CONFIG carried an implicit provider for test fixtures
  // that did not pass `config.providers`. The slim DEFAULT_CONFIG removed that
  // field, so we re-supply it here only when the caller did not pass any
  // providers at all. An explicit empty object (`config: { providers: {} }`)
  // still surfaces the "must be configured" error from
  // `getConfiguredExecutionModelId`.
  const effectiveProviders: ModelProviderConfig = request.config?.providers ?? {
    anthropic: { model: 'claude-opus-4-7' }
  };
  // planner/reviewer model is now resolved via `getStrongestModelId`,
  // which reads `config.model` (if present) or falls back to the
  // env-var-overridable default. This decouples the strongest-model
  // pick from any specific vendor constant.
  const strongestModelId = getStrongestModelId(request.config as { model?: unknown });
  const executionModelId =
    economyMode !== false ? getConfiguredExecutionModelId(effectiveProviders) : strongestModelId;
  const modeStatus = createModeStatus(
    economyMode,
    swarmMode,
    executionModelId,
    economyMode ? 'config.providers' : 'planner-reviewer-strongest-model',
    strongestModelId
  );
  const codeMode = getCodeMode(request.mode, request.codeMode);
  const decisionProfile = getDecisionProfileSummary(request.mode, codeMode);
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
    goal,
    swarm: swarmMode,
    dryRun: true,
    ...sharedWorkspaceOptions
  });
  const rdPlan = createRdSwarmPlan({
    skill: 'rd',
    sessionId: request.sessionId,
    goal,
    maxWorkers,
    swarmMode,
    executionModelId,
    dryRun: true,
    ...sharedWorkspaceOptions
  });
  const steps = codeMode
    ? createSoloStepsForMode(codeMode, executionModelId, strongestModelId, economyMode)
    : createTeamSteps(executionModelId, strongestModelId, economyMode);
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
