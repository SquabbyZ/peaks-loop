/**
 * Write-target validation for project, user and artifact-workspace config files.
 *
 * Split out of `config-safety.ts` for the file-size cap. The original module
 * re-exports every name declared here.
 */
import { lstatSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { homedir } from 'node:os';

import { isInsidePath } from './config-safety-marker.js';

const PROJECT_CONFIG_MESSAGE = 'Project config path must stay inside the project root';
const USER_CONFIG_MESSAGE = 'User config path must stay inside the user root';
const ARTIFACT_MESSAGE = 'Artifact workspace marker must stay inside the artifact workspace';

function assertConfigMarkerForWrite(
  markerPath: string,
  rootReal: string,
  peaksReal: string,
  errorMessage: string
): void {
  try {
    const markerStats = lstatSync(markerPath);
    if (!markerStats.isFile() || markerStats.isSymbolicLink()) {
      throw new Error(errorMessage);
    }
    if (markerStats.nlink !== 1) {
      throw new Error('Config path must not be hardlinked');
    }
    const markerReal = realpathSync(markerPath);
    if (!isInsidePath(markerReal, rootReal) || !isInsidePath(markerReal, peaksReal)) {
      throw new Error(errorMessage);
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw error;
    }
  }
}

export function validateProjectBootstrapConfigPath(
  projectRootPath: string,
  peaksPath: string,
  configPath: string
): void {
  const projectRootReal = realpathSync(projectRootPath);
  const peaksStats = lstatSync(peaksPath);
  const peaksReal = realpathSync(peaksPath);
  if (
    !peaksStats.isDirectory() ||
    peaksStats.isSymbolicLink() ||
    peaksReal !== resolve(projectRootReal, '.peaks')
  ) {
    throw new Error(PROJECT_CONFIG_MESSAGE);
  }
  assertConfigMarkerForWrite(configPath, projectRootReal, peaksReal, PROJECT_CONFIG_MESSAGE);
}

export function validateProjectBootstrapConfigPathForWrite(
  projectRoot: string,
  configPath: string
): void {
  const projectRootPath = resolve(projectRoot);
  validateProjectBootstrapConfigPath(
    projectRootPath,
    resolve(projectRootPath, '.peaks'),
    configPath
  );
}

export function validateUserConfigPathForWrite(configPath: string): void {
  const userRoot = resolve(homedir());
  const peaksPath = resolve(userRoot, '.peaks');
  const userRootReal = realpathSync(userRoot);
  const peaksStats = lstatSync(peaksPath);
  const peaksReal = realpathSync(peaksPath);
  if (
    !peaksStats.isDirectory() ||
    peaksStats.isSymbolicLink() ||
    peaksReal !== resolve(userRootReal, '.peaks')
  ) {
    throw new Error(USER_CONFIG_MESSAGE);
  }
  assertConfigMarkerForWrite(configPath, userRootReal, peaksReal, USER_CONFIG_MESSAGE);
}

export function validateArtifactWorkspaceRoot(artifactRoot: string, _workspaceRoot: string): void {
  void _workspaceRoot;
  const artifactStats = lstatSync(artifactRoot);
  if (!artifactStats.isDirectory() || artifactStats.isSymbolicLink()) {
    throw new Error(ARTIFACT_MESSAGE);
  }
}

export function validateArtifactWorkspaceMarkerPath(
  artifactRoot: string,
  peaksPath: string,
  markerPath: string
): void {
  const artifactStats = lstatSync(artifactRoot);
  if (!artifactStats.isDirectory() || artifactStats.isSymbolicLink()) {
    throw new Error(ARTIFACT_MESSAGE);
  }
  const artifactRootReal = realpathSync(artifactRoot);
  const peaksStats = lstatSync(peaksPath);
  const peaksReal = realpathSync(peaksPath);
  if (
    !peaksStats.isDirectory() ||
    peaksStats.isSymbolicLink() ||
    peaksReal !== resolve(artifactRootReal, '.peaks')
  ) {
    throw new Error(ARTIFACT_MESSAGE);
  }
  assertConfigMarkerForWrite(markerPath, artifactRootReal, peaksReal, ARTIFACT_MESSAGE);
}
