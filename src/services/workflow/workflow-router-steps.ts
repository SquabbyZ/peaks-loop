import type { CodeMode, ModelTier, WorkflowRouterStep } from './workflow-router-types.js';
import { annotateSteps, step } from './workflow-router-helpers.js';
function createSoloGovernanceSteps(
  executionModelId: string,
  strongestModelId: string
): WorkflowRouterStep[] {
  return [
    step(
      {
        id: 'code-product-direction',
        stage: 'product-direction',
        owner: 'peaks-code',
        modelTier: 'top-tier',
        reason: 'Product direction needs strong judgment before execution work is delegated.',
        dependsOn: []
      },
      executionModelId,
      strongestModelId
    ),
    step(
      {
        id: 'code-design-direction',
        stage: 'design-direction',
        owner: 'peaks-code',
        modelTier: 'top-tier',
        reason: 'Design direction uses the recommended default before cheaper implementation work.',
        dependsOn: ['code-product-direction']
      },
      executionModelId,
      strongestModelId
    ),
    step(
      {
        id: 'code-tech-direction',
        stage: 'tech-direction',
        owner: 'peaks-tech',
        modelTier: 'top-tier',
        reason:
          'Technical boundaries and approval gates use the recommended default with high-confidence planning.',
        dependsOn: ['code-design-direction']
      },
      executionModelId,
      strongestModelId
    )
  ];
}

function createSoloReviewSteps(
  executionModelId: string,
  strongestModelId: string
): WorkflowRouterStep[] {
  return [
    step(
      {
        id: 'code-tech-review',
        stage: 'tech-review',
        owner: 'peaks-tech',
        modelTier: 'top-tier',
        reason:
          'Tech artifacts and gate decisions require strong review and a recommended default path.',
        dependsOn: ['code-tech-direction']
      },
      executionModelId,
      strongestModelId
    ),
    step(
      {
        id: 'code-rd-planning',
        stage: 'rd-planning',
        owner: 'peaks-rd',
        modelTier: 'top-tier',
        reason:
          'RD task decomposition and acceptance criteria use the recommended default before execution delegation.',
        dependsOn: ['code-tech-review']
      },
      executionModelId,
      strongestModelId
    )
  ];
}

function createSoloExecutionSteps(
  executionModelId: string,
  strongestModelId: string,
  executionTier: ModelTier
): WorkflowRouterStep[] {
  return [
    step(
      {
        id: 'code-coding-execution',
        stage: 'coding-execution',
        owner: 'peaks-rd',
        modelTier: executionTier,
        reason: `Coding and routine refactoring must use the configured execution worker model ${executionModelId}.`,
        dependsOn: ['code-rd-planning']
      },
      executionModelId,
      strongestModelId
    ),
    step(
      {
        id: 'code-unit-test-execution',
        stage: 'unit-test-execution',
        owner: 'peaks-rd',
        modelTier: executionTier,
        reason: `Unit test authoring and focused test runs must use the configured execution worker model ${executionModelId}.`,
        dependsOn: ['code-coding-execution']
      },
      executionModelId,
      strongestModelId
    )
  ];
}

function createSoloQualitySteps(
  executionModelId: string,
  strongestModelId: string
): WorkflowRouterStep[] {
  return [
    step(
      {
        id: 'code-quality-review',
        stage: 'quality-review',
        owner: 'peaks-code',
        modelTier: 'top-tier',
        reason: 'Reducer and final quality gates need strong synthesis and risk review.',
        dependsOn: ['code-unit-test-execution']
      },
      executionModelId,
      strongestModelId
    )
  ];
}

export function createSoloSteps(
  executionModelId: string,
  strongestModelId: string,
  economyMode: boolean
): WorkflowRouterStep[] {
  const executionTier: ModelTier = economyMode === false ? 'top-tier' : 'mid-tier';
  return [
    ...createSoloGovernanceSteps(executionModelId, strongestModelId),
    ...createSoloReviewSteps(executionModelId, strongestModelId),
    ...createSoloExecutionSteps(executionModelId, strongestModelId, executionTier),
    ...createSoloQualitySteps(executionModelId, strongestModelId)
  ];
}

export function createSoloStepsForMode(
  codeMode: CodeMode,
  executionModelId: string,
  strongestModelId: string,
  economyMode: boolean
): WorkflowRouterStep[] {
  return annotateSteps(createSoloSteps(executionModelId, strongestModelId, economyMode), codeMode);
}

function createTeamGovernanceSteps(
  executionModelId: string,
  strongestModelId: string
): WorkflowRouterStep[] {
  return [
    step(
      {
        id: 'team-product-direction',
        stage: 'product-direction',
        owner: 'human',
        modelTier: 'top-tier',
        reason: 'Team product direction should stay on the governed planning path.',
        dependsOn: []
      },
      executionModelId,
      strongestModelId
    ),
    step(
      {
        id: 'team-design-direction',
        stage: 'design-direction',
        owner: 'human',
        modelTier: 'top-tier',
        reason: 'Team design direction should preserve reviewability and accountability.',
        dependsOn: ['team-product-direction']
      },
      executionModelId,
      strongestModelId
    ),
    step(
      {
        id: 'team-tech-direction',
        stage: 'tech-direction',
        owner: 'peaks-tech',
        modelTier: 'top-tier',
        reason: 'Team technical plans should remain strongly governed before RD execution.',
        dependsOn: ['team-design-direction']
      },
      executionModelId,
      strongestModelId
    )
  ];
}

function createTeamReviewSteps(
  executionModelId: string,
  strongestModelId: string
): WorkflowRouterStep[] {
  return [
    step(
      {
        id: 'team-tech-review',
        stage: 'tech-review',
        owner: 'peaks-tech',
        modelTier: 'top-tier',
        reason: 'Team tech approval requires strong review before execution.',
        dependsOn: ['team-tech-direction']
      },
      executionModelId,
      strongestModelId
    ),
    step(
      {
        id: 'team-rd-planning',
        stage: 'rd-planning',
        owner: 'peaks-rd',
        modelTier: 'top-tier',
        reason: 'Team RD task decomposition remains on the governed strongest-model path.',
        dependsOn: ['team-tech-review']
      },
      executionModelId,
      strongestModelId
    )
  ];
}

function createTeamExecutionSteps(
  executionModelId: string,
  strongestModelId: string,
  executionTier: ModelTier
): WorkflowRouterStep[] {
  return [
    step(
      {
        id: 'team-coding-execution',
        stage: 'coding-execution',
        owner: 'peaks-rd',
        modelTier: executionTier,
        reason: `Bounded coding tasks must use the configured execution worker model ${executionModelId}.`,
        dependsOn: ['team-rd-planning']
      },
      executionModelId,
      strongestModelId
    ),
    step(
      {
        id: 'team-unit-test-execution',
        stage: 'unit-test-execution',
        owner: 'peaks-rd',
        modelTier: executionTier,
        reason: `Unit-test tasks must use the configured execution worker model ${executionModelId}.`,
        dependsOn: ['team-coding-execution']
      },
      executionModelId,
      strongestModelId
    )
  ];
}

function createTeamQualitySteps(
  executionModelId: string,
  strongestModelId: string
): WorkflowRouterStep[] {
  return [
    step(
      {
        id: 'team-quality-review',
        stage: 'quality-review',
        owner: 'peaks-rd',
        modelTier: 'top-tier',
        reason: 'Team RD outputs still need reducer and quality review gates.',
        dependsOn: ['team-unit-test-execution']
      },
      executionModelId,
      strongestModelId
    )
  ];
}

export function createTeamSteps(
  executionModelId: string,
  strongestModelId: string,
  economyMode: boolean
): WorkflowRouterStep[] {
  const executionTier: ModelTier = economyMode === false ? 'top-tier' : 'mid-tier';
  return [
    ...createTeamGovernanceSteps(executionModelId, strongestModelId),
    ...createTeamReviewSteps(executionModelId, strongestModelId),
    ...createTeamExecutionSteps(executionModelId, strongestModelId, executionTier),
    ...createTeamQualitySteps(executionModelId, strongestModelId)
  ];
}
