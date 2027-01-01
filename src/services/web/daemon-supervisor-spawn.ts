import { spawn } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, statSync } from 'node:fs';
import { delimiter, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { getErrorMessage } from 'peaks-loop-shared/result';

import { DAEMON_DIR_MODE } from './daemon-registry.js';
import { resolvePlaywrightModule } from './playwright-loader.js';
import { webDir, webLogPath } from './web-artifact-paths.js';

/**
 * `daemon.log` is append-only and nothing reaps it, so a cold start truncates
 * it once it passes this. One boot line per start plus Playwright's own output
 * means the cap is reached in months of normal use and never in a test run —
 * the point is that the file has a bound at all.
 */
const MAX_LOG_BYTES = 1_048_576;

/**
 * This module's own directory — `<root>/src/services/web` or
 * `<root>/dist/services/web`.
 *
 * NOT `process.argv[1]`. The anchor has to be the running module, because
 * `argv[1]` is a different file in each of the three ways this code is entered:
 * `bin/peaks.js` for the packaged bin, `src/cli/index.ts` under `tsx`, and
 * `dist/cli/index.js` when the entry is invoked directly (R8's root cause).
 * The module's own location is the one fact that is always true.
 */
const MODULE_DIR = dirname(fileURLToPath(import.meta.url));

/** `<root>/src` or `<root>/dist` — the tree this code was loaded from. */
const TREE_DIR = resolve(MODULE_DIR, '..', '..');

/** Compiled trees run `.js` under `node`; the source tree is TypeScript. */
const SOURCE_TREE = extname(fileURLToPath(import.meta.url)) === '.ts';

/**
 * Absolute path of the daemon entry. The NAME is fixed by the tree we are
 * running from, so the two supported modes each get a target that exists:
 * `dist/services/web/daemon-entry.js` after `pnpm build`, and
 * `src/services/web/daemon-entry.ts` for `pnpm dev` / the test suite.
 */
export function daemonEntryPath(): string {
  return join(MODULE_DIR, SOURCE_TREE ? 'daemon-entry.ts' : 'daemon-entry.js');
}

/**
 * Absolute path of the peaks CLI entry — the file that owns
 * `sub-agent shutdown register`.
 *
 * Explicit, never `process.argv[1]`: the caller of `registerWithParent` is the
 * DAEMON, whose `argv[1]` is the daemon entry, so spawning it with CLI
 * arguments boots a second daemon instead of registering anything (R8).
 */
export function cliEntryPath(): string {
  return join(TREE_DIR, 'cli', SOURCE_TREE ? 'index.ts' : 'index.js');
}

/**
 * Arguments that make `node` run `entry`.
 *
 * A `.ts` entry needs the TypeScript loader, and it is attached with
 * `--require preflight.cjs --import loader.mjs` — the exact flags `tsx` passes
 * to its own child — rather than by running the `tsx` CLI.
 *
 * That distinction is not cosmetic. `windowsHide` applies to the process we
 * spawn and to nothing it spawns in turn: launching `node tsx-cli.mjs entry.ts`
 * makes tsx spawn a GRANDCHILD, and the grandchild has no `windowsHide` of ours
 * — so on Windows every dev-mode `peaks web` cold start popped a console window
 * the user could not close. Invoking the loader directly keeps it one process,
 * so the flag we already pass covers everything.
 *
 * Exported so the race test's caller process is launched through the same
 * shape as the daemon: two copies of these flags would drift.
 *
 * Both callers prepend `process.execPath` themselves, so this returns ONLY the
 * interpreter flags and the entry.
 */
export function interpreterArgs(entry: string): string[] {
  if (!entry.endsWith('.ts')) {
    return [entry];
  }
  const tsxDist = resolve(TREE_DIR, '..', 'node_modules', 'tsx', 'dist');
  const preflight = join(tsxDist, 'preflight.cjs');
  const loader = join(tsxDist, 'loader.mjs');
  if (!existsSync(preflight) || !existsSync(loader)) {
    throw new Error(
      `WEB_DAEMON_TSX_MISSING: ${entry} is TypeScript but the tsx loader is not installed at ${tsxDist}. ` +
        'Run `pnpm install`, or `pnpm build` to use the compiled daemon entry.'
    );
  }
  return [
    '--require',
    preflight,
    ...(supportsImportFlag() ? ['--import'] : ['--loader']),
    pathToFileURL(loader).href,
    entry
  ];
}

/**
 * The first Node releases that spell the ESM loader flag `--import`: 21.x, and
 * the 20.6 / 18.19 backports.
 */
const ESM_IMPORT_FLAG_MAJOR = 21;
const NODE_20_MAJOR = 20;
const ESM_IMPORT_FLAG_20_MINOR = 6;
const NODE_18_MAJOR = 18;
const ESM_IMPORT_FLAG_18_MINOR = 19;

/**
 * Whether this Node spells the ESM loader flag `--import`.
 *
 * It arrived in 20.6.0 (backported to 18.19.0); below that the spelling is
 * `--loader`, and passing `--import` is a bad option that kills the daemon at
 * startup — inside a `READY_TIMEOUT_MS = 20 s` wait whose only diagnosis is a
 * line in `daemon.log`. `engines.node` names a higher floor, but this function answers for
 * whatever interpreter the daemon is actually started with — a machine with several Nodes
 * can hand `--import` to an older one — so the flag cannot be unconditional. `tsx` gates
 * its own child the same way and this mirrors it.
 */
export function supportsImportFlag(nodeVersion: string = process.versions.node): boolean {
  const [major = 0, minor = 0] = nodeVersion.split('.').map(Number);
  return (
    major >= ESM_IMPORT_FLAG_MAJOR ||
    (major === NODE_20_MAJOR && minor >= ESM_IMPORT_FLAG_20_MINOR) ||
    (major === NODE_18_MAJOR && minor >= ESM_IMPORT_FLAG_18_MINOR)
  );
}

/**
 * The exact command `spawnDaemon` hands to `spawn`, resolved without launching
 * anything so a test can assert its shape.
 *
 * `process.execPath` directly — never `npx`, and therefore never the
 * `cmd.exe /d /s /c node …` that npm's own `run-script` puts between us and the
 * daemon (`@npmcli/run-script/lib/make-spawn-args.js` spawns with `shell: true`
 * and no `windowsHide`). That layer was three processes per cold start instead
 * of one, it re-parsed our `--require` / `--import` paths through a command
 * string, it cost 2.8–7.1 s of the ~3 s cold start, and the two intermediate
 * processes ignored `windowsHide` — the console-window incident, one layer down.
 */
export function daemonSpawnCommand(): { command: string; args: string[] } {
  return { command: process.execPath, args: interpreterArgs(daemonEntryPath()) };
}

/**
 * Spawn the detached daemon. Both stdio pipes are redirected to
 * `web/daemon/daemon.log` — a daemon that inherited our stdout, or wrote to
 * `cwd`, would be the sneakiest way to break AC1 (tech-doc §7.2 rule 6).
 */
export function spawnDaemon(projectRoot: string, sessionId: string): { pid: number | undefined } {
  const logPath = webLogPath(projectRoot, sessionId);
  mkdirSync(dirname(logPath), { recursive: true, mode: DAEMON_DIR_MODE });
  truncateLogIfOversized(logPath);
  const logFd = openSync(logPath, 'a');
  try {
    const invocation = daemonSpawnCommand();
    const child = spawn(invocation.command, invocation.args, {
      cwd: projectRoot,
      env: daemonEnv(projectRoot, sessionId),
      stdio: ['ignore', logFd, logFd],
      detached: true,
      // `detached` alone would give this daemon its own VISIBLE console window
      // on Windows — one the user cannot close, per spawn, for a process whose
      // whole purpose is to be invisible.
      windowsHide: true
    });
    // A `ChildProcess` that emits `error` with no listener is an uncaught
    // exception: the CLI would die with a raw ENOENT stack and exit 7 instead of
    // letting `ensureDaemon` report its own `WEB_DAEMON_TIMEOUT` envelope.
    child.on('error', (error) => {
      process.stderr.write(`peaks web: daemon spawn failed: ${getErrorMessage(error)}\n`);
    });
    child.unref();
    return { pid: child.pid };
  } finally {
    closeSync(logFd);
  }
}

/**
 * The daemon's environment.
 *
 * `npx` used to be what made `playwright` resolvable inside the daemon; the
 * daemon is now a direct child, so this process resolves the pinned package
 * itself and puts its `node_modules/.bin` first on the child's `PATH`. The
 * daemon's own resolution no longer reads `PATH` at all (`playwright-loader.ts`
 * scans only the module path and the npm exec cache — a PATH entry is an
 * attacker-influenceable root), so this prepend is what keeps the bare `npx`
 * that POSIX reaches for pointing at the pinned package. Unresolvable here
 * means the daemon answers its first browser op with `PLAYWRIGHT_NOT_RESOLVABLE`
 * rather than silently reaching for a shell.
 */
function daemonEnv(projectRoot: string, sessionId: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PEAKS_WEB_PROJECT_ROOT: projectRoot,
    PEAKS_WEB_SESSION_ID: sessionId,
    PEAKS_WEB_ARTIFACT_DIR: webDir(projectRoot, sessionId),
    PEAKS_DISPATCH_ID: process.env['PEAKS_DISPATCH_ID'] ?? 'current'
  };
  const playwrightBin = playwrightBinDir();
  if (playwrightBin !== null) {
    // Windows spells it `Path`; two case-variant keys make `CreateProcess`
    // resolve the search path non-deterministically, so the old key goes.
    for (const key of Object.keys(env)) {
      if (key.toUpperCase() === 'PATH') {
        delete env[key];
      }
    }
    env['PATH'] = `${playwrightBin}${delimiter}${process.env['PATH'] ?? ''}`;
  }
  return env;
}

/** `<…>/node_modules/.bin` for the resolved Playwright, or `null` when absent. */
function playwrightBinDir(): string | null {
  try {
    return join(dirname(dirname(resolvePlaywrightModule())), '.bin');
  } catch (error: unknown) {
    void error; // Playwright not resolvable: no bin dir to add.
    return null;
  }
}

/** Truncate the daemon's log at cold start once it has outgrown the cap. */
function truncateLogIfOversized(logPath: string): void {
  try {
    if (statSync(logPath).size > MAX_LOG_BYTES) {
      closeSync(openSync(logPath, 'w'));
    }
  } catch (error: unknown) {
    void error; // No log yet.
  }
}
