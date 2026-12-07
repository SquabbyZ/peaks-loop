// src/services/codegraph/codegraph-config-repair-writer.ts
//
// The pure exclude repair plan (`repairCodegraphExclude`) and the writer that
// applies it to this project's codegraph config in ONE atomic rewrite, plus
// the byte-exact `<config>.bak` copy it keeps for rollback. The rollback that
// reads that copy back lives in `codegraph-config-repair-rollback.ts`; the
// atomic file primitives live in `codegraph-config-file-io.ts`. Both are
// re-exported here, so every existing import site keeps resolving unchanged.
//
// WHICH FILE that is comes from `codegraph-project-config.ts` — upstream reads
// `<root>/codegraph.json` from 1.6.x and `<root>/.codegraph/config.json`
// before it. The read and the write go through that ONE resolver, so a repair
// cannot report success against a file upstream never consults.
//
// The include axis used to have a plan here too (`repairCodegraphInclude`).
// It is gone: it existed to append the extensions upstream's own `include`
// TEMPLATE omitted, and 1.6.x ships no template — while `include` itself came
// to mean "force INTO the index even when `.gitignore` drops it", so appending
// every supported extension would have told upstream to index gitignored
// source. See `codegraph-exclude-repair.ts` for the disposition.

import { readFileSync, statSync } from 'node:fs';

import { assertStringArray } from './codegraph-exclude-reconciler.js';
import {
  CODEGRAPH_CONFIG_BACKUP_SUFFIX,
  PERMISSION_BITS_MASK,
  linkOrDirectoryAt,
  serializeConfig,
  writeConfigAtomic
} from './codegraph-config-file-io.js';
import { resolveCodegraphConfigSource } from './codegraph-project-config.js';
import { assertCodegraphDirContained } from './codegraph-service.js';

export { CODEGRAPH_CONFIG_BACKUP_SUFFIX } from './codegraph-config-file-io.js';
export {
  rollbackCodegraphConfig,
  type CodegraphConfigRollbackResult
} from './codegraph-config-repair-rollback.js';

// ─────────────────────────────────────────────────────────────────────
// Pure plans
// ─────────────────────────────────────────────────────────────────────

export type CodegraphExcludeRepairPlan = {
  /** True when at least one rule would actually be dropped. */
  readonly changed: boolean;
  /** The `exclude` array after the removal. */
  readonly exclude: readonly string[];
  /** Rules actually present in `exclude` and dropped, in config order. */
  readonly removedRules: readonly string[];
};

/**
 * Pure: given the current `exclude` list and the rules to drop, return
 * the new list. No fs, no clock, no serialization.
 *
 * A rule named in `rulesToRemove` but absent from `exclude` is NOT
 * invented — the result is a subset of the input, so a caller can
 * never add a rule by accident. Removing an already-absent rule is a
 * no-op, which is what makes the whole repair idempotent: feeding the
 * repaired list back in yields `changed: false`.
 */
export function repairCodegraphExclude(input: {
  readonly exclude: readonly string[];
  readonly rulesToRemove: readonly string[];
}): CodegraphExcludeRepairPlan {
  const removable = new Set(input.rulesToRemove);
  // De-duplicated, order-preserving. A config that lists the same rule
  // twice would otherwise be counted twice here, and this array is what
  // the caller reports to the user as "rules removed".
  const removedRules = [...new Set(input.exclude.filter((rule) => removable.has(rule)))];

  if (removedRules.length === 0) {
    return { changed: false, exclude: input.exclude, removedRules: [] };
  }

  return {
    changed: true,
    exclude: input.exclude.filter((rule) => !removable.has(rule)),
    removedRules
  };
}

// ─────────────────────────────────────────────────────────────────────
// Writer
// ─────────────────────────────────────────────────────────────────────

export type CodegraphConfigRepairPlan = {
  /** Rules from the exclude reconciler to drop. */
  readonly rulesToRemove: readonly string[];
};

export type CodegraphConfigRepairOutcome =
  | {
      readonly applied: false;
      readonly reason: 'nothing-to-repair';
      readonly removedRules: readonly string[];
    }
  | {
      readonly applied: true;
      readonly configPath: string;
      readonly backupPath: string;
      readonly removedRules: readonly string[];
      readonly excludeCountBefore: number;
      readonly excludeCountAfter: number;
    };

/**
 * Copy the config's ORIGINAL bytes to `config.json.bak`, refusing to write
 * through a link that already occupies that path.
 *
 * The backup path is FIXED (`<configPath>.bak`) and therefore guessable, and
 * `.codegraph/config.json.bak` is committable in a consumer project. So a
 * repository can ship that path as a link to an arbitrary file of the
 * attacker's choosing plus a `config.json` that merely OMITS an extension —
 * which is the DEFAULT state of every config written before the include axis
 * existed — and any repair-seam run (a fresh `peaks codegraph init`, the
 * pre-dispatch preflight, the post-slice autorefresh, or either explicit
 * repair verb) would write the whole attacker-authored config file through
 * that link. Arbitrary file overwrite, as the invoking user, with no
 * operator action. `writeFileSync`'s default `'w'` flag is
 * `O_WRONLY|O_CREAT|O_TRUNC`: it follows a symlink and it truncates a hard
 * link's shared inode, so it is the wrong primitive here.
 *
 * Two independent refusals, because either one alone leaves a case open:
 *
 *   1. `lstat` (never `stat`) rejects a SYMBOLIC LINK — `stat` would follow
 *      it and report the victim's regular-file type — and a HARD LINK, which
 *      `lstat` cannot distinguish by type but the link count exposes
 *      (`nlink > 1` means another name shares this inode, so writing here
 *      writes to that file too). Both are refusals, not repairs: silently
 *      replacing someone else's link is not this writer's decision to make.
 *   2. The copy goes through `writeConfigAtomic` (CSPRNG temp + `renameSync`),
 *      so even an entry that appears between the `lstat` and the write is
 *      REPLACED rather than written through — `rename` never follows the
 *      destination's link, and it never truncates the destination's inode.
 *      That also makes the backup atomic, which the module header's
 *      byte-exact-rollback promise needs and a bare `writeFileSync` did not
 *      provide.
 *
 * What is NOT refused: a regular file at the backup path with a link count
 * of 1. That is this writer's own previous backup (a project may legitimately
 * drift and be repaired twice), and replacing it atomically is exactly what
 * the `rename` in (2) does. `O_EXCL` alone would have refused that legitimate
 * case along with the attack, which is why the guard is a link test rather
 * than an existence test.
 *
 * `writeFileSync` there is called only after parsing and planning have both
 * succeeded, so a refusal leaves the config BYTES UNTOUCHED — the throw
 * propagates out of `applyCodegraphConfigRepair` before the rewrite.
 *
 * The copy carries the ORIGINAL CONFIG'S MODE, because the mode is part of
 * what a rollback restores. The `.bak` exists so an operator can put the
 * previous config back with a `mv`, and a restore that hands back a file
 * whose permissions were decided by this process's umask is not a restore: a
 * `0600` config would come back as `0644` — group- and world-readable, a
 * permission the project never granted it.
 *
 * The mode is read with `statSync` on the config (not `lstatSync`, and not
 * from the caller): the caller has just read that file's bytes, so it
 * exists, and a config that is itself a symlink is a case upstream's own
 * reader follows — the permissions that matter are the ones the operator
 * sees on the config.
 *
 * NOT applied to the config rewrite beside it, deliberately: that path
 * (`writeConfigAtomic(configPath, …)` with no mode) keeps the process
 * default, which is what upstream's own `init` produces. Stated rather than
 * left silent — see this batch's RD artifact, section A4.
 */
function writeConfigBackup(configPath: string, originalText: string): string {
  const backupPath = `${configPath}${CODEGRAPH_CONFIG_BACKUP_SUFFIX}`;
  const occupied = linkOrDirectoryAt(backupPath);

  if (occupied !== null) {
    throw new Error(
      `codegraph config backup ${backupPath}: refusing to write ${occupied.preposition} ${occupied.kind} occupying ` +
        'this path. Another file or directory shares it, so a backup written here would overwrite ' +
        'that. Remove it (or point `peaks` at a project root whose `.codegraph/` it owns) and re-run.'
    );
  }

  // The ORIGINAL config's mode travels with the copy. `PERMISSION_BITS_MASK`
  // drops the file-type bits `statSync` packs above the permission bits —
  // `chmod` takes permission bits only.
  writeConfigAtomic(backupPath, originalText, statSync(configPath).mode & PERMISSION_BITS_MASK);

  return backupPath;
}

/**
 * Apply the exclude repair to this project's codegraph config in one atomic
 * rewrite.
 *
 * No-op (and no write, no mtime change, no backup) when the rule list is
 * empty. Otherwise: back up the original bytes to `config.json.bak`, then
 * rewrite the file with `exclude` reduced by exactly the rules that were
 * both requested and present.
 *
 * ONE rewrite, not two. A caller that dropped the offending `exclude` rules
 * in separate writes would need two backups to stay rollback-exact. One
 * rewrite through the same-directory temp file has neither property.
 *
 * Throws only on real fs/parse failures and on the containment refusal
 * above — the caller decides whether that is fatal (`repair-exclude` /
 * `repair-index` → non-zero exit) or a surfaced warning (`init` → keep
 * going, the init itself already succeeded). Both are refusals BEFORE
 * anything is written, so a throw can never half-apply.
 */
export function applyCodegraphConfigRepair(
  projectRoot: string,
  repair: CodegraphConfigRepairPlan
): CodegraphConfigRepairOutcome {
  if (repair.rulesToRemove.length === 0) {
    return { applied: false, reason: 'nothing-to-repair', removedRules: [] };
  }

  // Containment FIRST — before even reading (S12 / security R1). The `.bak`
  // guard below protects a FILE path; this protects the DIRECTORY it lives
  // in, so `<root>/.codegraph` as a junction cannot redirect the rewrite (or
  // the parsed read) into another project. Called for its refusal only: the
  // write target stays derived from the caller's `projectRoot`, so this
  // verb's canonicalization remains where L2/S5 put it, at the CLI edge.
  assertCodegraphDirContained(projectRoot);

  // The file WRITTEN is the file READ — both come from the one resolver, so a
  // repair can never report success against a file upstream does not consult.
  const configPath = resolveCodegraphConfigSource(projectRoot).configPath;
  const originalText = readFileSync(configPath, 'utf8');

  const parsed: unknown = JSON.parse(originalText);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`codegraph config ${configPath}: expected a JSON object`);
  }
  const record = parsed as Record<string, unknown>;
  const exclude = assertStringArray(record.exclude, 'exclude', configPath);

  const excludePlan = repairCodegraphExclude({ exclude, rulesToRemove: repair.rulesToRemove });

  if (!excludePlan.changed) {
    return { applied: false, reason: 'nothing-to-repair', removedRules: [] };
  }

  const backupPath = writeConfigBackup(configPath, originalText);

  // Spread first, then replace the key that changed — every other key keeps
  // its original value AND its original position in the serialized object, so
  // a key this repair does not own (`extensions`, `include`, anything a newer
  // upstream adds) survives byte-for-byte.
  const nextRecord: Record<string, unknown> = { ...record, exclude: excludePlan.exclude };
  writeConfigAtomic(configPath, serializeConfig(nextRecord, originalText));

  return {
    applied: true,
    configPath,
    backupPath,
    removedRules: excludePlan.removedRules,
    excludeCountBefore: exclude.length,
    excludeCountAfter: excludePlan.exclude.length
  };
}
