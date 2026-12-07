import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { WORKSPACE_UNAVAILABLE_NEXT_ACTIONS } from '../../shared/planner-response.js';
import type { WorkspaceConfig } from '../config/config-types.js';
import { isValidArtifactFile, readTechArtifactFile } from './tech-service-artifacts.js';
import { TECH_REQUIRED_ARTIFACTS } from './tech-service-constants.js';
import type { TechStatus } from './tech-service-types.js';
import {
  architectureRoot,
  architectureRootAbs,
  hasPlannerArtifactWorkspace,
  isEscapedArchitectureRoot
} from './tech-service-workspace.js';

export type {
  TechPlanGraph,
  TechPlanPreview,
  TechPlanRequest,
  TechPlanResult,
  TechStatus,
  TechStatusValue,
  TechTask,
  TechWave,
  TechWaveName
} from './tech-service-types.js';

export { TECH_REQUIRED_ARTIFACTS } from './tech-service-constants.js';
export { createTechPlan } from './tech-service-plan.js';

export function getTechStatus(options: {
  sessionId: string;
  artifactWorkspacePath?: string;
  workspace?: WorkspaceConfig;
}): TechStatus {
  // no structural validation gate fires here.
  const artifactRoot = architectureRoot();

  if (!options.artifactWorkspacePath) {
    return {
      sessionId: options.sessionId,
      status: 'unavailable',
      artifactRoot,
      requiredArtifacts: [...TECH_REQUIRED_ARTIFACTS],
      missingArtifacts: [...TECH_REQUIRED_ARTIFACTS],
      approvalRecord: null,
      blockedReasons: ['artifact-workspace-unavailable'],
      nextActions: [...WORKSPACE_UNAVAILABLE_NEXT_ACTIONS]
    };
  }

  if (!hasPlannerArtifactWorkspace(options.artifactWorkspacePath, options.workspace)) {
    return {
      sessionId: options.sessionId,
      status: 'unavailable',
      artifactRoot,
      requiredArtifacts: [...TECH_REQUIRED_ARTIFACTS],
      missingArtifacts: [...TECH_REQUIRED_ARTIFACTS],
      approvalRecord: null,
      blockedReasons: ['artifact-workspace-unavailable'],
      nextActions: [...WORKSPACE_UNAVAILABLE_NEXT_ACTIONS]
    };
  }

  const rootPath = architectureRootAbs(options.artifactWorkspacePath, options.sessionId);
  const approvalRecord = 'rd/architecture/tech-approval-record.md';
  if (isEscapedArchitectureRoot(rootPath, options.artifactWorkspacePath)) {
    return {
      sessionId: options.sessionId,
      status: 'blocked',
      artifactRoot,
      requiredArtifacts: [...TECH_REQUIRED_ARTIFACTS],
      missingArtifacts: [...TECH_REQUIRED_ARTIFACTS],
      approvalRecord: null,
      blockedReasons: ['tech-artifacts-missing'],
      nextActions: [
        'Run peaks tech plan --dry-run, then persist and review the required tech artifacts.'
      ]
    };
  }

  const missingArtifacts = TECH_REQUIRED_ARTIFACTS.filter(
    (artifact) => !existsSync(join(rootPath, artifact)) || !isValidArtifactFile(rootPath, artifact)
  );

  if (missingArtifacts.length === 1 && missingArtifacts[0] === 'tech-approval-record.md') {
    return {
      sessionId: options.sessionId,
      status: 'blocked',
      artifactRoot,
      requiredArtifacts: [...TECH_REQUIRED_ARTIFACTS],
      missingArtifacts,
      approvalRecord: null,
      blockedReasons: ['tech-approval-missing'],
      nextActions: ['Create tech-approval-record.md with status: approved after review.']
    };
  }

  if (missingArtifacts.length > 0) {
    return {
      sessionId: options.sessionId,
      status: missingArtifacts.length === TECH_REQUIRED_ARTIFACTS.length ? 'missing' : 'blocked',
      artifactRoot,
      requiredArtifacts: [...TECH_REQUIRED_ARTIFACTS],
      missingArtifacts,
      approvalRecord: missingArtifacts.includes('tech-approval-record.md') ? null : approvalRecord,
      blockedReasons: ['tech-artifacts-missing'],
      nextActions: [
        'Run peaks tech plan --dry-run, then persist and review the required tech artifacts.'
      ]
    };
  }

  const approvalContent = readTechArtifactFile(rootPath, 'tech-approval-record.md');
  if (approvalContent === null) {
    return {
      sessionId: options.sessionId,
      status: 'blocked',
      artifactRoot,
      requiredArtifacts: [...TECH_REQUIRED_ARTIFACTS],
      missingArtifacts,
      approvalRecord,
      blockedReasons: ['tech-approval-unreadable'],
      nextActions: ['Ensure tech-approval-record.md is readable and contains status: approved.']
    };
  }

  if (!approvalContent.split(/\r?\n/).some((line) => line.trim() === 'status: approved')) {
    return {
      sessionId: options.sessionId,
      status: 'blocked',
      artifactRoot,
      requiredArtifacts: [...TECH_REQUIRED_ARTIFACTS],
      missingArtifacts,
      approvalRecord,
      blockedReasons: ['tech-approval-not-approved'],
      nextActions: ['Update tech-approval-record.md with status: approved after review.']
    };
  }

  return {
    sessionId: options.sessionId,
    status: 'approved',
    artifactRoot,
    requiredArtifacts: [...TECH_REQUIRED_ARTIFACTS],
    missingArtifacts: [],
    approvalRecord,
    blockedReasons: [],
    nextActions: []
  };
}
