import { existsSync, lstatSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { isInsidePath, stableRealPath } from '../../shared/path-utils.js';
import type { WorkspaceConfig } from '../config/config-types.js';
import { hasValidArtifactWorkspace } from '../artifacts/workspace-service.js';
import { getSessionDir } from '../session/getSessionDir.js';

export function architectureRoot(): string {
  // role-relative sub-path `<role>/architecture` (no `.peaks/_runtime/...`
  // prefix). The on-disk location is resolved by `architectureRootAbs`
  // via `getSessionDir`. Callers that previously split this string on
  // the change-id segment need to use the descriptor as-is and resolve
  // the absolute path via `architectureRootAbs` / `getSessionDir`.
  return 'rd/architecture';
}

export function architectureRootAbs(artifactWorkspacePath: string, sessionId: string): string {
  // via the session-axis `getSessionDir(root, sessionId)` (the change-id
  // identifier is reused as the session-dir name for tech-artifact
  // reads, matching the test helper `writeApprovedTechArtifacts` and
  // `autonomous-resume-writer.ts`).
  return join(getSessionDir(artifactWorkspacePath, sessionId), 'rd', 'architecture');
}

export function hasPlannerArtifactWorkspace(
  artifactWorkspacePath: string,
  workspace?: WorkspaceConfig
): boolean {
  return !!workspace && hasValidArtifactWorkspace(workspace, artifactWorkspacePath);
}

export function isEscapedArchitectureRoot(
  rootPath: string,
  artifactWorkspacePath: string
): boolean {
  if (!existsSync(rootPath)) {
    return false;
  }

  try {
    const rdRootPath = resolve(rootPath, '..');
    const sessionRootPath = resolve(rdRootPath, '..');
    return (
      lstatSync(sessionRootPath).isSymbolicLink() ||
      lstatSync(rdRootPath).isSymbolicLink() ||
      lstatSync(rootPath).isSymbolicLink() ||
      !isInsidePath(stableRealPath(rootPath), stableRealPath(artifactWorkspacePath))
    );
  } catch {
    return true;
  }
}
