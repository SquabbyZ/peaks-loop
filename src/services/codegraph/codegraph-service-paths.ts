// src/services/codegraph/codegraph-service-paths.ts
//
// The data-directory / init-guard half of `codegraph-service.ts`: where this
// project's `.codegraph/` lives, the containment refusal that guards every
// write through it, and the init-status probe. `codegraph-service.ts`
// re-exports this module's public surface, so every existing import site keeps
// resolving unchanged.

import { existsSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { isInsidePath } from '../../shared/path-utils.js';

/**
 * Resolve `--project` to an existing directory, CANONICALIZED through
 * `realpathSync.native`.
 *
 * Exported because the CLI's repair verbs used to hand-roll `resolve()` +
 * `statSync().isDirectory()` and skip the canonicalization, so the config /
 * backup paths they reported and wrote were alias-dependent: a symlinked or
 * short-named project root produced paths naming a different directory from
 * the one every other codegraph command (all of which spawn through
 * `createCodegraphInvocation`, i.e. through this function) reports on.
 * Callers that need the same root upstream will be spawned with must call
 * this rather than re-implement it.
 */
export function resolveProjectRoot(project: string): string {
  const projectRoot = resolve(project);

  try {
    if (!statSync(projectRoot).isDirectory()) {
      throw new Error('Project path must exist and be a directory');
    }

    return realpathSync.native(projectRoot);
  } catch {
    throw new Error('Project path must exist and be a directory');
  }
}

/* ──────────────────────────────────────────────────────────────────────
 * codegraph data-directory resolution — root `.codegraph/` only.
 * ────────────────────────────────────────────────────────────────────── */

/**
 * Single managed codegraph data directory name, relative to the
 * project root. peaks-loop always reads/writes
 * `<projectRoot>/.codegraph/` and spawns the upstream binary with
 * `cwd = <projectRoot>` so its default discovery lands on the same
 * directory.
 */
export const CODEGRAPH_DIR_NAME = '.codegraph';
/**
 * Marker file peaks-loop writes inside the resolved codegraph dir
 * after a successful upstream init. Its presence distinguishes
 * peaks-loop-managed schemas from foreign ones (aider / cody /
 * etc. all happily use the same directory name).
 */
export const CODEGRAPH_MARKER_NAME = '.peaks-loop-marker';
/**
 * Upstream SQLite schema filename. `isCodegraphInitialized` mirrors
 * `@colbymchenry/codegraph`'s `isInitialized`, which requires this file
 * (not just the `.codegraph/` directory) to exist.
 */
export const CODEGRAPH_DB_NAME = 'codegraph.db';
export const CODEGRAPH_INIT_CONFLICT_EXIT_CODE = 73;

export type ResolvedCodegraphLocation = {
  readonly source: 'root';
  /** Absolute path the upstream binary should be spawned with. */
  readonly cwd: string;
  /** Absolute path to the data directory codegraph reads/writes. */
  readonly codegraphDir: string;
};

/**
 * Root-only resolver: peaks-loop always manages
 * `<projectRoot>/.codegraph/`. Returns the cwd the upstream codegraph
 * binary should be spawned with (= project root, so the binary's
 * default discovery reads `<projectRoot>/.codegraph/`) and the
 * absolute data-dir path. Pure path computation; no fs IO.
 */
export function resolveCodegraphProjectRoot(projectRoot: string): ResolvedCodegraphLocation {
  return {
    source: 'root',
    cwd: projectRoot,
    codegraphDir: join(projectRoot, CODEGRAPH_DIR_NAME)
  };
}

/**
 * Resolve `<projectRoot>/.codegraph/` and REFUSE it when the directory it
 * actually names is not contained by the canonical project root. Returns the
 * canonicalized directory on success.
 *
 * Slice-002 S12 (security R1). The H1 fix refuses a link planted at the
 * backup FILE path, but the DIRECTORY that path lives in was never checked:
 * with `<root>/.codegraph` as a junction (or a symlink) to another directory,
 * every existing probe passed — `defaultCodegraphInitGuard` probes with
 * `statSync`, which follows — and `applyCodegraphConfigRepair` rewrote
 * `<linked>/config.json` and created `<linked>/config.json.bak`. That is a
 * write outside the project, into a directory chosen by whoever committed
 * the link, and `.codegraph/` has no gitignore coverage in a consumer
 * project (the same argument that made H1 reachable). Its bound is real but
 * not a containment argument: `applyCodegraphConfigRepair` parses and
 * validates the target as a codegraph config before it writes anything, so
 * the clean chain is cross-project config tampering rather than an arbitrary
 * overwrite. Slice-001's audit recorded "all write targets are constants
 * under `projectRoot`" as CLEAN; this check is what makes that true.
 *
 * The predicate is CONTAINMENT, deliberately not link-ness. A link that
 * resolves to a directory still inside the project root is allowed, because
 * refusing every link would fail closed on a state a user may legitimately
 * have (a derived `.codegraph/` kept inside the repo). What is refused is a
 * `.codegraph` that ESCAPES the root, which no legitimate layout needs.
 *
 * Both sides go through the repo's own canonicalization rather than a second
 * hand-rolled comparison — `resolveProjectRoot`'s `realpathSync.native` (the
 * M1 fix) and `isInsidePath` from `shared/path-utils.ts`. `realpath` is what
 * makes a junction resolve at all (verified on Windows: `lstat` reports a
 * junction as a symlink and `realpathSync.native` returns its target), and
 * it is the normalization every codegraph invocation already spawns under.
 *
 * An ABSENT directory is returned as-is, not refused: nothing exists to
 * contain yet, and the write this guard precedes cannot create it — a
 * `<root>/.codegraph/config.json` whose directory does not resolve fails
 * with ENOENT before anything is written. The read the writer does first
 * would throw ENOENT anyway.
 */
export function assertCodegraphDirContained(projectRoot: string): string {
  const canonicalRoot = resolveProjectRoot(projectRoot);
  const codegraphDir = join(canonicalRoot, CODEGRAPH_DIR_NAME);

  if (!existsSync(codegraphDir)) {
    return codegraphDir;
  }

  let canonicalDir: string;
  try {
    canonicalDir = realpathSync.native(codegraphDir);
  } catch (error) {
    // Containment cannot be VERIFIED, so it is not asserted. An opaque
    // errno here would read as a filesystem glitch rather than the refusal
    // it is.
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `codegraph directory ${codegraphDir}: refusing to write through it — the directory could not ` +
        `be canonicalized (${detail}), so containment under the project root cannot be verified.`
    );
  }

  // Equality is refused as well as "outside": a `.codegraph` resolving to the
  // project root itself is technically contained, but it would place
  // `config.json` and `config.json.bak` AT the root, overwriting two files
  // that belong to the user.
  if (canonicalDir === canonicalRoot || !isInsidePath(canonicalDir, canonicalRoot)) {
    throw new Error(
      `codegraph directory ${codegraphDir}: refusing to write through it — it resolves to ` +
        `${canonicalDir}, which is not inside the project root ${canonicalRoot}. A junction or ` +
        'symbolic link here redirects every codegraph config write outside the project. Remove ' +
        'the link (or point `peaks` at the project that owns that directory) and re-run.'
    );
  }

  return canonicalDir;
}

export type CodegraphInitGuardResult =
  // 'fresh' covers BOTH "no .codegraph/ dir yet" AND the dangling state
  // "dir + marker present but no codegraph.db" — both should run
  // upstream `codegraph init`.
  | { status: 'fresh'; codegraphDir: string }
  | { status: 'noop-already-peaks-loop'; codegraphDir: string }
  | { status: 'conflict-foreign-schema'; codegraphDir: string };

export class CodegraphInitConflictError extends Error {
  public readonly code = 'CODEGRAPH_INIT_CONFLICT';
  public readonly exitCode = CODEGRAPH_INIT_CONFLICT_EXIT_CODE;

  public constructor(
    message: string,
    public readonly codegraphDir: string
  ) {
    super(message);
    this.name = 'CodegraphInitConflictError';
  }
}

export type CodegraphInitGuard = (projectRoot: string) => CodegraphInitGuardResult;

/**
 * True when `<projectRoot>/.codegraph/codegraph.db` exists. Mirrors
 * upstream `@colbymchenry/codegraph` `isInitialized`: the `.codegraph/`
 * directory alone (or with only the peaks-loop marker) is NOT initialized.
 * Pure fs probe; never throws.
 */
export function isCodegraphInitialized(projectRoot: string): boolean {
  return existsSync(join(projectRoot, CODEGRAPH_DIR_NAME, CODEGRAPH_DB_NAME));
}

/**
 * Inspect a candidate codegraph directory and return its guard
 * status. A file (or symlink-to-file) at the path counts as a
 * foreign-schema conflict because it blocks directory creation.
 */
function inspectCandidateCodegraphDir(codegraphDir: string): CodegraphInitGuardResult {
  let isDir = false;
  try {
    isDir = statSync(codegraphDir).isDirectory();
  } catch {
    isDir = false;
  }
  if (!isDir) {
    return { status: 'conflict-foreign-schema', codegraphDir };
  }

  const markerPath = join(codegraphDir, CODEGRAPH_MARKER_NAME);
  if (existsSync(markerPath)) {
    // Marker present but no codegraph.db → the dangling state left by the
    // upstream init). Report 'fresh' so consumers re-run upstream init
    // (idempotent, creates the db) instead of treating the schema as
    // fully initialized.
    if (!existsSync(join(codegraphDir, CODEGRAPH_DB_NAME))) {
      return { status: 'fresh', codegraphDir };
    }
    return { status: 'noop-already-peaks-loop', codegraphDir };
  }

  return { status: 'conflict-foreign-schema', codegraphDir };
}

/**
 * Root-only init guard: probes `<projectRoot>/.codegraph/`. 'fresh'
 * is returned when the directory does not exist yet OR when it exists
 * with the peaks-loop marker but no `codegraph.db` (dangling), so the
 * next `peaks codegraph init` creates the root `.codegraph/` directory
 * and its SQLite schema.
 */
export function defaultCodegraphInitGuard(projectRoot: string): CodegraphInitGuardResult {
  const codegraphDir = join(projectRoot, CODEGRAPH_DIR_NAME);

  if (!existsSync(codegraphDir)) {
    return { status: 'fresh', codegraphDir };
  }

  return inspectCandidateCodegraphDir(codegraphDir);
}

/**
 * Pure-fs helper that stamps the peaks-loop marker AFTER a
 * successful upstream init. The CLI action must call this after
 * `executeCodegraphInvocation` returns exit 0.
 */
export function writeCodegraphMarker(codegraphDir: string): void {
  writeFileSync(join(codegraphDir, CODEGRAPH_MARKER_NAME), 'peaks-loop-managed\n', 'utf8');
}

/**
 * Test seam — pure stub of the default guard. Lets callers inject a
 * pre-computed outcome without touching the real filesystem.
 */
export function constantCodegraphInitGuard(outcome: CodegraphInitGuardResult): CodegraphInitGuard {
  return () => outcome;
}
