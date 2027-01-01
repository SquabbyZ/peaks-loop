import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { WORKSPACE_UNAVAILABLE_NEXT_ACTIONS } from '../../shared/planner-response.js';
import type { WorkspaceConfig } from '../config/config-types.js';
import { isValidArtifactFile, readTechArtifactFile } from './tech-service-artifacts.js';
import { TECH_REQUIRED_ARTIFACTS } from './tech-service-constants.js';
import type { TechStatus, TechStatusValue } from './tech-service-types.js';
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

interface TechStatusFields {
  readonly missingArtifacts: string[];
  readonly approvalRecord: string | null;
  readonly blockedReasons: string[];
  readonly nextActions: string[];
}

interface BlockedStatusInput {
  readonly approvalRecord: string | null;
  readonly blockedReason: string;
  readonly nextAction: string;
}

/** Assemble a `TechStatus`, filling the invariant `requiredArtifacts` list. */
function makeTechStatus(
  sessionId: string,
  status: TechStatusValue,
  artifactRoot: string,
  { missingArtifacts, approvalRecord, blockedReasons, nextActions }: TechStatusFields
): TechStatus {
  return {
    sessionId,
    status,
    artifactRoot,
    requiredArtifacts: [...TECH_REQUIRED_ARTIFACTS],
    missingArtifacts,
    approvalRecord,
    blockedReasons,
    nextActions
  };
}

/** The workspace-unavailable status (identical at both entry points). */
function unavailableStatus(sessionId: string, artifactRoot: string): TechStatus {
  return makeTechStatus(sessionId, 'unavailable', artifactRoot, {
    missingArtifacts: [...TECH_REQUIRED_ARTIFACTS],
    approvalRecord: null,
    blockedReasons: ['artifact-workspace-unavailable'],
    nextActions: [...WORKSPACE_UNAVAILABLE_NEXT_ACTIONS]
  });
}

/** A blocked status with one reason and one next action. */
function blockedStatus(
  sessionId: string,
  artifactRoot: string,
  missingArtifacts: string[],
  { approvalRecord, blockedReason, nextAction }: BlockedStatusInput
): TechStatus {
  return makeTechStatus(sessionId, 'blocked', artifactRoot, {
    missingArtifacts,
    approvalRecord,
    blockedReasons: [blockedReason],
    nextActions: [nextAction]
  });
}

/** Status when the artifact set is incomplete; null when it is complete. */
function missingArtifactsStatus(
  sessionId: string,
  artifactRoot: string,
  missingArtifacts: string[],
  approvalRecord: string
): TechStatus | null {
  if (missingArtifacts.length === 1 && missingArtifacts[0] === 'tech-approval-record.md') {
    return blockedStatus(sessionId, artifactRoot, missingArtifacts, {
      approvalRecord: null,
      blockedReason: 'tech-approval-missing',
      nextAction: 'Create tech-approval-record.md with status: approved after review.'
    });
  }
  if (missingArtifacts.length > 0) {
    return makeTechStatus(
      sessionId,
      missingArtifacts.length === TECH_REQUIRED_ARTIFACTS.length ? 'missing' : 'blocked',
      artifactRoot,
      {
        missingArtifacts,
        approvalRecord: missingArtifacts.includes('tech-approval-record.md')
          ? null
          : approvalRecord,
        blockedReasons: ['tech-artifacts-missing'],
        nextActions: [
          'Run peaks tech plan --dry-run, then persist and review the required tech artifacts.'
        ]
      }
    );
  }
  return null;
}

/** Status once every artifact exists: judged by the approval record. */
function approvalRecordStatus(
  sessionId: string,
  artifactRoot: string,
  rootPath: string,
  approvalRecord: string
): TechStatus {
  const approvalContent = readTechArtifactFile(rootPath, 'tech-approval-record.md');
  if (approvalContent === null) {
    return blockedStatus(sessionId, artifactRoot, [], {
      approvalRecord,
      blockedReason: 'tech-approval-unreadable',
      nextAction: 'Ensure tech-approval-record.md is readable and contains status: approved.'
    });
  }
  if (!approvalContent.split(/\r?\n/).some((line) => line.trim() === 'status: approved')) {
    return blockedStatus(sessionId, artifactRoot, [], {
      approvalRecord,
      blockedReason: 'tech-approval-not-approved',
      nextAction: 'Update tech-approval-record.md with status: approved after review.'
    });
  }
  return makeTechStatus(sessionId, 'approved', artifactRoot, {
    missingArtifacts: [],
    approvalRecord,
    blockedReasons: [],
    nextActions: []
  });
}

/** Resolve the artifact root and dispatch to the status builders. */
function getTechStatusForRoot(
  options: { sessionId: string },
  artifactRoot: string,
  artifactWorkspacePath: string
): TechStatus {
  const rootPath = architectureRootAbs(artifactWorkspacePath, options.sessionId);
  const approvalRecord = 'rd/architecture/tech-approval-record.md';
  if (isEscapedArchitectureRoot(rootPath, artifactWorkspacePath)) {
    return blockedStatus(options.sessionId, artifactRoot, [...TECH_REQUIRED_ARTIFACTS], {
      approvalRecord: null,
      blockedReason: 'tech-artifacts-missing',
      nextAction:
        'Run peaks tech plan --dry-run, then persist and review the required tech artifacts.'
    });
  }
  const missingArtifacts = TECH_REQUIRED_ARTIFACTS.filter(
    (artifact) => !existsSync(join(rootPath, artifact)) || !isValidArtifactFile(rootPath, artifact)
  );
  return (
    missingArtifactsStatus(options.sessionId, artifactRoot, missingArtifacts, approvalRecord) ??
    approvalRecordStatus(options.sessionId, artifactRoot, rootPath, approvalRecord)
  );
}

export function getTechStatus(options: {
  sessionId: string;
  artifactWorkspacePath?: string;
  workspace?: WorkspaceConfig;
}): TechStatus {
  // no structural validation gate fires here.
  const artifactRoot = architectureRoot();
  const artifactWorkspacePath = options.artifactWorkspacePath;
  if (!artifactWorkspacePath) {
    return unavailableStatus(options.sessionId, artifactRoot);
  }
  if (!hasPlannerArtifactWorkspace(artifactWorkspacePath, options.workspace)) {
    return unavailableStatus(options.sessionId, artifactRoot);
  }
  return getTechStatusForRoot(options, artifactRoot, artifactWorkspacePath);
}
