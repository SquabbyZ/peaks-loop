// src/services/codegraph/codegraph-config-file-io.ts
//
// The atomic file primitives behind the codegraph config repair writer:
// indentation-preserving serialization, the same-directory temp + rename
// replace, and the link/directory guard shared by the writer and the
// rollback. Split out of `codegraph-config-repair-writer.ts`, which
// re-exports the names its public surface needs.

import { randomBytes } from 'node:crypto';
import { chmodSync, lstatSync, renameSync, rmSync, writeFileSync } from 'node:fs';

/** Suffix of the byte-exact pre-repair copy kept next to the config. */
export const CODEGRAPH_CONFIG_BACKUP_SUFFIX = '.bak';

/** Random bytes in a temp file's name — enough to keep concurrent writers apart. */
const TEMP_RANDOM_BYTES = 6;

/** The owner-write permission bit, in the mode `stat`/`lstat` report. */
const OWNER_WRITE_BIT = 0o200;

/** The permission bits `chmod` accepts (`stat` also packs file-type bits above them). */
export const PERMISSION_BITS_MASK = 0o777;

/**
 * Detect the indentation the config already uses so the rewrite keeps
 * the file's shape instead of reformatting a third-party tool's file.
 *
 * A single-line (minified) config has no indentation to copy: `0` tells
 * `JSON.stringify` to emit compact JSON, so the file comes back as the
 * one-liner it went in as. `0` is NOT the same as "not set" here — an
 * omitted indent would also be compact, but returning a number keeps the
 * intent explicit at the call site.
 *
 * Falls back to two spaces when the file spans lines but has no indented
 * member.
 */
function detectIndent(text: string): string | number {
  if (!text.trimEnd().includes('\n')) {
    return 0;
  }
  const match = /\n([ \t]+)"/.exec(text);
  return match?.[1] ?? 2;
}

export function serializeConfig(config: Record<string, unknown>, originalText: string): string {
  const body = JSON.stringify(config, null, detectIndent(originalText));
  return originalText.endsWith('\n') ? `${body}\n` : body;
}

/**
 * Write `content` to `filePath` atomically: same-directory temp file,
 * then `renameSync` over the target.
 *
 * The file being written belongs to a THIRD-PARTY tool, so a crash or a
 * full disk mid-`writeFileSync` must never leave a half-written config
 * behind. `rename` within one directory is atomic, so a reader sees
 * either the old bytes or the new ones, never a prefix of the new ones.
 * The temp file lives next to the target (same directory ⇒ same
 * filesystem ⇒ the rename cannot degrade to a cross-device copy) and is
 * removed if the write or the rename fails.
 *
 * N5: the temp name carries the pid plus 6 random bytes. A FIXED
 * `${filePath}.tmp` is single-writer only, and this writer has three
 * reachable concurrent callers — a fresh `peaks codegraph init` (which
 * repairs then indexes), the pre-dispatch preflight, and the post-slice
 * autorefresh. Two overlapping writers sharing one temp name let one
 * `renameSync` publish a file the other was still writing, which is
 * exactly the half-written config the temp file exists to prevent. The
 * suffix keeps the temp in the SAME directory, so the rename stays
 * within one filesystem and therefore stays atomic.
 */
export function writeConfigAtomic(filePath: string, content: string, mode?: number): void {
  const tempPath = `${filePath}.${String(process.pid)}.${randomBytes(TEMP_RANDOM_BYTES).toString('hex')}.tmp`;
  try {
    writeFileSync(tempPath, content, 'utf8');
    if (mode !== undefined) {
      // The mode is applied to the TEMP, before the rename, so the
      // published file has it in the same atomic step — a `chmod` after
      // the rename would leave a window in which the file exists at the
      // process umask instead of the original's mode.
      chmodSync(tempPath, mode);
      // Windows cannot REPLACE a read-only destination: `renameSync` over
      // The only destination this branch ever sees read-only is this
      // writer's own previous `.bak`, which under A4 carries the original
      // config's mode — so a read-only config would make the SECOND repair
      // fail at the rename. Clear the bit and let the rename plus the mode
      // above put it back. A destination that is not a regular file is left
      // alone: `writeConfigBackup`'s link/directory guard has already
      // refused those before this function is reached.
      const existing = lstatSync(filePath, { throwIfNoEntry: false });
      if (existing !== undefined && existing.isFile() && (existing.mode & OWNER_WRITE_BIT) === 0) {
        chmodSync(filePath, existing.mode | OWNER_WRITE_BIT);
      }
    }
    renameSync(tempPath, filePath);
  } catch (error) {
    rmSync(tempPath, { force: true });
    throw error;
  }
}

/**
 * The shared shape of the two refusals this module makes at the FIXED,
 * therefore guessable, `config.json.bak` path: a symbolic link (bytes land in
 * whatever it points at), a directory (there is nowhere for them to land), or
 * a hard link (`nlink > 1` — another name shares this inode). Returns `null`
 * when the path is absent or is a plain regular file, the only two states both
 * ends of the rollback contract may act on.
 *
 * ONE predicate, two callers, and that is the point: `writeConfigBackup`
 * WRITES this copy and `rollbackCodegraphConfig` READS it back. A guard that
 * drifted between the two would leave the rollback trusting a path the writer
 * would have refused, so the refusal is the same at both ends because the
 * trust premise is the same at both ends.
 *
 * `lstat`, never `stat`: `stat` follows a link and reports the victim's
 * regular-file type, which is exactly the case both callers must refuse.
 */
export function linkOrDirectoryAt(
  path: string
): { readonly preposition: 'at' | 'through'; readonly kind: string } | null {
  const existing = lstatSync(path, { throwIfNoEntry: false });

  if (
    existing === undefined ||
    (!existing.isSymbolicLink() && !existing.isDirectory() && existing.nlink <= 1)
  ) {
    return null;
  }

  return {
    // "through" for a link (the bytes land in whatever it points at), "at" for
    // a directory (there is nowhere for them to land).
    preposition: existing.isDirectory() ? 'at' : 'through',
    kind: existing.isSymbolicLink()
      ? 'a symbolic link'
      : existing.isDirectory()
        ? 'a directory'
        : `a hard link (link count ${String(existing.nlink)})`
  };
}

/** The message of a thrown value, without assuming it is an `Error`. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
