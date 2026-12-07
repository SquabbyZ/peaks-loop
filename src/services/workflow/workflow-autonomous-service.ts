import { join } from 'node:path';
// was removed with the change-id axis. Path-safety helpers now live
// at `shared/path-safety.ts` if this module ever needs them.
import { WORKSPACE_UNAVAILABLE_NEXT_ACTIONS } from '../../shared/planner-response.js';
import { createCapabilityMapPlan } from '../recommendations/capability-map-service.js';
import type { CapabilityItemType } from '../recommendations/recommendation-types.js';
import { createRdSwarmPlan, type RdPlanResult } from '../rd/rd-service.js';
import { createWorkflowRouterPlan, type WorkflowRouterPlan } from './workflow-router-service.js';
import {
  AUTONOMOUS_CONSTRAINTS,
  CAPABILITY_SURFACES,
  createCapabilitySurfaceSummary,
  createGoalCommand,
  createGoalPackage,
  getCapabilityActivation,
  getCapabilitySurface,
  hasArtifactWorkspace,
  normalizeGoal,
  resolveArtifactWorkspacePath,
  RESUME_ARTIFACTS_INVALID_NEXT_ACTIONS,
  RESUME_ARTIFACTS_MISSING_NEXT_ACTIONS,
  uniqueStrings
} from './workflow-autonomous-helpers.js';
import type {
  AutonomousCapabilityPlan,
  AutonomousMvpPackage,
  AutonomousWorkflowPlan,
  AutonomousWorkflowRequest,
  CapabilityCandidate,
  CapabilityPurpose,
  CapabilityTrustLevel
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

function getCapabilityTrustLevel(sourceId: string): CapabilityTrustLevel {
  if (sourceId === 'skills/*/SKILL.md' || sourceId === 'local-peaks-skills') {
    return 'local';
  }

  if (
    sourceId.startsWith('everything-claude-code') ||
    sourceId.startsWith('ruflo-') ||
    sourceId === 'superpowers' ||
    sourceId === 'openspec' ||
    sourceId === 'gstack' ||
    sourceId === 'impeccable' ||
    sourceId === 'andrej-karpathy-skills' ||
    sourceId === 'mattpocock-skills'
  ) {
    return 'user-curated';
  }

  return 'third-party';
}

function getCapabilityPurpose(item: {
  category: string;
  itemType: CapabilityItemType;
}): CapabilityPurpose {
  switch (item.category) {
    case 'browser-validation':
    case 'browser-debug':
    case 'design-context':
    case 'code-search':
    case 'database-inspection':
    case 'browser-agent':
    case 'docs-lookup':
    case 'design-source':
    case 'code-review':
    case 'security-review':
    case 'coding-standards':
    case 'worker-guidance':
    case 'memory':
    case 'context-management':
    case 'ui-components':
    case 'spec-workflow':
    case 'repo-intelligence':
    case 'openspec':
    case 'workflow-methodology':
    case 'workflow-reference':
    case 'workflow-guidance':
    case 'product-guidance':
    case 'design-reference':
    case 'ui-reference':
    case 'engineering-guidance':
    case 'typescript-guidance':
    case 'quality-guidance':
    case 'skill-pack':
    case 'external-skill':
    case 'design-critique':
    case 'design-guidance':
    case 'cloud-skill-pack':
      return item.category;
    default:
      return item.itemType === 'mcp' ? 'docs-lookup' : 'workflow-guidance';
  }
}

function createCapabilityPlan(request: AutonomousWorkflowRequest): AutonomousCapabilityPlan {
  const catalogPlan = createCapabilityMapPlan({
    installedCapabilityIds: request.workspace?.installedCapabilityIds ?? []
  });
  const surfaceSummary = createCapabilitySurfaceSummary();
  const candidates: CapabilityCandidate[] = catalogPlan.items.map((item) => {
    const surface = getCapabilitySurface(item.itemType);
    const availability = catalogPlan.availability.find(
      (availability) => availability.capabilityId === item.capabilityId
    );

    surfaceSummary[surface] += 1;
    return {
      id: item.capabilityId,
      source: item.sourceId,
      purpose: getCapabilityPurpose(item),
      surface,
      kind: surface,
      sourceType: item.itemType,
      trustLevel: getCapabilityTrustLevel(item.sourceId),
      activation: getCapabilityActivation(availability?.status ?? 'unknown', item.itemType),
      risk: [item.riskLevel] as const
    };
  });

  candidates.push({
    id: 'local-peaks-skills',
    source: 'skills/*/SKILL.md',
    purpose: 'workflow-methodology',
    surface: 'skill',
    kind: 'skill',
    sourceType: 'skill',
    trustLevel: 'local',
    activation: 'available',
    risk: ['local-skill-boundary-misuse'] as const
  });
  surfaceSummary.skill += 1;

  return {
    sources: uniqueStrings([
      'docs/accessRepo.md',
      'docs/mcpServer.md',
      'skills/*/SKILL.md',
      ...catalogPlan.sources.map((source) => source.sourceId)
    ]),
    policy: [
      'reuse-curated-capabilities-before-custom-build',
      'plan-capability-use-before-activation',
      'require-explicit-approval-for-install-credentials-network-or-settings-mutation'
    ],
    candidates,
    surfaces: [...CAPABILITY_SURFACES],
    surfaceSummary
  };
}

function createMvpPackage(
  request: AutonomousWorkflowRequest,
  routePlan: WorkflowRouterPlan,
  rdPlan: RdPlanResult,
  capabilityPlan: AutonomousCapabilityPlan,
  ready: boolean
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

export function createAutonomousWorkflowPlan(
  request: AutonomousWorkflowRequest
): AutonomousWorkflowPlan {
  // no structural validation gate fires here.
  const goal = normalizeGoal(request.goal);
  const maxWorkers = request.maxWorkers ?? 40;
  const artifactWorkspacePath = resolveArtifactWorkspacePath(request);
  const memoryBackupPath = artifactWorkspacePath
    ? join(artifactWorkspacePath, '.peaks', 'memory-backups', 'project-memory-primary')
    : null;
  const sharedWorkspaceOptions = {
    ...(artifactWorkspacePath ? { artifactWorkspacePath } : {}),
    ...(request.workspace ? { workspace: request.workspace } : {})
  };
  const goalPackage = createGoalPackage(request.sessionId, goal);
  const available = hasArtifactWorkspace(request, artifactWorkspacePath);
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
  const requiredArtifacts = getResumeRequiredArtifacts(request.sessionId);
  const resumeArtifactsStatus =
    available && artifactWorkspacePath
      ? getResumeArtifactsStatus(artifactWorkspacePath, requiredArtifacts, request.sessionId, goal)
      : 'missing';
  const blockedReasons = uniqueStrings([
    ...routePlan.blockedReasons,
    ...rdPlan.blockedReasons,
    ...(available ? [] : ['artifact-workspace-unavailable']),
    ...(resumeArtifactsStatus === 'missing' ? ['resume-artifacts-missing'] : []),
    ...(resumeArtifactsStatus === 'invalid' ? ['resume-artifacts-invalid'] : [])
  ]);
  const ready = available && blockedReasons.length === 0;
  const capabilityPlan = createCapabilityPlan(request);
  const mvpPackage = createMvpPackage(request, routePlan, rdPlan, capabilityPlan, ready);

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
    storagePlan: {
      scope: 'user-local',
      artifactWorkspacePath: artifactWorkspacePath ?? null,
      memoryBackupPath: memoryBackupPath ?? null
    },
    routePlan,
    modelAssignments: routePlan.modelAssignments,
    rdPlan,
    resumePlan: createResumePlan(request.sessionId, ready),
    mvpPackage,
    constraints: [...AUTONOMOUS_CONSTRAINTS],
    blockedReasons,
    nextActions: available
      ? uniqueStrings([
          ...routePlan.nextActions,
          ...rdPlan.nextActions,
          ...(resumeArtifactsStatus === 'missing' ? RESUME_ARTIFACTS_MISSING_NEXT_ACTIONS : []),
          ...(resumeArtifactsStatus === 'invalid' ? RESUME_ARTIFACTS_INVALID_NEXT_ACTIONS : [])
        ])
      : [...WORKSPACE_UNAVAILABLE_NEXT_ACTIONS]
  };
}
