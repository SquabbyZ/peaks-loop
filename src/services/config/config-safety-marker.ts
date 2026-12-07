/**
 * Containment checks and project-root markers used when discovering `.peaks/`.
 *
 * Split out of `config-safety.ts` for the file-size cap. The original module
 * re-exports every name declared here.
 */
import { lstatSync, readdirSync, realpathSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';

export function isInsidePath(childPath: string, parentPath: string): boolean {
  const relativePath = relative(parentPath, childPath);
  return relativePath === '' || (!relativePath.startsWith('..') && !isAbsolute(relativePath));
}

export function isSafeProjectConfigMarker(projectRoot: string): boolean {
  const peaksPath = resolve(projectRoot, '.peaks');
  const markerPath = resolve(peaksPath, 'config.json');
  try {
    const projectRootReal = realpathSync(projectRoot);
    const peaksStats = lstatSync(peaksPath);
    const peaksReal = realpathSync(peaksPath);
    const markerStats = lstatSync(markerPath);
    if (!peaksStats.isDirectory() || peaksStats.isSymbolicLink()) return false;
    if (!markerStats.isFile() || markerStats.isSymbolicLink() || markerStats.nlink !== 1)
      return false;
    const markerReal = realpathSync(markerPath);
    if (!isInsidePath(peaksReal, projectRootReal)) return false;
    if (!isInsidePath(markerReal, projectRootReal)) return false;
    return isInsidePath(markerReal, peaksReal);
  } catch {
    return false;
  }
}

/**
 * Safe-project marker for a workspace that `peaks workspace init` created in a
 * NON-git directory. `init` writes the session layout
 * (`.peaks/_runtime/<sid>/session.json`) but deliberately never writes
 * `.peaks/config.json`, so the config marker above does not match and
 * `findProjectRoot` used to return null — the statusline rendered "empty" with
 * no project label even though presence was active.
 *
 * The marker keeps the config marker's symlink/containment posture: `.peaks`
 * and `.peaks/_runtime` must be real directories whose realpaths stay inside
 * the project, and an arbitrary empty `_runtime` directory is NOT a marker —
 * at least one `<sid>/session.json` must exist. Only the top level of
 * `_runtime` is walked (no recursion).
 */
export function isSafeWorkspaceRuntimeMarker(projectRoot: string): boolean {
  const peaksPath = resolve(projectRoot, '.peaks');
  const runtimePath = resolve(peaksPath, '_runtime');
  try {
    const projectRootReal = realpathSync(projectRoot);
    const peaksStats = lstatSync(peaksPath);
    const peaksReal = realpathSync(peaksPath);
    const runtimeStats = lstatSync(runtimePath);
    if (!peaksStats.isDirectory() || peaksStats.isSymbolicLink()) return false;
    if (!runtimeStats.isDirectory() || runtimeStats.isSymbolicLink()) return false;
    const runtimeReal = realpathSync(runtimePath);
    if (!isInsidePath(peaksReal, projectRootReal)) return false;
    if (!isInsidePath(runtimeReal, projectRootReal)) return false;
    if (!isInsidePath(runtimeReal, peaksReal)) return false;
    return hasWorkspaceSessionLayout(runtimePath);
  } catch {
    return false;
  }
}

function hasWorkspaceSessionLayout(runtimePath: string): boolean {
  let entries: string[];
  try {
    entries = readdirSync(runtimePath);
  } catch {
    return false;
  }
  for (const entry of entries) {
    const sessionDir = resolve(runtimePath, entry);
    const metadataPath = resolve(sessionDir, 'session.json');
    try {
      const sessionStats = lstatSync(sessionDir);
      if (!sessionStats.isDirectory() || sessionStats.isSymbolicLink()) continue;
      const metadataStats = lstatSync(metadataPath);
      if (metadataStats.isFile() && !metadataStats.isSymbolicLink()) return true;
    } catch {
      continue;
    }
  }
  return false;
}
