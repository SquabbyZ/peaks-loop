/**
 * Low-level safe config-file reads and atomic writes.
 *
 * Split out of `config-safety.ts` for the file-size cap. The original module
 * re-exports every name declared here.
 */
import {
  closeSync,
  constants,
  existsSync,
  fchmodSync,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync
} from 'node:fs';
import { randomUUID } from 'node:crypto';

/** Mode for both the temporary write and its replacement. */
const FILE_MODE = 0o600;

function validateOpenConfigFile(fd: number, tempPath: string, errorMessage: string): void {
  const fdStats = fstatSync(fd);
  const pathStats = lstatSync(tempPath);
  if (
    !fdStats.isFile() ||
    !pathStats.isFile() ||
    fdStats.dev !== pathStats.dev ||
    fdStats.ino !== pathStats.ino
  ) {
    throw new Error(errorMessage);
  }
  if (fdStats.nlink !== 1 || pathStats.nlink !== 1) {
    throw new Error('Config path must not be hardlinked');
  }
}

function getSafeTempOpenFlags(): number {
  const baseFlags = constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL;
  return typeof constants.O_NOFOLLOW === 'number' ? baseFlags | constants.O_NOFOLLOW : baseFlags;
}

function getSafeReadOpenFlags(): number {
  return typeof constants.O_NOFOLLOW === 'number'
    ? constants.O_RDONLY | constants.O_NOFOLLOW
    : constants.O_RDONLY;
}

export function readConfigFileSafely(configPath: string, errorMessage: string): string {
  const fd = openSync(configPath, getSafeReadOpenFlags());
  try {
    validateOpenConfigFile(fd, configPath, errorMessage);
    return readFileSync(fd, 'utf-8');
  } finally {
    closeSync(fd);
  }
}

export function writeConfigFileSafely(
  configPath: string,
  content: string,
  validateBeforeWrite: () => void,
  errorMessage: string
): void {
  validateBeforeWrite();

  const tempPath = `${configPath}.${process.pid}.${randomUUID()}.tmp`;
  let fd: number | null = openSync(tempPath, getSafeTempOpenFlags(), FILE_MODE);
  let renamed = false;
  try {
    validateOpenConfigFile(fd, tempPath, errorMessage);
    fchmodSync(fd, FILE_MODE);
    writeFileSync(fd, content, 'utf-8');
    const writeFd = fd;
    fd = null;
    closeSync(writeFd);
    validateBeforeWrite();
    const readFd = openSync(tempPath, getSafeReadOpenFlags());
    try {
      validateOpenConfigFile(readFd, tempPath, errorMessage);
    } finally {
      closeSync(readFd);
    }
    renameSync(tempPath, configPath);
    renamed = true;
  } finally {
    finishConfigWrite(fd, renamed, tempPath);
  }
}

/**
 * The cleanup half of `writeConfigFileSafely`: close a still-open descriptor,
 * remove the temporary file when the rename did not happen, and rethrow the
 * first error either cleanup step produced.
 */
function finishConfigWrite(fd: number | null, renamed: boolean, tempPath: string): void {
  let closeError: Error | undefined;
  if (fd !== null) {
    try {
      closeSync(fd);
    } catch (error) {
      closeError = error as Error;
    }
  }
  let cleanupError: Error | undefined;
  try {
    if (!renamed && existsSync(tempPath)) {
      unlinkSync(tempPath);
    }
  } catch (error) {
    cleanupError = error as Error;
  }
  if (closeError) {
    throw closeError;
  }
  if (cleanupError) {
    throw cleanupError;
  }
}
