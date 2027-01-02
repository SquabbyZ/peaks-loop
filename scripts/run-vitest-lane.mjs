#!/usr/bin/env node
// scripts/run-vitest-lane.mjs
//
// Cross-platform entry for the two unit-suite lanes. `fast` runs the unit suite
// without the slow files listed in config/vitest-slow-lane.json; vitest.config.ts
// reads PEAKS_TEST_LANE (fast appends the slow list to test.exclude). `full` runs
// the whole suite.
//
// A fast invocation that names an explicit existing file switches to the full
// lane, so `pnpm test tests/unit/<slow-file>.test.ts` still runs that file. A
// directory or glob pattern keeps the fast lane.
//
// argv: node scripts/run-vitest-lane.mjs <fast|full> [vitest args...]
//
// No shell and no npx: the local vitest entry runs under the same node that runs
// this script, so it works on Windows where npx is a .cmd shim.

import { spawn } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const VITEST_ENTRY = resolve(ROOT, 'node_modules', 'vitest', 'vitest.mjs');
const SLOW_LIST_PATH = resolve(ROOT, 'config', 'vitest-slow-lane.json');
const LANES = new Set(['fast', 'full']);

/** True when argv names a file on disk; a directory or a glob is not a file. */
function existsAsFile(arg) {
  const stats = statSync(resolve(process.cwd(), arg), { throwIfNoEntry: false });
  return stats?.isFile() ?? false;
}

/**
 * Decide the lane from argv (the lane token first, then vitest args). Pure: the
 * caller supplies the file probe, so a unit test can drive every shape without
 * spawning a child process.
 */
export function resolveLane(argv, { existsFile = existsAsFile } = {}) {
  const args = [...argv];
  const requested = LANES.has(args[0]) ? args.shift() : 'fast';
  if (requested === 'full') return 'full';
  return args.some((arg) => !arg.startsWith('-') && existsFile(arg)) ? 'full' : 'fast';
}

/** The env for a lane: the explicit lane variable vitest.config.ts reads. */
export function laneEnv(lane, baseEnv = process.env) {
  return { ...baseEnv, PEAKS_TEST_LANE: lane };
}

/** How many slow files the fast lane skips, read from the committed list. */
function slowFileCount() {
  const parsed = JSON.parse(readFileSync(SLOW_LIST_PATH, 'utf8'));
  const files = typeof parsed === 'object' && parsed !== null ? parsed.files : undefined;
  if (!Array.isArray(files)) {
    throw new Error(`${SLOW_LIST_PATH} must carry a "files" array`);
  }
  return files.length;
}

/** Resolve the lane, print one line, and run the local vitest entry. */
async function run() {
  const argv = process.argv.slice(2);
  const lane = resolveLane(argv);
  const args = LANES.has(argv[0]) ? argv.slice(1) : argv;
  const skipped = lane === 'fast' ? slowFileCount() : 0;
  console.log(
    lane === 'fast'
      ? `[vitest-lane] fast lane — ${skipped} slow files skipped; run \`pnpm test:full\` for the whole suite.`
      : `[vitest-lane] full lane — ${skipped} slow files skipped; running the whole suite.`
  );
  const code = await new Promise((resolveRun) => {
    const child = spawn(process.execPath, [VITEST_ENTRY, 'run', ...args], {
      env: laneEnv(lane),
      stdio: 'inherit',
      shell: false,
      windowsHide: true
    });
    child.on('exit', (exitCode) => resolveRun(exitCode ?? 1));
    child.on('error', (err) => {
      console.error(`[vitest-lane] cannot spawn ${process.execPath}: ${err.code ?? err.message}`);
      resolveRun(1);
    });
  });
  process.exit(code);
}

const invokedAsMain =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (invokedAsMain) {
  run().catch((err) => {
    console.error(`[vitest-lane] fatal: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
