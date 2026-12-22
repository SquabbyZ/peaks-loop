// tests/unit/services/lint/eslint-runner-edge.test.ts
//
// Branch coverage for the ESLint runner's edge paths: git-diff parsing
// fallbacks (non-zero status, thrown spawn, paths without the b/ prefix and a
// zero start line), non-string stdout in every spawn branch, the eslint-missing
// state, and redLineMode 'none' over a real baseline file.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { runEslint } from '../../../../src/services/lint/eslint-runner.js';

declareDimensions('tests/unit/services/lint/eslint-runner-edge.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

type SpawnResult = {
  status: number | null;
  stdout: unknown;
  stderr?: unknown;
  signal?: NodeJS.Signals | null;
  error?: NodeJS.ErrnoException;
};

type Queued = SpawnResult | (() => never);

interface ChildProcessMock {
  spawnSync: ReturnType<typeof vi.fn>;
}

vi.mock('node:child_process', () => ({ spawnSync: vi.fn() }));

const { spawnSync } = await import('node:child_process');
const childMock = { spawnSync } as unknown as ChildProcessMock;

const roots: string[] = [];

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-eslint-edge-'));
  roots.push(root);
  return root;
}

function queueSpawnSequence(results: Queued[]): void {
  const queue = [...results];
  childMock.spawnSync.mockImplementation(() => {
    const next = queue.shift();
    if (next === undefined) return { status: 0, stdout: '', stderr: '' };
    if (typeof next === 'function') return next();
    return next;
  });
}

function reportWith(filePath: string, line: number, ruleId: string): string {
  return JSON.stringify([
    {
      filePath,
      messages: [{ ruleId, severity: 2, message: 'problem', line, column: 1 }]
    }
  ]);
}

beforeEach(() => {
  childMock.spawnSync.mockReset();
});

afterEach(() => {
  childMock.spawnSync.mockReset();
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

describe('behavior — spawn and diff edge paths', () => {
  it('when git diff exits non-zero, should treat the diff as empty and drop findings', () => {
    // given: eslint reports one finding and the git diff call fails with status 1
    // when: runEslint runs with the default diffOnly filter
    // then: the finding is filtered out as outside the (empty) diff
    const root = makeRoot();
    const filePath = join(root, 'src', 'a.ts');
    queueSpawnSequence([
      { status: 1, stdout: reportWith(filePath, 3, 'no-var') },
      { status: 1, stdout: 'fatal: bad revision', stderr: 'fatal: bad revision' }
    ]);
    const result = runEslint({ cwd: root });
    expect(result.state).toBe('ok');
    expect(result.findings).toEqual([]);
  });

  it('when the git diff spawn throws, should treat the diff as empty instead of failing', () => {
    // given: eslint reports one finding and the git diff spawn throws
    // when: runEslint runs with the default diffOnly filter
    // then: the throw is swallowed into an empty diff and the finding is dropped
    const root = makeRoot();
    const filePath = join(root, 'src', 'a.ts');
    queueSpawnSequence([
      { status: 1, stdout: reportWith(filePath, 3, 'no-var') },
      () => {
        throw new Error('git unavailable');
      }
    ]);
    const result = runEslint({ cwd: root });
    expect(result.state).toBe('ok');
    expect(result.findings).toEqual([]);
  });

  it('when a diff path lacks the b/ prefix and starts at line zero, should parse the later hunk', () => {
    // given: a diff with a plain path and a hunk whose new-file start is 0 followed by line 5
    // when: runEslint filters against that diff
    // then: line 0 is skipped and the line 5 finding survives
    const root = makeRoot();
    const filePath = join(root, 'src', 'x.ts');
    const diff =
      'diff --git a/src/x.ts src/x.ts\n' +
      '--- src/x.ts\n' +
      '+++ src/x.ts\n' +
      '@@ -1 +0,0 @@\n' +
      '+zero\n' +
      '@@ -5 +5 @@\n' +
      '+five\n';
    queueSpawnSequence([
      { status: 1, stdout: reportWith(filePath, 5, 'no-var') },
      { status: 0, stdout: diff }
    ]);
    const result = runEslint({ cwd: root });
    expect(result.state).toBe('ok');
    expect(result.findings.map((finding) => finding.ruleId)).toEqual(['no-var']);
  });

  it('when spawn succeeds with a null signal, should still treat the run as normal', () => {
    // given: a clean single-file report with signal explicitly null
    // when: runEslint runs without a diff filter
    // then: the run is ok and examined one file
    queueSpawnSequence([
      {
        status: 0,
        stdout: JSON.stringify([{ filePath: 'src/a.ts', messages: [] }]),
        signal: null
      }
    ]);
    const result = runEslint({ cwd: process.cwd(), diffOnly: false });
    expect(result.state).toBe('ok');
    expect(result.checkedFiles).toBe(1);
  });

  it('when spawn succeeds with a non-string stdout, should treat stdout as empty', () => {
    // given: spawnSync returns a Buffer stdout on a status-0 run
    // when: runEslint runs
    // then: stdout is blank, so the raw output is empty and no files were checked
    queueSpawnSequence([{ status: 0, stdout: Buffer.from('[]') }]);
    const result = runEslint({ cwd: process.cwd(), allowEmpty: true });
    expect(result.state).toBe('ok');
    expect(result.rawOutput).toBe('');
    expect(result.checkedFiles).toBe(0);
  });

  it('when a spawn error carries a non-string stdout, should report empty raw output', () => {
    // given: a non-ENOENT spawn error with a Buffer stdout
    // when: runEslint runs
    // then: the error state carries an empty raw output
    queueSpawnSequence([
      {
        status: null,
        stdout: Buffer.from('partial'),
        error: Object.assign(new Error('EACCES: permission denied'), {
          code: 'EACCES'
        } as NodeJS.ErrnoException)
      }
    ]);
    const result = runEslint({ cwd: process.cwd() });
    expect(result.state).toBe('execution-failed');
    expect(result.rawOutput).toBe('');
    expect(result.reason).toContain('could not be spawned');
  });

  it('when a signal kill carries a non-string stdout, should report empty raw output', () => {
    // given: spawnSync reports SIGKILL with a Buffer stdout
    // when: runEslint runs with a custom timeout
    // then: the kill is named with the budget and the raw output is empty
    queueSpawnSequence([{ status: null, stdout: Buffer.from('partial'), signal: 'SIGKILL' }]);
    const result = runEslint({ cwd: process.cwd(), timeoutMs: 1_000 });
    expect(result.state).toBe('execution-failed');
    expect(result.rawOutput).toBe('');
    expect(result.reason).toContain('killed by SIGKILL');
    expect(result.reason).toContain('spawn timeout 1000ms');
  });
});

describe('render — failure envelope shape', () => {
  it('when eslint exits non-zero with empty stdout and ordinary stderr, should return eslint-missing', () => {
    // given: eslint exits 2 with empty stdout and a fatal stderr
    // when: runEslint runs
    // then: the state is eslint-missing with stderr as raw output and an empty envelope
    queueSpawnSequence([{ status: 2, stdout: '', stderr: 'fatal eslint error' }]);
    const result = runEslint({ cwd: process.cwd() });
    expect(result).toMatchObject({
      state: 'eslint-missing',
      findings: [],
      summary: { error: 0, warn: 0, info: 0 },
      rawOutput: 'fatal eslint error',
      checkedFiles: 0,
      ignoredFiles: 0,
      baselineWaived: [],
      redLine: []
    });
  });

  it('when the population is empty, should report empty-scope with explicit population counts', () => {
    // given: a status-0 run that emitted an empty report array
    // when: runEslint runs
    // then: the refusal carries zero counts and no findings
    queueSpawnSequence([{ status: 0, stdout: '[]' }]);
    const result = runEslint({ cwd: process.cwd() });
    expect(result.state).toBe('empty-scope');
    expect(result.checkedFiles).toBe(0);
    expect(result.ignoredFiles).toBe(0);
    expect(result.findings).toEqual([]);
  });
});

describe('integration — baseline red-line mode over a real file', () => {
  it('when redLineMode is none, should waive a baseline finding and omit the red line', () => {
    // given: a tmp project with a baseline matching the reported finding
    // when: runEslint runs with diffOnly false and redLineMode none
    // then: the finding was waived (so the baseline loaded) but redLine stays empty
    const root = makeRoot();
    mkdirSync(join(root, '.peaks', 'lint'), { recursive: true });
    writeFileSync(
      join(root, '.peaks', 'lint', 'baseline.json'),
      JSON.stringify({
        version: 1,
        generatedAt: '2026-08-07T00:00:00.000Z',
        toolVersion: 'peaks-loop-5.1.33',
        violations: [
          {
            ruleId: 'no-magic-numbers',
            file: 'src/foo.ts',
            line: 42,
            severity: 'warn',
            message: 'magic 7'
          }
        ]
      }),
      'utf8'
    );
    const absolute = join(root, 'src', 'foo.ts');
    queueSpawnSequence([
      {
        status: 1,
        stdout: reportWith(absolute, 42, 'no-magic-numbers')
      }
    ]);
    const result = runEslint({ cwd: root, diffOnly: false, redLineMode: 'none' });
    expect(result.state).toBe('ok');
    expect(result.findings).toEqual([]);
    expect(result.baselineWaived).toHaveLength(1);
    expect(result.redLine).toEqual([]);
  });
});

describe('a11y — operator-facing failure reasons', () => {
  it('when the scope is empty, should explain the empty population and the opt-in flag', () => {
    // given: a status-0 run with no examined files
    // when: runEslint refuses the empty population
    // then: the reason names the scope, says zero files were examined and names --allow-empty
    queueSpawnSequence([{ status: 0, stdout: '[]' }]);
    const result = runEslint({ cwd: process.cwd(), scope: 'src/' });
    expect(result.reason).toContain('"src/"');
    expect(result.reason).toContain('examined 0 files');
    expect(result.reason).toContain('--allow-empty');
  });

  it('when a signal kills the linter, should name the signal and the timeout budget', () => {
    // given: spawnSync reports SIGTERM with a default budget
    // when: runEslint runs without a custom timeout
    // then: the reason names the signal and the 60s default budget
    queueSpawnSequence([{ status: null, stdout: '', signal: 'SIGTERM' }]);
    const result = runEslint({ cwd: process.cwd() });
    expect(result.reason).toContain('killed by SIGTERM');
    expect(result.reason).toContain('spawn timeout 60000ms');
  });
});
