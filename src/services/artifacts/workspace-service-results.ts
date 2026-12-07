import type { WorkspaceConfig } from '../config/config-types.js';
import type { SyncResult } from './workspace-artifact-helpers.js';

export function syncWorkspaceMissingResult(workspaceId?: string): SyncResult {
  return {
    workspaceId: workspaceId ?? 'unknown',
    success: false,
    localPath: '.peaks-artifacts',
    remoteUrl: null,
    commands: [],
    output: [],
    error: 'Workspace not found'
  };
}

export function syncBoundaryRejectedResult(
  workspace: WorkspaceConfig,
  localPath: string
): SyncResult {
  return {
    workspaceId: workspace.workspaceId,
    success: false,
    localPath,
    remoteUrl: null,
    commands: [],
    output: [],
    error: 'Artifact workspace must be outside the target repository'
  };
}

export function syncLocalOnlyResult(workspace: WorkspaceConfig, localPath: string): SyncResult {
  return {
    workspaceId: workspace.workspaceId,
    success: true,
    localPath,
    remoteUrl: null,
    commands: [],
    output: ['Local artifact storage is configured']
  };
}

export function syncInvalidRemoteResult(workspace: WorkspaceConfig, localPath: string): SyncResult {
  return {
    workspaceId: workspace.workspaceId,
    success: false,
    localPath,
    remoteUrl: null,
    commands: [],
    output: [],
    error: 'Invalid artifact repository configuration'
  };
}
