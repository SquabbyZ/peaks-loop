import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { isInsidePath } from '../../shared/path-utils.js';
import { getWorkspaceConfig, getWorkspaceConfigForCurrentPath } from '../config/config-service.js';
import type { WorkspaceConfig } from '../config/config-types.js';
import { pathExists } from 'peaks-loop-shared/fs';

import { execCommand } from '../../shared/process.js';
import {
  syncBoundaryRejectedResult,
  syncInvalidRemoteResult,
  syncLocalOnlyResult,
  syncWorkspaceMissingResult
} from './workspace-service-results.js';
import {
  canonicalChildPath,
  canonicalPath,
  getArtifactRemoteRepo,
  getGitAuthEnv,
  getLocalArtifactPath,
  getPublicRemoteUrl,
  redactSecrets,
  type ArtifactWorkspaceStatus,
  type SyncResult,
  type SyncStatus
} from './workspace-artifact-helpers.js';

export { getArtifactRemoteRepo, getLocalArtifactPath };
export type { ArtifactWorkspaceStatus, SyncResult, SyncStatus };

export function isArtifactWorkspaceOutsideTarget(
  _workspace: WorkspaceConfig,
  _artifactWorkspacePath?: string
): boolean {
  void _workspace;
  void _artifactWorkspacePath;
  return true;
}

export function hasValidArtifactWorkspace(
  workspace: WorkspaceConfig,
  artifactWorkspacePath = getLocalArtifactPath(workspace)
): boolean {
  if (!isArtifactWorkspaceOutsideTarget(workspace, artifactWorkspacePath)) return false;

  const artifactRoot = canonicalPath(artifactWorkspacePath);
  const peaksRoot = canonicalChildPath(artifactWorkspacePath, '.peaks');
  const changesRoot = canonicalChildPath(artifactWorkspacePath, '.peaks', 'changes');
  const configPath = canonicalChildPath(artifactWorkspacePath, '.peaks', 'config.json');

  if (!existsSync(resolve(artifactWorkspacePath, '.peaks', 'config.json'))) return false;
  if (!isInsidePath(peaksRoot, artifactRoot)) return false;
  if (!isInsidePath(changesRoot, artifactRoot)) return false;
  if (!isInsidePath(configPath, artifactRoot)) return false;

  return true;
}

async function syncArtifactRepo(
  localPath: string,
  remoteUrl: string,
  context: {
    gitAuthEnv: NodeJS.ProcessEnv | undefined;
    commands: string[];
    output: string[];
  }
): Promise<string | null> {
  const { gitAuthEnv, commands, output } = context;
  const hasLocalDir = await pathExists(localPath);

  if (!hasLocalDir) {
    commands.push(`git clone ${remoteUrl} "${localPath}"`);
    try {
      await execCommand('git', ['clone', remoteUrl, localPath], { env: gitAuthEnv });
      output.push(`Cloned artifact repository to ${localPath}`);
    } catch (err) {
      return `Clone failed: ${redactSecrets(err instanceof Error ? err.message : String(err))}`;
    }
  } else {
    commands.push(`cd "${localPath}" && git fetch origin`);
    commands.push(`cd "${localPath}" && git pull origin main`);

    try {
      await execCommand('git', ['fetch', 'origin'], { cwd: localPath, env: gitAuthEnv });
      output.push('Fetched latest from remote');

      await execCommand('git', ['pull', 'origin', 'main'], { cwd: localPath, env: gitAuthEnv });
      output.push('Pulled latest changes');
    } catch (err) {
      return `Sync failed: ${redactSecrets(err instanceof Error ? err.message : String(err))}`;
    }
  }

  return null;
}

export async function executeArtifactSync(workspaceId?: string): Promise<SyncResult> {
  const workspace = workspaceId
    ? getWorkspaceConfig(workspaceId)
    : getWorkspaceConfigForCurrentPath();

  if (!workspace) return syncWorkspaceMissingResult(workspaceId);

  const localPath = getLocalArtifactPath(workspace);
  if (!isArtifactWorkspaceOutsideTarget(workspace, localPath)) {
    return syncBoundaryRejectedResult(workspace, localPath);
  }

  const artifactRepo = getArtifactRemoteRepo(workspace);
  if (!artifactRepo) return syncLocalOnlyResult(workspace, localPath);

  const remoteUrl = getPublicRemoteUrl(artifactRepo);
  const gitAuthEnv = getGitAuthEnv(artifactRepo);
  if (!remoteUrl) return syncInvalidRemoteResult(workspace, localPath);

  const commands: string[] = [];
  const output: string[] = [];
  const error = await syncArtifactRepo(localPath, remoteUrl, {
    gitAuthEnv,
    commands,
    output
  });
  if (error !== null) {
    return {
      workspaceId: workspace.workspaceId,
      success: false,
      localPath,
      remoteUrl,
      commands,
      output,
      error
    };
  }

  return {
    workspaceId: workspace.workspaceId,
    success: true,
    localPath,
    remoteUrl,
    commands,
    output
  };
}

export function getArtifactWorkspaceStatus(workspaceId?: string): ArtifactWorkspaceStatus {
  const workspace = workspaceId
    ? getWorkspaceConfig(workspaceId)
    : getWorkspaceConfigForCurrentPath();

  if (!workspace) {
    return {
      workspaceId: workspaceId ?? 'unknown',
      localPath: '.peaks-artifacts',
      configured: false,
      syncStatus: 'unknown',
      lastSync: null,
      hasLocalChanges: false,
      artifactRepo: null,
      nextActions: [
        'Add a workspace with: peaks config workspace add --id <id> --name <name> --path <path>'
      ]
    };
  }

  const localPath = getLocalArtifactPath(workspace);
  const hasLocalDir = existsSync(localPath);
  const artifactRepo = getArtifactRemoteRepo(workspace);
  const hasSafeBoundary = isArtifactWorkspaceOutsideTarget(workspace, localPath);

  const syncStatus: SyncStatus = !hasSafeBoundary ? 'unknown' : !hasLocalDir ? 'pending' : 'synced';

  return {
    workspaceId: workspace.workspaceId,
    localPath,
    configured: hasSafeBoundary,
    syncStatus,
    lastSync: null,
    hasLocalChanges: false,
    artifactRepo,
    nextActions: !hasSafeBoundary
      ? ['Configure artifact workspace outside the target repository.']
      : artifactRepo
        ? [`Run peaks artifacts sync --workspace ${workspace.workspaceId} --dry-run`]
        : [`Local artifact storage ready at ${localPath}`]
  };
}

function planSyncCommands({
  workspaceId,
  localPath,
  remoteUrl,
  hasRemoteRepo,
  dryRun
}: {
  workspaceId: string;
  localPath: string;
  remoteUrl: string | null;
  hasRemoteRepo: boolean;
  dryRun: boolean;
}): string[] {
  if (!hasRemoteRepo) {
    return [
      `# Local artifact storage for workspace ${workspaceId}`,
      `# Local: ${localPath}`,
      '# No remote repository is configured or required'
    ];
  }
  if (dryRun) {
    return [
      `# Sync plan for workspace ${workspaceId}`,
      `# Local: ${localPath}`,
      `# Remote: ${remoteUrl}`,
      '# peaks artifacts sync --workspace ' + workspaceId,
      '# (dry-run only — no changes made)'
    ];
  }
  return [
    `# Sync execution for workspace ${workspaceId}`,
    `# Confirm: will sync ${localPath} with ${remoteUrl}`,
    '# Exit 1 if not confirmed'
  ];
}

type ArtifactSyncPlan = {
  workspaceId: string;
  dryRun: boolean;
  localPath: string;
  remoteUrl: string | null;
  plannedCommands: string[];
};

export function planArtifactSync(workspaceId?: string, dryRun = true): ArtifactSyncPlan {
  const workspace = workspaceId
    ? getWorkspaceConfig(workspaceId)
    : getWorkspaceConfigForCurrentPath();

  if (!workspace) {
    return {
      workspaceId: workspaceId ?? 'unknown',
      dryRun,
      localPath: '.peaks-artifacts',
      remoteUrl: null,
      plannedCommands: [
        'No artifact repo configured — add one with peaks config workspace add --provider github --repo-owner <owner> --repo-name <name>'
      ]
    };
  }

  const localPath = getLocalArtifactPath(workspace);
  if (!isArtifactWorkspaceOutsideTarget(workspace, localPath)) {
    return {
      workspaceId: workspace.workspaceId,
      dryRun,
      localPath,
      remoteUrl: null,
      plannedCommands: ['Artifact workspace must be outside the target repository']
    };
  }

  const artifactRepo = getArtifactRemoteRepo(workspace);
  const remoteUrl = getPublicRemoteUrl(artifactRepo);
  const plannedCommands = planSyncCommands({
    workspaceId: workspace.workspaceId,
    localPath,
    remoteUrl,
    hasRemoteRepo: Boolean(artifactRepo),
    dryRun
  });

  return {
    workspaceId: workspace.workspaceId,
    dryRun,
    localPath,
    remoteUrl,
    plannedCommands
  };
}
