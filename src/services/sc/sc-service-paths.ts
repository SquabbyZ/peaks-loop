import { existsSync, lstatSync, realpathSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { isInsidePath } from '../../shared/path-utils.js';
import { getSessionId } from '../session/session-manager.js';

export function getPeaksPath(workspaceRoot: string): string {
  return resolve(workspaceRoot, '.peaks');
}

export function getArtifactRepoUrl(
  artifactRepo: { provider: 'github' | 'gitlab'; owner: string; name: string } | undefined
): string | null {
  if (!artifactRepo) return null;
  if (artifactRepo.provider === 'github') {
    return `https://github.com/${artifactRepo.owner}/${artifactRepo.name}.git`;
  }
  return `https://gitlab.com/${artifactRepo.owner}/${artifactRepo.name}.git`;
}

export function getCurrentCommitHash(workspaceRoot?: string): string | null {
  if (!workspaceRoot) return null;

  let output: string | null = null;
  try {
    output = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: workspaceRoot,
      encoding: 'utf-8',
      windowsHide: true
    }).trim();
  } catch {
    // An unborn HEAD or a missing git binary has no commit hash to report.
    output = null;
  }
  return output;
}

export function mapSyncState(
  syncStatus: 'synced' | 'pending' | 'out-of-sync' | 'unknown'
): 'synced' | 'pending' | 'failed' {
  if (syncStatus === 'synced') return 'synced';
  if (syncStatus === 'pending') return 'pending';
  return 'failed';
}

export function getCurrentArtifactDir(artifactWorkspacePath: string): {
  peaksPath: string;
  sessionId: string | null;
  changeDir: string;
} {
  const peaksPath = getPeaksPath(artifactWorkspacePath);
  // Resolve the active change-id from the workspace session binding instead of
  // the removed binding file. When no session is bound, fall back to
  // `unknown-session` (the previous behaviour for an unbound workspace). The
  // on-disk change dir lives under the canonical `.peaks/_runtime/<sid>/`
  // layer (single-axis layout).
  const sessionId = getSessionId(artifactWorkspacePath);
  const effectiveChangeId = sessionId ?? 'unknown-session';
  return {
    peaksPath,
    sessionId,
    changeDir: resolve(peaksPath, '_runtime', effectiveChangeId)
  };
}

export function getRetentionChangeDir(
  artifactWorkspacePath: string,
  sliceId: string
): { peaksPath: string; sessionId: string; changeDir: string } {
  // Retained slices remain under the legacy `.peaks/<sliceId>/` shape (they're
  // shipped / frozen artifacts, not session-scoped workspace state). Only the
  // ACTIVE session-dir resolution uses `_runtime/` — retention slices are a
  // different lifecycle.
  const peaksPath = getPeaksPath(artifactWorkspacePath);
  return {
    peaksPath,
    sessionId: sliceId,
    changeDir: resolve(peaksPath, sliceId)
  };
}

export function isRetainedArtifactFile(
  filePath: string,
  artifactWorkspacePath: string,
  changesRoot: string,
  changeDir: string
): boolean {
  if (!existsSync(filePath)) return false;

  try {
    const artifactWorkspaceRealPath = realpathSync(artifactWorkspacePath);
    const changesRootRealPath = realpathSync(changesRoot);
    const changeDirRealPath = realpathSync(changeDir);
    const fileRealPath = realpathSync(filePath);
    return (
      !lstatSync(changesRoot).isSymbolicLink() &&
      !lstatSync(changeDir).isSymbolicLink() &&
      isInsidePath(changesRootRealPath, artifactWorkspaceRealPath) &&
      isInsidePath(changeDirRealPath, changesRootRealPath) &&
      isInsidePath(fileRealPath, changeDirRealPath)
    );
  } catch {
    return false;
  }
}
