// tests/unit/_setup/cli-invocation.ts
//
// The argv prefix that runs THIS repository's CLI for a test subprocess.
//
// The default has always been the TypeScript source through the tsx loader.
// Starting tsx costs about 2.5 s per child on Windows because it compiles the
// CLI's module graph on every spawn, while the compiled CLI (`dist/cli/index.js`)
// starts in about 1.2 s. Hook tests that spawn the CLI once per case therefore
// spend most of their wall clock on tsx startup, not on the gate itself.
//
// The compiled tree is used only when `scripts/dist-freshness.mjs` proves it was
// built from the current `src/` (content digest recorded by `pnpm build`, mtime
// fallback for an unstamped tree). A stale or missing `dist/` falls back to the
// tsx source invocation, so a local test run never measures old code. CI runs
// the build before the test job, so the fast path is the normal one there.

import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { evaluateDistFreshness } from '../../../scripts/dist-freshness.mjs';

/** This repository's root. */
export const REPO_ROOT = resolve(__dirname, '..', '..', '..');

/** The source CLI entry point. */
const SOURCE_CLI = join(REPO_ROOT, 'src', 'cli', 'index.ts');

/** The TSX loader the source CLI is run through when dist is not fresh. */
const TSX_LOADER = join(REPO_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');

/** The compiled CLI entry point produced by `pnpm build`. */
const DIST_CLI = join(REPO_ROOT, 'dist', 'cli', 'index.js');

let cachedPrefix: readonly string[] | null = null;

/**
 * The argv elements to pass to `process.execPath` before the CLI's own args:
 * `[distCli]` when the build is fresh, otherwise `[tsxLoader, sourceCli]`.
 */
export function cliInvocationPrefix(): readonly string[] {
  if (cachedPrefix !== null) return cachedPrefix;
  let fresh = false;
  try {
    fresh = evaluateDistFreshness(REPO_ROOT).state === 'fresh';
  } catch {
    fresh = false;
  }
  cachedPrefix = fresh && existsSync(DIST_CLI) ? [DIST_CLI] : [TSX_LOADER, SOURCE_CLI];
  return cachedPrefix;
}

/** The full argv for `process.execPath` that runs this repository's CLI. */
export function cliInvocationArgv(args: readonly string[]): string[] {
  return [...cliInvocationPrefix(), ...args];
}
