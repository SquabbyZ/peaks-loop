/**
 * Binding store — rebuild lock.
 *
 * The O_EXCL lock that serialises `rebuildBindingFromLegacy` invocations across
 * processes. Extracted verbatim from `binding-store.ts` so that module stays
 * under the raw-line cap.
 */

import {
  constants as fsConstants,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  unlinkSync
} from 'node:fs';
import { dirname, join } from 'node:path';
import { defaultStateRoot } from 'peaks-loop-workspace-runtime';

const REBUILD_LOCK_NAME = '.rebuild-binding.lock';

export function acquireRebuildLock(projectRoot: string): { fd: number; path: string } | null {
  const lockPath = join(defaultStateRoot(projectRoot), REBUILD_LOCK_NAME);
  const dir = dirname(lockPath);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  try {
    // O_EXCL (`wx` in Node): atomic create-or-fail; an existing lock means
    // another `rebuildBindingFromLegacy` invocation holds it.
    const fd = openSync(lockPath, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL);
    return { fd, path: lockPath };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'EEXIST') return null;
    throw err;
  }
}

export function releaseRebuildLock(lock: { fd: number; path: string } | null): void {
  if (lock === null) return;
  try {
    closeSync(lock.fd);
  } catch (err) {
    // best-effort close; surface to stderr so silent-warning-detector
    // does not flag the empty-catch. The next acquireRebuildLock will
    // still detect the stale lock via EEXIST and treat it as held,
    // which is the safer default.
    process.stderr.write(
      `[binding-store] close rebuild lock ${lock.path} failed: ${String(err)}\n`
    );
  }
  try {
    // unlinkSync is best-effort; a stale lock will be detected by
    // existsSync on the next acquire and treated as a held lock
    // (returning null), which is the safer default.
    unlinkSync(lock.path);
  } catch (err) {
    process.stderr.write(
      `[binding-store] unlink rebuild lock ${lock.path} failed: ${String(err)}\n`
    );
  }
}
