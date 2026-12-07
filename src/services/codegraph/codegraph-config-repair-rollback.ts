// src/services/codegraph/codegraph-config-repair-rollback.ts
//
// The read side of the repair writer's `.bak`: `rollbackCodegraphConfig`
// restores the bytes and the mode the backup saved. Split out of
// `codegraph-config-repair-writer.ts`, which re-exports this module's public
// surface.

import { readFileSync, statSync } from 'node:fs';

import {
  CODEGRAPH_CONFIG_BACKUP_SUFFIX,
  PERMISSION_BITS_MASK,
  errorMessage,
  linkOrDirectoryAt,
  writeConfigAtomic
} from './codegraph-config-file-io.js';

export type CodegraphConfigRollbackResult =
  | {
      readonly rolledBack: true;
      readonly configPath: string;
      readonly backupPath: string;
    }
  | {
      readonly rolledBack: false;
      readonly configPath: string;
      readonly backupPath: string;
      /** Why the rollback did not happen. Never `null` on this arm. */
      readonly error: string;
    };

/**
 * Put `configPath` back to the bytes `writeConfigBackup` saved beside it, and
 * back to the mode those bytes were saved with.
 *
 * This is the reverse of `applyCodegraphConfigRepair`'s write half and the only
 * reason the `.bak` exists: until this function, the backup had no reader
 * anywhere in the repository, so "byte-exact rollback" described a file nobody
 * ever restored.
 *
 * The guard is `linkOrDirectoryAt` — the SAME predicate that refuses to WRITE
 * through a link at the backup path refuses to READ through one here. The
 * attack it closes is the mirror image of the writer's: `config.json.bak` is
 * fixed and committable, so a repository that ships it as a link would
 * otherwise have the link's target's bytes published into `.codegraph/config.json`
 * as if they were the pre-repair config — attacker-chosen content, written
 * under the operator's own config path, from a file the operator never
 * reviewed. A refusal is a refusal and not a repair, at both ends.
 *
 * The restore runs through `writeConfigAtomic` (same-directory CSPRNG temp +
 * `renameSync`) for the same reason the backup write does: a crash mid-write
 * must leave the repaired config intact rather than a prefix of the restored
 * one, and the mode is applied to the TEMP before the rename so the published
 * file never exists at the process umask. The mode comes from `statSync` of the
 * backup, symmetrical with the write end: the copy carries the original
 * config's mode, so handing that mode back to the config restores what the
 * project had granted rather than this process's umask.
 *
 * A refusal, or a backup that cannot be read, is RETURNED rather than thrown:
 * the caller reports it as a field and must keep going — the forced rebuild it
 * was asked for still has to run. `writeConfigAtomic`'s own fs throw is left to
 * propagate, and the caller catches that too.
 */
export async function rollbackCodegraphConfig(
  configPath: string
): Promise<CodegraphConfigRollbackResult> {
  const backupPath = `${configPath}${CODEGRAPH_CONFIG_BACKUP_SUFFIX}`;

  const occupied = linkOrDirectoryAt(backupPath);
  if (occupied !== null) {
    return {
      rolledBack: false,
      configPath,
      backupPath,
      error:
        `codegraph config rollback ${backupPath}: refusing to restore ${occupied.preposition} ${occupied.kind} occupying ` +
        'this path. A backup this writer did not create is not a rollback point, and restoring through it ' +
        'would publish bytes nobody reviewed. Restore it by hand and re-run.'
    };
  }

  let originalText: string;
  let originalMode: number;
  try {
    originalText = readFileSync(backupPath, 'utf8');
    // `& PERMISSION_BITS_MASK` drops the file-type bits `statSync` packs above
    // the permission bits — `chmod` takes permission bits only.
    originalMode = statSync(backupPath).mode & PERMISSION_BITS_MASK;
  } catch (error) {
    return {
      rolledBack: false,
      configPath,
      backupPath,
      error: `codegraph config rollback: cannot read ${backupPath}: ${errorMessage(error)}`
    };
  }

  writeConfigAtomic(configPath, originalText, originalMode);

  return { rolledBack: true, configPath, backupPath };
}
