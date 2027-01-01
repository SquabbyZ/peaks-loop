import { closeSync, fstatSync, lstatSync, openSync, readSync, statSync, type Stats } from 'node:fs';
import { resolve } from 'node:path';

import { isInsidePath, stableRealPath } from '../../shared/path-utils.js';

const MAX_TECH_ARTIFACT_BYTES = 256_000;

/** A path this module refuses to read: a symlink, a non-file, or an oversized file. */
function isRejectedArtifactStat(stat: Stats): boolean {
  return stat.isSymbolicLink() || !stat.isFile() || stat.size > MAX_TECH_ARTIFACT_BYTES;
}

/** The same inode as seen through two `stat` results. */
function sameFileIdentity(left: Stats, right: Stats): boolean {
  return left.dev === right.dev && left.ino === right.ino;
}

/** Read exactly `size` bytes, or `null` if the file shrank mid-read. */
function readAllBytes(fd: number, size: number): Buffer | null {
  const buffer = Buffer.alloc(size);
  let offset = 0;
  while (offset < size) {
    const bytesRead = readSync(fd, buffer, offset, size - offset, offset);
    if (bytesRead === 0) {
      return null;
    }
    offset += bytesRead;
  }
  return buffer;
}

export function readTechArtifactFile(rootPath: string, artifact: string): string | null {
  const artifactPath = resolve(rootPath, artifact);
  try {
    const rootRealPath = stableRealPath(rootPath);
    const artifactStat = lstatSync(artifactPath);
    if (isRejectedArtifactStat(artifactStat)) {
      return null;
    }
    if (!isInsidePath(stableRealPath(artifactPath), rootRealPath)) {
      return null;
    }

    const fd = openSync(artifactPath, 'r');
    try {
      const openedStat = fstatSync(fd);
      const currentStat = statSync(artifactPath);
      if (!openedStat.isFile() || openedStat.size > MAX_TECH_ARTIFACT_BYTES) {
        return null;
      }
      if (
        !sameFileIdentity(openedStat, artifactStat) ||
        !sameFileIdentity(openedStat, currentStat)
      ) {
        return null;
      }

      const buffer = readAllBytes(fd, openedStat.size);
      if (buffer === null) {
        return null;
      }

      const finalStat = fstatSync(fd);
      if (!sameFileIdentity(finalStat, openedStat)) {
        return null;
      }
      return buffer.toString('utf8');
    } finally {
      closeSync(fd);
    }
  } catch (error: unknown) {
    // Unreadable or unsafe artifact file: treat as absent.
    void error;
    return null;
  }
}

export function isValidArtifactFile(rootPath: string, artifact: string): boolean {
  const artifactPath = resolve(rootPath, artifact);
  try {
    const artifactStat = lstatSync(artifactPath);
    if (artifactStat.isSymbolicLink()) return false;
    if (!artifactStat.isFile()) return false;
    if (!isInsidePath(stableRealPath(artifactPath), stableRealPath(rootPath))) return false;
    return true;
  } catch {
    return false;
  }
}
