/**
 * Implementation-target-area scan for the RD swarm dry-run planner.
 *
 * Split out of `rd-service.ts`. Reads approved tech artifacts from the
 * session's `rd/architecture` directory through a symlink- and
 * size-checked open, then extracts repo-relative target paths from their
 * "Implementation target areas" sections.
 */
import { closeSync, fstatSync, lstatSync, openSync, readSync, statSync, type Stats } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';

import { stableRealPath } from '../../shared/path-utils.js';
import { getSessionDir } from '../session/getSessionDir.js';
import { TECH_REQUIRED_ARTIFACTS } from '../tech/tech-service.js';
import { hasPlannerArtifactWorkspace } from './rd-plan-helpers.js';
import type { RdSwarmPlanRequest } from './rd-plan-types.js';

/** Hard cap on a tech artifact read; larger files are treated as absent. */
const MAX_ARTIFACT_BYTES = 256_000;

function isInsidePath(childPath: string, parentPath: string): boolean {
  const relativePath = relative(parentPath, childPath);
  return relativePath === '' || (!relativePath.startsWith('..') && !isAbsolute(relativePath));
}

function isSafeRepoRelativePath(candidate: string): boolean {
  if (
    !candidate ||
    candidate.includes('\\') ||
    candidate.startsWith('/') ||
    /^[A-Za-z]:/.test(candidate) ||
    candidate.includes(':') ||
    isAbsolute(candidate)
  ) {
    return false;
  }

  return candidate
    .split('/')
    .every((segment) => segment.length > 0 && segment !== '.' && segment !== '..');
}

function extractCandidatePath(line: string): string | null {
  const trimmed = line
    .trim()
    .replace(/^[-*+]\s+/, '')
    .trim();
  const codeSpan = trimmed.match(/^`([^`]+)`(?:\s|$)/);
  const firstToken = trimmed.split(/\s+/)[0] ?? '';
  const candidate = codeSpan === null ? firstToken : (codeSpan[1] ?? '');
  const normalized = candidate.replace(/[),.;:]+$/, '');
  return normalized.length > 0 ? normalized : null;
}

function extractImplementationTargetAreas(content: string): string[] {
  const lines = content.split(/\r?\n/);
  const sectionStart = lines.findIndex((line) =>
    /^#{0,6}\s*Implementation target areas\s*:?\s*$/i.test(line.trim())
  );
  if (sectionStart === -1) {
    return [];
  }

  const sectionLines = lines.slice(sectionStart + 1);
  const sectionEnd = sectionLines.findIndex((line) => /^#{1,6}\s+\S/.test(line.trim()));
  return (sectionEnd === -1 ? sectionLines : sectionLines.slice(0, sectionEnd))
    .map(extractCandidatePath)
    .filter((candidate): candidate is string => candidate !== null)
    .filter((candidate) => /^(?:packages|src|tests|apps|libs)\//.test(candidate))
    .filter(isSafeRepoRelativePath);
}

export function hasConcreteTargetAreas(
  targetAreas: string[]
): targetAreas is [string, ...string[]] {
  return targetAreas.length > 0;
}

export function selectConcreteTargetArea(
  targetAreas: [string, ...string[]],
  index: number
): string {
  return targetAreas[index % targetAreas.length] as string;
}

/**
 * Read an artifact under the session's architecture directory, or `null` when
 * it is absent, too large, a symlink, or outside the artifact workspace. The
 * checks are deliberately ordered and repeated around the open so a swap
 * between `lstat` and `read` is detected.
 */
function readArtifactFile(
  rootPath: string,
  artifactWorkspacePath: string,
  artifact: string
): string | null {
  const artifactPath = resolve(rootPath, artifact);
  let content: string | null = null;
  try {
    content = readVerifiedArtifact(rootPath, artifactWorkspacePath, artifactPath);
  } catch (error: unknown) {
    // Unreadable or unverified artifact: leave content absent.
    void error;
    content = null;
  }
  return content;
}

function readVerifiedArtifact(
  rootPath: string,
  artifactWorkspacePath: string,
  artifactPath: string
): string | null {
  const artifactWorkspaceRealPath = stableRealPath(artifactWorkspacePath);
  const rootRealPath = stableRealPath(rootPath);
  const rdRootPath = resolve(rootPath, '..');
  const sessionRootPath = resolve(rdRootPath, '..');
  if (hasSymlinkedRoot(sessionRootPath, rdRootPath, rootPath)) {
    return null;
  }
  if (!isInsidePath(rootRealPath, artifactWorkspaceRealPath)) {
    return null;
  }

  const artifactStat = lstatSync(artifactPath);
  if (
    artifactStat.isSymbolicLink() ||
    !artifactStat.isFile() ||
    artifactStat.size > MAX_ARTIFACT_BYTES
  ) {
    return null;
  }
  if (!isInsidePath(stableRealPath(artifactPath), rootRealPath)) {
    return null;
  }
  return readOpenedArtifact(artifactPath, artifactStat);
}

function hasSymlinkedRoot(sessionRootPath: string, rdRootPath: string, rootPath: string): boolean {
  return (
    lstatSync(sessionRootPath).isSymbolicLink() ||
    lstatSync(rdRootPath).isSymbolicLink() ||
    lstatSync(rootPath).isSymbolicLink()
  );
}

function readOpenedArtifact(artifactPath: string, artifactStat: Stats): string | null {
  const fd = openSync(artifactPath, 'r');
  try {
    const openedStat = fstatSync(fd);
    const currentStat = statSync(artifactPath);
    if (!isStableOpenedFile(openedStat, artifactStat, currentStat)) {
      return null;
    }

    const buffer = Buffer.alloc(MAX_ARTIFACT_BYTES + 1);
    const bytesRead = readSync(fd, buffer, 0, buffer.length, 0);
    if (bytesRead > MAX_ARTIFACT_BYTES) {
      return null;
    }

    const finalStat = fstatSync(fd);
    if (finalStat.dev !== openedStat.dev || finalStat.ino !== openedStat.ino) {
      return null;
    }

    return buffer.subarray(0, bytesRead).toString('utf8');
  } finally {
    closeSync(fd);
  }
}

function isStableOpenedFile(openedStat: Stats, artifactStat: Stats, currentStat: Stats): boolean {
  return (
    openedStat.isFile() &&
    openedStat.size <= MAX_ARTIFACT_BYTES &&
    openedStat.dev === artifactStat.dev &&
    openedStat.ino === artifactStat.ino &&
    openedStat.dev === currentStat.dev &&
    openedStat.ino === currentStat.ino
  );
}

export function getConcreteTargetAreas(
  request: RdSwarmPlanRequest,
  artifactWorkspacePath: string | undefined,
  hasApprovedTechArtifacts: boolean
): string[] {
  if (
    !artifactWorkspacePath ||
    !hasApprovedTechArtifacts ||
    !hasPlannerArtifactWorkspace(request, artifactWorkspacePath)
  ) {
    return [];
  }

  // the session-axis `getSessionDir(root, sessionId)` (the change-id
  // identifier is reused as the session-dir name for tech-artifact
  // reads, matching the test helper `writeApprovedTechArtifacts` and
  // `autonomous-resume-writer.ts`).
  const architectureRoot = join(
    getSessionDir(artifactWorkspacePath, request.sessionId),
    'rd',
    'architecture'
  );
  const candidates = TECH_REQUIRED_ARTIFACTS.flatMap((artifact) => {
    if (artifact === 'tech-approval-record.md') {
      return [];
    }

    const content = readArtifactFile(architectureRoot, artifactWorkspacePath, artifact);
    return content ? extractImplementationTargetAreas(content) : [];
  });

  return [...new Set(candidates)];
}
