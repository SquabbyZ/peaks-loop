// tests/unit/services/batch/batch-verify-branches.test.ts
//
// Branch coverage for the batch verification gate: default subprocess runner
// success/error/non-zero output shapes, the artifact-shape detector's mixed,
// non-workspace and result-bearing outputs, the 20-line failure tail, every
// attribution branch (verified/fixed exclusion, empty items, pending culprit),
// offender naming, and the phase-boundary notice mode/ratio defaults.
// Subprocess execution is intercepted by a conditional child_process override.
//
// Dimensions covered: behavior, integration, render, a11y.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

type SpawnImpl = (command: string, options: Record<string, unknown>) => unknown;

const control = vi.hoisted(() => ({
  spawnImpl: null as SpawnImpl | null,
  calls: [] as Array<{ command: string; options: Record<string, unknown> }>
}));

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return {
    ...actual,
    spawnSync: (command: string, options: Record<string, unknown>): unknown => {
      control.calls.push({ command, options });
      if (control.spawnImpl === null) throw new Error('spawnSync called without a test control');
      return control.spawnImpl(command, options);
    }
  };
});

import {
  BATCH_ACCEPTANCE_GATE,
  BATCH_GATE_BUILD_COMMAND,
  buildPhaseBoundaryNotice,
  detectArtifactFailure,
  runBatchVerification,
  type BatchCheckRunner
} from '../../../../src/services/batch/batch-verify.js';
import { writeBatchProgress } from '../../../../src/services/batch/batch-progress-store.js';
import type {
  BatchItem,
  BatchProgress
} from '../../../../src/services/batch/batch-progress-types.js';

declareDimensions('tests/unit/services/batch/batch-verify-branches.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const SESSION_ID = '2026-12-23-session-batchv';
const BATCH_ID = 'b1';
const roots: string[] = [];

const MISSING_DIST_OUTPUT = [
  "src/a.ts(1,1): error TS2307: Cannot find module 'peaks-loop-shared/version' or its corresponding type declarations.",
  "src/b.ts(2,1): error TS7016: Could not find a declaration file for module 'peaks-loop-shared/channel'."
].join('\n');
const TYPE_ERROR_OUTPUT =
  "src/a.ts(120,5): error TS2322: Type 'string' is not assignable to type 'number'.";
const STALE_BUILD_OUTPUT = [
  'Error: Test suite refused to start: 2 workspace package(s) have a dist/ that was not built from their current src/.',
  '  stale:',
  '    packages/peaks-loop-shared/dist'
].join('\n');

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-batch-verify-branches-'));
  roots.push(root);
  return root;
}

function item(overrides: Partial<BatchItem> = {}): BatchItem {
  return { id: 'i1', label: 'bug A', status: 'fixed', files: ['src/a.ts'], ...overrides };
}

function progress(overrides: Partial<BatchProgress> = {}): BatchProgress {
  return { batchId: BATCH_ID, phase: 'verify', items: [], ...overrides };
}

function green(): BatchCheckRunner {
  return () => ({ ok: true, output: 'passed' });
}

function redOn(check: string, output = '1 error found'): BatchCheckRunner {
  return (name) => (name === check ? { ok: false, output } : { ok: true, output: 'passed' });
}

beforeEach(() => {
  control.spawnImpl = null;
  control.calls = [];
});

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

describe('Scenario: behavior — the default runner executes the gate commands', () => {
  it('when no runner is injected, should spawn test, tsc and lint and pass on zero statuses', () => {
    // given: a progress record and a spawn that exits zero for every leg
    // when: runBatchVerification runs without a runner option
    // then: the three repository commands run once each with the shared options
    const root = makeRoot();
    writeBatchProgress(root, SESSION_ID, progress({ items: [item()] }));
    control.spawnImpl = () => ({ status: 0, stdout: '', stderr: '' });
    const result = runBatchVerification(root, SESSION_ID, BATCH_ID);
    expect(BATCH_ACCEPTANCE_GATE).toEqual(['test', 'tsc', 'lint']);
    expect(result.gate).toBe('pass');
    expect(result.attribution).toBe('integration');
    expect(control.calls.map((call) => call.command)).toEqual([
      'pnpm test',
      'pnpm exec tsc -p tsconfig.json --noEmit',
      'pnpm lint'
    ]);
    expect(control.calls[0]?.options).toMatchObject({
      cwd: root,
      shell: true,
      encoding: 'utf8',
      windowsHide: true,
      maxBuffer: 64 * 1024 * 1024
    });
  });

  it('when spawnSync reports an error, should block that leg with its message', () => {
    // given: a spawn that fails only for the tsc leg
    // when: runBatchVerification runs without a runner option
    // then: the gate is blocked and the tsc detail carries the spawn error
    const root = makeRoot();
    control.spawnImpl = (command) =>
      command.includes('tsc')
        ? { status: null, error: new Error('spawn tsc ENOENT') }
        : { status: 0 };
    const result = runBatchVerification(root, SESSION_ID, BATCH_ID);
    expect(result.gate).toBe('blocked');
    expect(result.attribution).toBe('unknown');
    const tsc = result.checks.find((check) => check.name === 'tsc');
    expect(tsc?.ok).toBe(false);
    expect(tsc?.detail).toBe('could not run: spawn tsc ENOENT');
  });

  it('when non-zero exits carry stdout and stderr in different spellings, should join them', () => {
    // given: legs returning stdout-only, no output, and stderr-only failures
    // when: runBatchVerification runs without a runner option
    // then: each failing detail is the trimmed tail of the combined output
    const root = makeRoot();
    control.spawnImpl = (command) => {
      if (command === 'pnpm test') return { status: 1, stdout: 'test-out ', stderr: null };
      if (command.includes('tsc')) return { status: 1 };
      return { status: 2, stdout: null, stderr: 'lint-err' };
    };
    const result = runBatchVerification(root, SESSION_ID, BATCH_ID);
    expect(result.gate).toBe('fail');
    expect(result.attribution).toBe('unknown');
    expect(result.checks.map((check) => check.detail)).toEqual(['test-out', '', 'lint-err']);
  });

  it('when a runner throws a non-Error value, should block with its string form', () => {
    // given: a runner that throws a plain string
    // when: runBatchVerification runs with that runner
    // then: every leg is blocked and the detail names the thrown string
    const root = makeRoot();
    const result = runBatchVerification(root, SESSION_ID, BATCH_ID, {
      runCheck: () => {
        throw 'boom string';
      }
    });
    expect(result.gate).toBe('blocked');
    expect(result.attribution).toBe('unknown');
    expect(result.checks.every((check) => check.detail === 'could not run: boom string')).toBe(
      true
    );
  });

  it('when a green leg output resembles a build refusal, should not block the gate', () => {
    // given: a runner that reports every leg ok with refusal-shaped output
    // when: runBatchVerification runs
    // then: the ok outcome bypasses the artifact detector and the gate passes
    const root = makeRoot();
    const result = runBatchVerification(root, SESSION_ID, BATCH_ID, {
      runCheck: () => ({ ok: true, output: STALE_BUILD_OUTPUT })
    });
    expect(result.gate).toBe('pass');
    expect(result.attribution).toBe('integration');
    expect(result.checks[0]?.detail).toContain('refused to start');
  });
});

describe('Scenario: behavior — artifact-shape detection branches', () => {
  it('when outputs hold mixed or non-workspace TS errors, should not classify them as artifact problems', () => {
    // given: plain, mixed, non-workspace and result-bearing outputs
    // when: detectArtifactFailure classifies each
    // then: only a pure workspace-module or refused-start shape is recognized
    expect(detectArtifactFailure('plain failure without typescript errors')).toBeNull();
    expect(detectArtifactFailure(`${MISSING_DIST_OUTPUT}\n${TYPE_ERROR_OUTPUT}`)).toBeNull();
    expect(
      detectArtifactFailure(
        "src/a.ts(1,1): error TS2307: Cannot find module 'lodash' or its corresponding type declarations."
      )
    ).toBeNull();
    expect(detectArtifactFailure(TYPE_ERROR_OUTPUT)).toBeNull();
    expect(detectArtifactFailure(`${STALE_BUILD_OUTPUT}\nTest Files  2 passed (2)`)).toBeNull();
  });

  it('when outputs match workspace-module or refusal shapes, should classify them', () => {
    // given: workspace TS2307/TS7016 outputs and a refused-start output
    // when: detectArtifactFailure classifies each
    // then: the two artifact shapes are returned exactly
    expect(detectArtifactFailure(MISSING_DIST_OUTPUT)).toBe('missing-workspace-dist');
    expect(
      detectArtifactFailure(
        "src/b.ts(2,1): error TS7016: Could not find a declaration file for module 'peaks-loop-shared/channel'."
      )
    ).toBe('missing-workspace-dist');
    expect(detectArtifactFailure(STALE_BUILD_OUTPUT)).toBe('build-prerequisite-refused');
  });

  it('when a blocked leg has each artifact shape, should describe the build remedy', () => {
    // given: a refusal-shaped test failure and a missing-dist tsc failure
    // when: runBatchVerification runs for each
    // then: the blocked detail names pnpm build and the specific cause
    const root = makeRoot();
    const stale = runBatchVerification(root, SESSION_ID, BATCH_ID, {
      runCheck: redOn('test', STALE_BUILD_OUTPUT)
    });
    const staleDetail = stale.checks.find((check) => check.name === 'test')?.detail ?? '';
    expect(staleDetail).toContain(
      'the suite refused to start because the workspace build is stale'
    );
    expect(staleDetail).toContain(BATCH_GATE_BUILD_COMMAND);
    const missing = runBatchVerification(root, SESSION_ID, BATCH_ID, {
      runCheck: redOn('tsc', MISSING_DIST_OUTPUT)
    });
    const missingDetail = missing.checks.find((check) => check.name === 'tsc')?.detail ?? '';
    expect(missingDetail).toContain(
      'module-resolution failure naming an internal workspace package'
    );
    expect(missingDetail).toContain(BATCH_GATE_BUILD_COMMAND);
  });

  it('when a failing leg emits more than twenty lines, should keep only the last twenty', () => {
    // given: a failing test leg with twenty-five numbered output lines
    // when: runBatchVerification runs
    // then: the detail holds the last twenty lines and drops the earlier ones
    const root = makeRoot();
    const output = Array.from({ length: 25 }, (_, index) => `line-${index + 1}`).join('\n');
    const result = runBatchVerification(root, SESSION_ID, BATCH_ID, {
      runCheck: redOn('test', output)
    });
    const detail = result.checks.find((check) => check.name === 'test')?.detail ?? '';
    expect(detail.split('\n')).toHaveLength(20);
    expect(detail).toContain('line-6');
    expect(detail).not.toContain('line-5');
    expect(detail).toContain('line-25');
  });
});

describe('Scenario: integration — the progress record drives attribution', () => {
  it('when every item is fixed or verified, should attribute a red gate to integration', () => {
    // given: a record whose items are all fixed or verified
    // when: the unified gate fails on tsc
    // then: no item is blamed and the attribution is integration
    const root = makeRoot();
    writeBatchProgress(
      root,
      SESSION_ID,
      progress({
        items: [item({ id: 'i1', status: 'fixed' }), item({ id: 'i2', status: 'verified' })]
      })
    );
    const result = runBatchVerification(root, SESSION_ID, BATCH_ID, {
      runCheck: redOn('tsc')
    });
    expect(result.gate).toBe('fail');
    expect(result.attribution).toBe('integration');
    expect(result.checks.find((check) => check.name === 'test')?.detail).toBe('passed');
  });

  it('when a red gate has a record with no items, should report unknown attribution', () => {
    // given: a written batch record whose items array is empty
    // when: the unified gate fails
    // then: attribution is unknown rather than integration
    const root = makeRoot();
    writeBatchProgress(root, SESSION_ID, progress({ items: [] }));
    const result = runBatchVerification(root, SESSION_ID, BATCH_ID, {
      runCheck: redOn('test')
    });
    expect(result.gate).toBe('fail');
    expect(result.attribution).toBe('unknown');
  });

  it('when a pending item exists, should blame only that item on failing legs', () => {
    // given: one fixed item and one pending item
    // when: the unified gate fails on tsc
    // then: the failing detail names the pending item and green legs stay untouched
    const root = makeRoot();
    writeBatchProgress(
      root,
      SESSION_ID,
      progress({
        items: [
          item({ id: 'i1', label: 'bug A', status: 'fixed' }),
          item({ id: 'i2', label: 'bug B', status: 'pending' })
        ]
      })
    );
    const result = runBatchVerification(root, SESSION_ID, BATCH_ID, {
      runCheck: redOn('tsc')
    });
    expect(result.attribution).toBe('single-item');
    const tsc = result.checks.find((check) => check.name === 'tsc');
    const test = result.checks.find((check) => check.name === 'test');
    expect(tsc?.detail).toContain('i2');
    expect(tsc?.detail).toContain('bug B');
    expect(test?.detail).toBe('passed');
  });
});

describe('Scenario: a11y — the phase-boundary notice uses mode and ratio defaults', () => {
  it('when mode and ratio are omitted, should use standard auto-fire (80.0%)', () => {
    // given: only done and total
    // when: buildPhaseBoundaryNotice runs
    // then: the notice shows standard auto-fire occupancy and progress
    const text = buildPhaseBoundaryNotice({ done: 2, total: 5 });
    expect(text).toContain('80.0%');
    expect(text).toContain('2/5');
    expect(text).not.toContain('/compact');
  });

  it('when eager mode is supplied without a ratio, should use its 65.0% threshold', () => {
    // given: eager mode and no explicit ratio
    // when: buildPhaseBoundaryNotice runs
    // then: the notice reports the eager auto-fire occupancy
    const text = buildPhaseBoundaryNotice({ done: 1, total: 4, mode: 'eager' });
    expect(text).toContain('65.0%');
    expect(text).toContain('1/4');
  });

  it('when an explicit ratio and mode are supplied, should report that ratio', () => {
    // given: the legacy partial alias and an explicit 0.5 ratio
    // when: buildPhaseBoundaryNotice runs
    // then: the notice reports the supplied 50.0% ratio
    const text = buildPhaseBoundaryNotice({ done: 3, total: 4, ratio: 0.5, mode: 'partial' });
    expect(text).toContain('50.0%');
    expect(text).toContain('3/4');
  });
});

describe('Scenario: behavior — the green baseline helper', () => {
  it('when every leg is green via the runner seam, should pass', () => {
    // given: a runner that returns ok for every leg
    // when: runBatchVerification runs against an empty record
    // then: the gate passes and attribution is integration
    const root = makeRoot();
    const result = runBatchVerification(root, SESSION_ID, BATCH_ID, { runCheck: green() });
    expect(result.gate).toBe('pass');
    expect(result.attribution).toBe('integration');
    expect(result.checks).toHaveLength(3);
  });
});
