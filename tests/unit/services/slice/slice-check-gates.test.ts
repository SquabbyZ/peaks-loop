// tests/unit/services/slice/slice-check-gates.test.ts
//
// Branch coverage for the three slice-check gate stages: verify-pipeline
// pass/fail/throw, audit-regression catalog minimum and orphan findings with
// both throw shapes, and mock-placement skip/file-filter/violation branches.
//
// Dimensions covered:
//   - behavior:    stage status, detail and data for every branch
//   - render:      stage envelopes and formatted detail strings
//   - integration: real temp files read by mock-placement and mocked subprocess
//   - a11y:        failure detail messages name the cause in readable language

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

const control = vi.hoisted(() => ({
  verifyResult: null as unknown,
  verifyError: null as unknown,
  redLinesResult: null as unknown,
  redLinesError: null as unknown,
  runCommandResult: null as unknown,
  runCommandCalls: [] as unknown[][]
}));

vi.mock('../../../../src/services/workflow/pipeline-verify-service.js', () => ({
  verifyPipeline: async (): Promise<unknown> => {
    if (control.verifyError !== null) throw control.verifyError;
    return control.verifyResult;
  }
}));

vi.mock('../../../../src/services/audit/red-lines-service.js', () => ({
  runRedLinesAudit: (): unknown => {
    if (control.redLinesError !== null) throw control.redLinesError;
    return control.redLinesResult;
  }
}));

vi.mock('../../../../src/services/slice/slice-check-runner.js', () => ({
  runCommand: (...args: unknown[]): unknown => {
    control.runCommandCalls.push(args);
    return control.runCommandResult;
  }
}));

import {
  runAuditRegression,
  runGateVerifyPipeline,
  runMockPlacement
} from '../../../../src/services/slice/slice-check-gates.js';

declareDimensions('tests/unit/services/slice/slice-check-gates.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const roots: string[] = [];

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-slice-gates-'));
  roots.push(root);
  return root;
}

function write(root: string, rel: string, content: string): void {
  const file = join(root, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, 'utf8');
}

function gate(name: string, passed = true) {
  return { name, description: name, passed, detail: '' };
}

function verifyResult(overrides: Record<string, unknown> = {}): unknown {
  return {
    complete: true,
    rdPhase: { invoked: true, state: 'rd-complete', gates: [gate('rd-1')] },
    qaPhase: { invoked: true, state: 'verdict-issued', gates: [gate('qa-1'), gate('qa-2')] },
    violations: [],
    nextActions: ['handoff'],
    ...overrides
  };
}

function redLinesAudit(
  audit: Record<string, unknown> = {},
  enforcerFindings: Array<{ enforcerId: string }> = []
): unknown {
  return {
    audit: {
      totalRedLines: 60,
      cliBacked: 40,
      proseOnly: 20,
      enforcerFindings,
      ...audit
    },
    warnings: []
  };
}

beforeEach(() => {
  control.verifyResult = verifyResult();
  control.verifyError = null;
  control.redLinesResult = redLinesAudit();
  control.redLinesError = null;
  control.runCommandResult = { status: 'pass', stdout: '', stderr: '', exitCode: 0, durationMs: 1 };
  control.runCommandCalls = [];
});

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('(behavior) runGateVerifyPipeline maps the verification result', () => {
  it('when verifyPipeline completes, should pass and report gate counts and states', async () => {
    // given: a complete verification with one RD gate and two QA gates
    // when: runGateVerifyPipeline runs
    // then: the stage passes and carries counts, states, violations and actions
    const stage = await runGateVerifyPipeline('/tmp/app', 'rid-1', 'session-1');
    expect(stage.name).toBe('gate-verify-pipeline');
    expect(stage.status).toBe('pass');
    expect(stage.durationMs).toBeGreaterThanOrEqual(0);
    expect(stage.detail).toBe(`All gates passed in ${stage.durationMs}ms.`);
    expect(stage.data).toEqual({
      rdGates: 1,
      qaGates: 2,
      rdState: 'rd-complete',
      qaState: 'verdict-issued',
      violations: [],
      nextActions: ['handoff']
    });
  });

  it('when verifyPipeline reports violations, should fail with the joined violations', async () => {
    // given: an incomplete verification with two violations
    // when: runGateVerifyPipeline runs
    // then: the stage fails and lists both violations
    control.verifyResult = verifyResult({
      complete: false,
      violations: ['missing RD gate', 'missing QA evidence'],
      nextActions: ['run QA']
    });
    const stage = await runGateVerifyPipeline('/tmp/app', 'rid-1', 'session-1');
    expect(stage.status).toBe('fail');
    expect(stage.detail).toBe('2 violation(s): missing RD gate; missing QA evidence');
    expect(stage.data).toMatchObject({
      violations: ['missing RD gate', 'missing QA evidence'],
      nextActions: ['run QA']
    });
  });

  it('when verifyPipeline throws an Error, should fail with its message and empty data', async () => {
    // given: verifyPipeline throws a standard Error
    // when: runGateVerifyPipeline runs
    // then: the stage fails with the error message
    control.verifyError = new Error('pipeline boom');
    const stage = await runGateVerifyPipeline('/tmp/app', 'rid-1', 'session-1');
    expect(stage.status).toBe('fail');
    expect(stage.detail).toBe('pipeline boom');
    expect(stage.data).toEqual({});
    expect(stage.durationMs).toBeGreaterThanOrEqual(0);
  });

  it('when verifyPipeline throws a non-Error, should fail with the fallback detail', async () => {
    // given: verifyPipeline throws a raw string
    // when: runGateVerifyPipeline runs
    // then: the stage fails with the generic thrown detail
    control.verifyError = 'raw string';
    const stage = await runGateVerifyPipeline('/tmp/app', 'rid-1', 'session-1');
    expect(stage.status).toBe('fail');
    expect(stage.detail).toBe('verify-pipeline threw');
  });
});

describe('(behavior) runAuditRegression checks the catalog and orphan findings', () => {
  it('when the catalog is at the 60-entry boundary, should pass and report counts', async () => {
    // given: 60 red lines, 40 cli-backed, 20 prose-only and an unrelated finding
    // when: runAuditRegression runs
    // then: the stage passes and reports the catalog summary
    control.redLinesResult = redLinesAudit({ totalRedLines: 60, cliBacked: 40, proseOnly: 20 }, [
      { enforcerId: 'some-other-enforcer' }
    ]);
    const stage = await runAuditRegression('/tmp/app');
    expect(stage.name).toBe('audit-regression');
    expect(stage.status).toBe('pass');
    expect(stage.detail).toBe(
      `catalog: 60 entries (40 cli-backed, 20 prose-only); audit ran in ${stage.durationMs}ms`
    );
  });

  it('when the catalog has fewer than 60 entries, should fail naming the shortfall', async () => {
    // given: 59 red lines and no orphan findings
    // when: runAuditRegression runs
    // then: the stage fails with the totalRedLines issue
    control.redLinesResult = redLinesAudit({ totalRedLines: 59 });
    const stage = await runAuditRegression('/tmp/app');
    expect(stage.status).toBe('fail');
    expect(stage.detail).toBe('totalRedLines 59 < 60');
  });

  it('when orphan enforcer or catalog findings exist, should fail with the combined count', async () => {
    // given: one orphan enforcer finding, one orphan catalog finding and one unrelated finding
    // when: runAuditRegression runs
    // then: only the two orphan findings are counted
    control.redLinesResult = redLinesAudit({ totalRedLines: 70 }, [
      { enforcerId: 'rl-audit-no-orphan-enforcer-001' },
      { enforcerId: 'rl-audit-no-orphan-catalog-001' },
      { enforcerId: 'unrelated' }
    ]);
    const stage = await runAuditRegression('/tmp/app');
    expect(stage.status).toBe('fail');
    expect(stage.detail).toBe('2 orphan-enforcer / orphan-catalog finding(s)');
  });

  it('when both catalog and orphan issues exist, should join both details', async () => {
    // given: 10 red lines and an orphan catalog finding
    // when: runAuditRegression runs
    // then: both issues appear joined by a semicolon
    control.redLinesResult = redLinesAudit({ totalRedLines: 10 }, [
      { enforcerId: 'rl-audit-no-orphan-catalog-001' }
    ]);
    const stage = await runAuditRegression('/tmp/app');
    expect(stage.status).toBe('fail');
    expect(stage.detail).toBe(
      'totalRedLines 10 < 60; 1 orphan-enforcer / orphan-catalog finding(s)'
    );
  });

  it('when the audit throws an Error or a string, should fail with both message forms', async () => {
    // given: runRedLinesAudit throwing an Error and then a non-Error string
    // when: runAuditRegression runs on each
    // then: the detail prefixes the failure and preserves the thrown text
    control.redLinesError = new Error('audit boom');
    const errorStage = await runAuditRegression('/tmp/app');
    expect(errorStage.status).toBe('fail');
    expect(errorStage.detail).toBe('audit-regression failed: audit boom');
    control.redLinesError = 'plain boom';
    const stringStage = await runAuditRegression('/tmp/app');
    expect(stringStage.status).toBe('fail');
    expect(stringStage.detail).toBe('audit-regression failed: plain boom');
  });
});

describe('(integration) runMockPlacement scans the changed text files', () => {
  it('when git diff fails, should skip the scan with the failure detail', async () => {
    // given: git diff returning a failed status
    // when: runMockPlacement runs
    // then: the stage is skipped and names the git failure
    control.runCommandResult = {
      status: 'fail',
      stdout: '',
      stderr: 'fatal',
      exitCode: 128,
      durationMs: 1
    };
    const stage = await runMockPlacement('/tmp/app');
    expect(stage.name).toBe('mock-placement');
    expect(stage.status).toBe('skipped');
    expect(stage.detail).toBe(
      'git diff failed or returned no changed files; mock-placement scan skipped.'
    );
    const args = control.runCommandCalls[0]?.[1] as string[];
    expect(args).toEqual(['diff', '--name-only', '--diff-filter=ACMR', 'HEAD']);
    expect(control.runCommandCalls[0]?.[0]).toBe('git');
  });

  it('when the diff is empty or blank, should skip with the no-changed-files detail', async () => {
    // given: a passing git diff with whitespace-only stdout
    // when: runMockPlacement runs
    // then: the stage is skipped and no files are read
    control.runCommandResult = {
      status: 'pass',
      stdout: '  \n\t\n',
      stderr: '',
      exitCode: 0,
      durationMs: 1
    };
    const stage = await runMockPlacement('/tmp/app');
    expect(stage.status).toBe('skipped');
    expect(stage.detail).toBe('no changed files in HEAD diff; mock-placement scan skipped.');
  });

  it('when changed files include in-scope extensions and misses, should scan only existing text files', async () => {
    // given: a diff listing src/skills text files, out-of-scope files and a missing file
    // when: runMockPlacement runs
    // then: only the four existing in-scope source files are scanned
    const root = tempRoot();
    write(root, 'src/a.ts', 'export const a = 1;\n');
    write(root, 'src/b.tsx', 'export const B = () => null;\n');
    write(root, 'skills/c/d.js', 'export const d = 1;\n');
    write(root, 'skills/e.mjs', 'export const e = 1;\n');
    write(root, 'docs/ignored.ts', 'export const ignored = 1;\n');
    write(root, 'src/not-code.json', '{"a":1}\n');
    control.runCommandResult = {
      status: 'pass',
      stdout: [
        'src/a.ts',
        'src/b.tsx',
        'skills/c/d.js',
        'skills/e.mjs',
        'docs/ignored.ts',
        'src/not-code.json',
        'src/missing.ts',
        ''
      ].join('\n'),
      stderr: '',
      exitCode: 0,
      durationMs: 1
    };
    const stage = await runMockPlacement(root);
    expect(stage.status).toBe('pass');
    expect(stage.detail).toBe('Scanned 4 changed file(s); no inline mock data found.');
    expect(stage.data).toEqual({ scannedFiles: 4, violations: [] });
  });

  it('when a changed source file holds inline mock data, should fail and list the violation', async () => {
    // given: a changed src file containing an inline mockData object
    // when: runMockPlacement runs
    // then: the stage fails and reports the file and snippet
    const root = tempRoot();
    write(root, 'src/bad.ts', 'export const x = { mockData: { a: 1 } };\n');
    control.runCommandResult = {
      status: 'pass',
      stdout: 'src/bad.ts\n',
      stderr: '',
      exitCode: 0,
      durationMs: 1
    };
    const stage = await runMockPlacement(root);
    expect(stage.status).toBe('fail');
    expect(stage.detail).toContain('1 violation(s): src/bad.ts (');
    const data = stage.data as {
      scannedFiles: number;
      violations: Array<{ filePath: string; pattern: string; snippet: string }>;
    };
    expect(data.scannedFiles).toBe(1);
    expect(data.violations).toHaveLength(1);
    expect(data.violations[0]?.filePath).toBe('src/bad.ts');
    expect(data.violations[0]?.pattern).toBeTruthy();
    expect(data.violations[0]?.snippet).toContain('mockData');
  });
});

describe('(render) and (a11y) stage envelopes stay stable', () => {
  it('when each stage returns, should include name, description, status and duration', async () => {
    // given: pass-path mocks for all three stages
    // when: each stage runs
    // then: the envelopes carry the documented names and descriptions
    const pipeline = await runGateVerifyPipeline('/tmp/app', 'rid-1', 'session-1');
    const audit = await runAuditRegression('/tmp/app');
    control.runCommandResult = {
      status: 'pass',
      stdout: 'src/a.ts\n',
      stderr: '',
      exitCode: 0,
      durationMs: 1
    };
    const root = tempRoot();
    write(root, 'src/a.ts', 'export const a = 1;\n');
    const mock = await runMockPlacement(root);
    expect(pipeline.description).toContain('peaks workflow verify-pipeline');
    expect(audit.description).toBe(
      'audit-regression: catalog integrity + runtime budget (L2.4 P2-b stage 6)'
    );
    expect(mock.description).toBe(
      'mock-placement: no inline mock data in src/ or skills/ (L2.1 P0 #5)'
    );
    for (const stage of [pipeline, audit, mock]) {
      expect(stage.durationMs).toBeGreaterThanOrEqual(0);
      expect(typeof stage.detail).toBe('string');
    }
  });
});
