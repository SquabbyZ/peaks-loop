/**
 * `--version` inputs for `peaks prd handoff init`, split out of
 * `prd-commands.ts` (file-size cap).
 *
 * v1 / omitted is the bare `handoff-<rid>.md`, so the pre-versioning bytes are
 * unchanged. n >= 2 adds `-v<n>` and a `supersedes` pointer. A bad version is
 * an error the command's existing catch reports; keeping its branch here holds
 * the action handler's measured complexity at its recorded baseline.
 */
import { isAbsolute, resolve } from 'node:path';

import {
  handoffSupersedesRelativePath,
  handoffVersionedRelativePath
} from '../../services/prd/handoff-path-resolution.js';

class InvalidHandoffVersionError extends Error {}

export function handoffInitFailureCodeFor(error: unknown): string {
  return error instanceof InvalidHandoffVersionError
    ? 'HANDOFF_INVALID_VERSION'
    : 'HANDOFF_INIT_FAILED';
}

/**
 * Resolve `--version` from the raw argv when Commander's root-level
 * `-v, --version` swallowed the flag before the `prd handoff init` action ran.
 *
 * `src/cli/program.ts` registers `-v, --version` on the ROOT command. Its
 * inherited (non-positional) parsing recognises a parent's options anywhere on
 * the line, so `peaks prd handoff init --version 2` consumes the flag at the
 * root and leaves `2` as a leftover operand; the subcommand action sees
 * `options.version === undefined` and silently writes v1. The inline
 * `--version=2` form reaches the subcommand and works. This fallback reads the
 * token after `--version`, or the inline value, and validates it with the same
 * positive-integer rule. Do NOT enable positional options on the root: the
 * CLI relies on inherited global flags after a subcommand.
 */
export function resolveHandoffVersionFromArgv(
  optionsVersion: string | undefined,
  argv: readonly string[]
): number {
  if (optionsVersion !== undefined) return resolveHandoffVersion(optionsVersion);
  const start = argv.indexOf('prd');
  const relevant = start === -1 ? argv : argv.slice(start);
  const inline = relevant.find((arg) => arg.startsWith('--version='));
  if (inline !== undefined) return resolveHandoffVersion(inline.slice('--version='.length));
  const flagIndex = relevant.lastIndexOf('--version');
  if (flagIndex === -1) return 1;
  const candidate = relevant[flagIndex + 1];
  if (candidate === undefined || candidate.startsWith('-')) {
    throw new InvalidHandoffVersionError('--version requires a value');
  }
  return resolveHandoffVersion(candidate);
}

/** n is a positive integer; 1 / absent is the bare file. Throws on anything
 *  else, before any body is read or written. */
export function resolveHandoffVersion(raw: string | undefined): number {
  if (raw === undefined) return 1;
  const trimmed = raw.trim();
  if (!/^[1-9]\d*$/.test(trimmed)) {
    throw new InvalidHandoffVersionError(`--version must be a positive integer, got "${raw}"`);
  }
  return Number.parseInt(trimmed, 10);
}

/**
 * F18: resolve a `prd handoff verify --path` value. An absolute path is used
 * as-is; a relative one is resolved against `--project` when given, so the
 * caller does not have to switch cwd. Without `--project` the value is
 * returned unchanged (the pre-F18 behavior).
 */
export function resolveHandoffReadPath(path: string, project?: string): string {
  if (project === undefined || isAbsolute(path)) return path;
  return resolve(project, path);
}

/** The two frontmatter/path fields a versioned handoff adds. */
export function versionedHandoffFields(
  sessionId: string,
  rid: string,
  version: number
): { handoffPath: string; supersedes: string } {
  const supersedes = handoffSupersedesRelativePath(rid, version);
  if (supersedes === undefined) {
    throw new Error(`handoff version ${version} has no predecessor to supersede`);
  }
  return { handoffPath: handoffVersionedRelativePath(sessionId, rid, version), supersedes };
}
