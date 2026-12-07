import type { SliceCheckStage } from './slice-check-types.js';
import {
  resolveLocalBinary,
  runCommand,
  tailLines,
  unresolvedBinaryStage
} from './slice-check-runner.js';

const UNIT_TESTS_TIMEOUT_MS = 600_000;
const UNIT_TEST_TAIL_LINES = 12;

interface VitestSummary {
  tests: number;
  passed: number;
  failed: number;
  skipped: number;
  durationMs: number;
}

function parseVitestSummary(stdout: string, fallbackDuration: number): VitestSummary {
  // Vitest 2.x prints e.g. "Test Files  1 passed (1)" and "Tests  1 passed (1)"
  // and "Duration  0.50s" or "Duration  1.23s". Be lenient with regex.
  const testsMatch = /Tests?\s+(\d+)\s+(?:passed|run)/.exec(stdout);
  const failedMatch = /Tests?\s+(\d+)\s+failed/.exec(stdout);
  const skippedMatch = /Tests?\s+(\d+)\s+skipped/.exec(stdout);
  const durationMatch = /Duration[^\d]*(\d+(?:\.\d+)?)\s*s/.exec(stdout);

  return {
    tests: testsMatch ? parseInt(testsMatch[1] ?? '0', 10) : 0,
    passed: 0,
    failed: failedMatch ? parseInt(failedMatch[1] ?? '0', 10) : 0,
    skipped: skippedMatch ? parseInt(skippedMatch[1] ?? '0', 10) : 0,
    durationMs: durationMatch
      ? Math.round(parseFloat(durationMatch[1] ?? '0') * 1000)
      : fallbackDuration
  };
}

export async function runUnitTests(
  projectRoot: string,
  runTests: boolean
): Promise<SliceCheckStage> {
  const start = Date.now();
  // Default: changed-only suite (`vitest run --changed`) — runs only tests
  // related to git-changed files. Cost drops from 30s+ to ~1-3s in steady
  // state. Opt-in to the full suite via `runTests: true` (CLI flag
  // `--run-tests`). Resolve the project-local vitest binary instead of
  // shelling out through npx; that binary is the package's JS entry run
  // through `process.execPath`, not the `.bin` shim.
  const vitest = resolveLocalBinary(projectRoot, 'vitest');
  if (vitest === null) {
    return unresolvedBinaryStage('unit-tests', 'vitest', projectRoot, Date.now() - start);
  }
  const vitestArgs: string[] = runTests
    ? ['run', '--reporter=default', '--coverage=false']
    : ['run', '--changed', '--reporter=default', '--coverage=false'];
  const description = runTests
    ? `vitest run (full test suite, coverage off)`
    : `vitest run --changed (tests for git-changed files only, coverage off)`;
  const result = runCommand(
    vitest.command,
    [...vitest.args, ...vitestArgs],
    projectRoot,
    UNIT_TESTS_TIMEOUT_MS
  );
  const summary = parseVitestSummary(result.stdout, result.durationMs);
  // Vitest doesn't always print the per-bucket counts cleanly; infer "passed"
  // as total - failed - skipped when failed/skipped buckets are present.
  const passed = Math.max(summary.tests - summary.failed - summary.skipped, 0);
  return {
    name: 'unit-tests',
    description,
    status: result.status,
    durationMs: result.durationMs,
    detail:
      result.status === 'pass'
        ? `All tests passed in ${result.durationMs}ms.`
        : tailLines(result.stdout + result.stderr, UNIT_TEST_TAIL_LINES) ||
          `vitest exited with code ${result.exitCode}.`,
    data: {
      tests: summary.tests,
      passed,
      failed: summary.failed,
      skipped: summary.skipped,
      mode: runTests ? 'full' : 'changed',
      exitCode: result.exitCode
    }
  };
}
