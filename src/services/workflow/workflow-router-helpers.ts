import type { TechPlanResult } from '../tech/tech-service.js';
import type {
  CodeMode,
  ModelRole,
  WorkflowMode,
  WorkflowModelAssignment,
  WorkflowModelRouting,
  WorkflowRouterStep,
  WorkflowStepStage
} from './workflow-router-types.js';

export const WORKFLOW_CONSTRAINTS = Object.freeze([
  'dry-run-only',
  'requires-swarm-execution-for-rd-and-qa-when-enabled',
  'execution-model-from-config-providers',
  'do-not-launch-agents',
  'do-not-write-artifacts',
  'do-not-mutate-target-repo'
]);

export const EXECUTION_STAGES: readonly WorkflowStepStage[] = [
  'coding-execution',
  'unit-test-execution'
];
export const GUIDED_DECISION_STAGES: readonly WorkflowStepStage[] = [
  'product-direction',
  'design-direction'
];
export const GOVERNED_DECISION_STAGES: readonly WorkflowStepStage[] = [
  'product-direction',
  'design-direction',
  'tech-direction',
  'tech-review'
];

export function isWorkflowMode(mode: string): mode is WorkflowMode {
  return mode === 'code' || mode === 'team';
}

export function assertSupportedMode(mode: string): asserts mode is WorkflowMode {
  if (!isWorkflowMode(mode)) {
    throw new Error('Unsupported workflow mode');
  }
}

export function normalizeGoal(goal: string): string {
  const normalized = goal.trim();
  if (!normalized) {
    throw new Error('Goal must be non-empty');
  }
  return normalized;
}

export function assertCodeModeAllowed(mode: WorkflowMode, codeMode: CodeMode | undefined): void {
  if (mode !== 'code' && codeMode !== undefined) {
    throw new Error('codeMode requires code workflow mode');
  }
}

export function step(
  input: Omit<
    WorkflowRouterStep,
    'dryRunOnly' | 'invokesAgents' | 'writesArtifacts' | 'modelRole' | 'modelId'
  >,
  executionModelId: string,
  strongestModelId: string
): WorkflowRouterStep {
  const modelRole: ModelRole = EXECUTION_STAGES.includes(input.stage) ? 'execution' : 'strongest';
  return {
    ...input,
    modelRole,
    modelId: modelRole === 'execution' ? executionModelId : strongestModelId,
    dryRunOnly: true,
    invokesAgents: false,
    writesArtifacts: false
  };
}

export function isCodeMode(value: string): value is CodeMode {
  return value === 'full-auto' || value === 'guided' || value === 'rnd';
}

export function getDecisionProfileSummary(
  mode: WorkflowMode,
  codeMode: CodeMode | undefined
): string {
  if (mode === 'team') {
    return 'Team mode keeps product and design governance on a human-controlled path while RD execution follows recommended defaults.';
  }

  if (codeMode === 'guided') {
    return 'Guided mode keeps the user in the decision loop for the early recommended defaults, while later execution remains bounded by the routing plan.';
  }

  if (codeMode === 'rnd') {
    return 'R&D mode asks for technical confirmation up front, then applies recommended defaults for implementation, testing, review, and safety checks.';
  }

  return 'Full-auto mode applies recommended defaults for product, design, and tech decisions, then runs the engineering pipeline end to end under routing gates.';
}

export function annotateSteps(
  steps: WorkflowRouterStep[],
  codeMode: CodeMode
): WorkflowRouterStep[] {
  const decisionStages = codeMode === 'guided' ? GUIDED_DECISION_STAGES : GOVERNED_DECISION_STAGES;
  return steps.map((currentStep) => {
    const isDecisionStage = decisionStages.includes(currentStep.stage);
    const reasonPrefix = isDecisionStage
      ? `[${codeMode}] decision stage`
      : '[routed] execution stage';
    return {
      ...currentStep,
      reason: `${reasonPrefix}: ${currentStep.reason}`
    };
  });
}

export function uniqueStrings(values: readonly string[]): string[] {
  return [...new Set(values)];
}

export function createModelRouting(
  steps: readonly WorkflowRouterStep[],
  executionModelId: string,
  strongestModelId: string
): WorkflowModelRouting {
  return {
    strongestModel: {
      modelId: strongestModelId,
      uses: steps.filter((step) => step.modelRole === 'strongest').map((step) => step.stage)
    },
    executionModel: {
      modelId: executionModelId,
      uses: steps.filter((step) => step.modelRole === 'execution').map((step) => step.stage)
    }
  };
}

export function createModelAssignments(
  steps: readonly WorkflowRouterStep[]
): WorkflowModelAssignment[] {
  return steps.map((step) => ({
    stage: step.stage,
    owner: step.owner,
    modelTier: step.modelTier,
    modelRole: step.modelRole,
    modelId: step.modelId
  }));
}

export function getTechPlanBlockedReasons(techPlan: TechPlanResult): string[] {
  return techPlan.available ? techPlan.blockedReasons : techPlan.preview.blockedReasons;
}

export function getTechPlanNextActions(techPlan: TechPlanResult): string[] {
  return [...techPlan.nextActions];
}

export function getCodeMode(
  mode: WorkflowMode,
  codeMode: CodeMode | undefined
): CodeMode | undefined {
  if (mode !== 'code') {
    return undefined;
  }
  if (codeMode === undefined) {
    return 'full-auto';
  }
  if (!isCodeMode(codeMode)) {
    throw new Error('Unsupported code mode');
  }
  return codeMode;
}
