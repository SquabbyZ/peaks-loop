/**
 * Safe config-file paths and reads/writes.
 *
 * The implementation lives in the sibling `config-safety-*.ts` modules; every
 * public name is re-exported here so existing importers of this module keep
 * working unchanged.
 */
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { homedir } from 'node:os';

import { isInsidePath, isSafeProjectConfigMarker } from './config-safety-marker.js';
import {
  validateProjectBootstrapConfigPath,
  validateProjectBootstrapConfigPathForWrite,
  validateUserConfigPathForWrite
} from './config-safety-paths.js';
import { writeConfigFileSafely } from './config-safety-io.js';

export { isInsidePath } from './config-safety-marker.js';
export {
  findProjectRoot,
  findPeaksWorkspaceRoot,
  resolveProjectRootForConfig,
  resolveCanonicalProjectRoot,
  InvalidProjectRootError,
  resolveCanonicalProjectRootStrict
} from './config-safety-root.js';
export {
  isUserHomeProjectRoot,
  UnsafeProjectRootError,
  assertWritableProjectRoot,
  resolveWritableProjectRoot
} from './config-safety-home.js';
export { readConfigFileSafely, writeConfigFileSafely } from './config-safety-io.js';
export {
  validateProjectBootstrapConfigPathForWrite,
  validateUserConfigPathForWrite,
  validateArtifactWorkspaceRoot,
  validateArtifactWorkspaceMarkerPath
} from './config-safety-paths.js';

export function getUserConfigPath(): string {
  return resolve(homedir(), '.peaks', 'config.json');
}

export function getProjectConfigPath(projectRoot: string | null): string | null {
  if (!projectRoot) return null;
  if (!isSafeProjectConfigMarker(projectRoot)) return null;
  return resolve(projectRoot, '.peaks', 'config.json');
}

export function getProjectBootstrapConfigPath(projectRoot: string): string {
  const projectRootPath = resolve(projectRoot);
  const peaksPath = resolve(projectRootPath, '.peaks');
  const configPath = resolve(peaksPath, 'config.json');
  if (!isInsidePath(configPath, projectRootPath)) {
    throw new Error('Project config path must stay inside the project root');
  }

  if (!existsSync(peaksPath)) {
    mkdirSync(peaksPath, { recursive: true });
  }

  validateProjectBootstrapConfigPath(projectRootPath, peaksPath, configPath);
  return configPath;
}

export function writeProjectConfigFile(
  projectRoot: string,
  configPath: string,
  content: string
): void {
  writeConfigFileSafely(
    configPath,
    content,
    () => validateProjectBootstrapConfigPathForWrite(projectRoot, configPath),
    'Project config path must stay inside the project root'
  );
}

export function writeUserConfigFile(configPath: string, content: string): void {
  writeConfigFileSafely(
    configPath,
    content,
    () => validateUserConfigPathForWrite(configPath),
    'User config path must stay inside the user root'
  );
}
