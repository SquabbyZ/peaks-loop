import { resolve } from 'node:path';
import { getWorkspaceConfigForPath } from '../config/config-service.js';
import {
  getArtifactRemoteRepo,
  getArtifactWorkspaceStatus,
  getLocalArtifactPath
} from '../artifacts/workspace-service.js';
import {
  getArtifactRepoUrl,
  getCurrentArtifactDir,
  getCurrentCommitHash,
  isRetainedArtifactFile,
  mapSyncState
} from './sc-service-paths.js';
import { resolveArtifactSession } from './sc-service-session-resolver.js';
import type {
  ArtifactRetentionReport,
  ArtifactSessionSource,
  ChangeImpact,
  ChangeTraceabilityStatus,
  CommitBoundary
} from './sc-service-types.js';

const REQUIRED_ARTIFACTS = [
  { name: 'retention-boundary.md', path: ['sc', 'retention-boundary.md'] },
  { name: 'change-impact.json', path: ['sc', 'change-impact.json'] },
  { name: 'coverage-report.md', path: ['rd', 'coverage-report.md'] }
] as const;

export function getChangeTraceabilityStatus(): ChangeTraceabilityStatus {
  const workspace = getWorkspaceConfigForPath(process.cwd());
  const artifactStatus = getArtifactWorkspaceStatus(workspace?.workspaceId);

  if (!workspace) {
    return {
      sessionId: null,
      hasArtifactRepo: false,
      artifactSyncStatus: 'unknown',
      localArtifactPath: '.peaks-artifacts',
      requiredArtifacts: REQUIRED_ARTIFACTS.map((artifact) => ({
        name: artifact.name,
        path: resolve('.peaks', '<session-id>', ...artifact.path),
        exists: false
      })),
      nextActions: [
        'Add a workspace: peaks config workspace add --id <id> --name <name> --path <path>'
      ]
    };
  }

  const artifactWorkspacePath = getLocalArtifactPath(workspace);
  const { peaksPath, sessionId, changeDir } = getCurrentArtifactDir(artifactWorkspacePath);
  const artifactRepo = getArtifactRemoteRepo(workspace);
  const hasArtifactRepo = Boolean(artifactRepo);
  const changesRoot = peaksPath;
  const requiredArtifacts = REQUIRED_ARTIFACTS.map((artifact) => {
    const artifactPath = resolve(changeDir, ...artifact.path);
    return {
      name: artifact.name,
      path: resolve(peaksPath, '_runtime', sessionId ?? '<session-id>', ...artifact.path),
      exists: isRetainedArtifactFile(artifactPath, artifactWorkspacePath, changesRoot, changeDir)
    };
  });

  const nextActions: string[] = [];
  if (!sessionId) {
    nextActions.push('Run `peaks workspace init` to bind a session for this workspace');
  }
  if (hasArtifactRepo && artifactStatus.syncStatus === 'pending') {
    nextActions.push(`Run peaks artifacts sync --workspace ${workspace.workspaceId} --dry-run`);
  }

  return {
    sessionId,
    hasArtifactRepo,
    artifactSyncStatus: artifactStatus.syncStatus,
    localArtifactPath: getLocalArtifactPath(workspace),
    requiredArtifacts,
    nextActions
  };
}

export function createChangeImpact(options: {
  sessionId: string;
  sourceArtifacts?: string[];
  affectedModules?: string[];
  affectedFiles?: string[];
}): ChangeImpact {
  const workspace = getWorkspaceConfigForPath(process.cwd());
  const artifactRepo = workspace ? getArtifactRemoteRepo(workspace) : null;

  return {
    sessionId: options.sessionId,
    sourceArtifacts: options.sourceArtifacts ?? [],
    affectedModules: options.affectedModules ?? [],
    affectedFiles: options.affectedFiles ?? [],
    qaImpact: {
      coverageDelta: null,
      testCount: 0,
      status: 'unknown'
    },
    riskImpact: {
      level: 'medium',
      factors: ['Manual review required', 'No automated gates detected']
    },
    syncPointers: {
      artifactRepo: getArtifactRepoUrl(artifactRepo ?? undefined),
      lastSync: null,
      localPath: workspace ? getLocalArtifactPath(workspace) : '.peaks-artifacts'
    }
  };
}

export function createArtifactRetentionReport(options: {
  sliceId: string;
  prdArtifacts?: string[];
  rdArtifacts?: string[];
  qaArtifacts?: string[];
  coverageArtifacts?: string[];
  reviewArtifacts?: string[];
  codeChanges?: string[];
}): ArtifactRetentionReport {
  return {
    sliceId: options.sliceId,
    prdArtifacts: options.prdArtifacts ?? [],
    rdArtifacts: options.rdArtifacts ?? [],
    qaArtifacts: options.qaArtifacts ?? [],
    coverageArtifacts: options.coverageArtifacts ?? [],
    reviewArtifacts: options.reviewArtifacts ?? [],
    codeChanges: options.codeChanges ?? [],
    retentionStatus: 'pending',
    commitHash: null,
    rollbackPoint: null
  };
}

export function recordCommitBoundary(options: {
  sliceId: string;
  artifacts?: string[];
  codeFiles?: string[];
}): CommitBoundary & {
  resolvedSessionId: string | null;
  candidateSources: ArtifactSessionSource[];
} {
  const workspace = getWorkspaceConfigForPath(process.cwd());
  const artifactStatus = getArtifactWorkspaceStatus(workspace?.workspaceId);
  const commitHash = getCurrentCommitHash(workspace?.rootPath);

  const projectRoot = workspace?.rootPath ?? process.cwd();
  const resolution = resolveArtifactSession(projectRoot, options.sliceId);

  return {
    sliceId: options.sliceId,
    commitHash,
    timestamp: new Date().toISOString(),
    artifacts: options.artifacts ?? [],
    codeFiles: options.codeFiles ?? [],
    syncState: mapSyncState(artifactStatus.syncStatus),
    rollbackPoint: commitHash,
    resolvedSessionId: resolution.resolvedSessionId,
    candidateSources: resolution.candidateSources
  };
}
