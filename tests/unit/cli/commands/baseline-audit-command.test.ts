// tests/unit/cli/commands/baseline-audit-command.test.ts
//
// `peaks baseline audit` through its registered Commander command: scorer
// validation, baseline-store refusals, the live/stub audit handoff, both
// consistent and inconsistent verdict envelopes and the project-root default.

import { Command } from 'commander';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';

declareDimensions('tests/unit/cli/commands/baseline-audit-command.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const control = vi.hoisted(() => ({
  guardSummary: {
    pass: 15,
    fail: 0,
    skipped: 0,
    total: 15,
    results: []
  } as Record<string, unknown>,
  auditResult: { verdict: 'consistent', degraded: false, auditId: 'audit-1' } as Record<
    string,
    unknown
  >,
  guardCalls: [] as Array<{ count: number; projectRoot: string; sessionId: string }>,
  auditInput: null as null | Record<string, unknown>
}));

vi.mock('../../../../src/services/capability-guard-runner/runner.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/capability-guard-runner/runner.js')
    >();
  return {
    ...actual,
    runAllGuards: async (
      contracts: ReadonlyArray<{ journeyId: string }>,
      ctx: { projectRoot: string; sessionId: string }
    ) => {
      control.guardCalls.push({
        count: contracts.length,
        projectRoot: ctx.projectRoot,
        sessionId: ctx.sessionId
      });
      return control.guardSummary as Awaited<ReturnType<typeof actual.runAllGuards>>;
    }
  };
});

vi.mock('../../../../src/services/capability-audit-service/runner.js', () => ({
  runAudit: async (input: Record<string, unknown>) => {
    control.auditInput = input;
    return control.auditResult;
  }
}));

import { registerBaselineAuditCommand } from '../../../../src/cli/commands/baseline-audit-command.js';
import { writeBaselineFile } from '../../../../src/services/capability-baseline/store.js';
import type { CapabilityBaselineFile } from '../../../../src/services/capability-baseline/types.js';
import { RUNTIME_SESSIONLESS_SCOPE } from '../../../../src/services/workspace/runtime-layout.js';
import { GUARD_CONTRACTS } from '../../../../src/services/capability-guard-runner/registry.js';

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  warnings: string[];
  nextActions: string[];
};

type RunResult = {
  captured: CapturedIo;
  exitCode: number;
  envelope: Envelope;
};

const roots: string[] = [];
let savedExitCode: typeof process.exitCode;
let previousCwd: string;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  previousCwd = process.cwd();
  control.guardSummary = { pass: 15, fail: 0, skipped: 0, total: 15, results: [] };
  control.auditResult = { verdict: 'consistent', degraded: false, auditId: 'audit-1' };
  control.guardCalls = [];
  control.auditInput = null;
});

afterEach(() => {
  process.chdir(previousCwd);
  process.exitCode = savedExitCode;
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function makeProject(withBaseline = true): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-baseline-audit-'));
  roots.push(root);
  if (withBaseline) {
    const file: CapabilityBaselineFile = {
      schemaVersion: '2026-08-03',
      version: '1.0.0',
      signedBy: 'SquabbyZ',
      signedAt: '2026-01-01T00:00:00.000Z',
      rows: []
    };
    writeBaselineFile({ projectRoot: root, file });
  }
  return root;
}

async function runAudit(args: readonly string[]): Promise<RunResult> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  const baseline = new Command('baseline');
  baseline.exitOverride();
  registerBaselineAuditCommand(baseline, io);
  await baseline.parseAsync(['audit', ...args], { from: 'user' });
  const exitCode = typeof process.exitCode === 'number' ? process.exitCode : 0;
  const envelope = JSON.parse(captured.text()) as Envelope;
  return { captured, exitCode, envelope };
}

describe('(behavior) scorer and baseline refusals', () => {
  it('when --scorer is unknown, should fail UNKNOWN_SCORER without running guards', async () => {
    // given: a project with a valid baseline
    // when: audit runs with an unsupported scorer mode
    // then: UNKNOWN_SCORER exits 1 and neither guards nor the scorer run
    const root = makeProject();

    const run = await runAudit(['--project', root, '--scorer', 'bogus']);

    expect(run.exitCode).toBe(1);
    expect(run.envelope).toMatchObject({
      ok: false,
      command: 'baseline',
      code: 'UNKNOWN_SCORER',
      message: 'unknown scorer "bogus"; expected one of live, stub',
      data: {}
    });
    expect(control.guardCalls).toHaveLength(0);
    expect(control.auditInput).toBeNull();
  });

  it('when the baseline is missing, should fail BASELINE_NOT_FOUND', async () => {
    // given: a project with no frozen baseline files
    // when: audit runs against it
    // then: BASELINE_NOT_FOUND exits 1 and the scorer is not invoked
    const root = makeProject(false);

    const run = await runAudit(['--project', root]);

    expect(run.exitCode).toBe(1);
    expect(run.envelope.ok).toBe(false);
    expect(run.envelope.command).toBe('baseline');
    expect(run.envelope.code).toBe('BASELINE_NOT_FOUND');
    expect(run.envelope.message).toContain('baseline missing at');
    expect(control.guardCalls).toHaveLength(0);
    expect(control.auditInput).toBeNull();
  });

  it('when the baseline is valid and the verdict consistent, should succeed and forward the inputs', async () => {
    // given: a valid baseline and a consistent non-degraded audit result
    // when: audit runs with the default live scorer
    // then: the ok envelope carries the audit data and guards see the dot context
    const root = makeProject();

    const run = await runAudit(['--project', root, '--json']);

    expect(run.exitCode).toBe(0);
    expect(run.envelope).toMatchObject({
      ok: true,
      command: 'baseline.audit',
      warnings: [],
      nextActions: []
    });
    expect(run.envelope.data).toEqual(control.auditResult);
    expect(control.guardCalls).toEqual([
      { count: GUARD_CONTRACTS.length, projectRoot: root, sessionId: 'cli' }
    ]);
    expect(control.auditInput).toMatchObject({
      projectRoot: root,
      sessionId: RUNTIME_SESSIONLESS_SCOPE,
      journeyId: 'J01',
      scorerMode: 'live',
      baselineRows: [],
      guardSummary: control.guardSummary
    });
    expect(control.auditInput?.contracts).toBe(GUARD_CONTRACTS);
  });

  it('when the audit verdict is drifted, should fail AUDIT_NOT_CONSISTENT with the data', async () => {
    // given: a non-degraded audit result whose verdict is drifted
    // when: audit runs
    // then: AUDIT_NOT_CONSISTENT exits 1 and keeps the audit data on the envelope
    const root = makeProject();
    control.auditResult = { verdict: 'drifted', degraded: false, auditId: 'audit-2' };

    const run = await runAudit(['--project', root]);

    expect(run.exitCode).toBe(1);
    expect(run.envelope.ok).toBe(false);
    expect(run.envelope.code).toBe('AUDIT_NOT_CONSISTENT');
    expect(run.envelope.message).toBe('capability audit verdict is "drifted"');
    expect(run.envelope.data).toEqual(control.auditResult);
  });

  it('when the scorer is stub, should mark the failure degraded even with a consistent verdict', async () => {
    // given: a stub audit result claiming consistency while degraded
    // when: audit runs with --scorer stub
    // then: the failure message names the stub scorer and the scorer mode is forwarded
    const root = makeProject();
    control.auditResult = { verdict: 'consistent', degraded: true, auditId: 'audit-3' };

    const run = await runAudit(['--project', root, '--scorer', 'stub']);

    expect(run.exitCode).toBe(1);
    expect(run.envelope.ok).toBe(false);
    expect(run.envelope.code).toBe('AUDIT_NOT_CONSISTENT');
    expect(run.envelope.message).toBe(
      'capability audit verdict is "consistent" (degraded: stub scorer)'
    );
    expect(control.auditInput?.scorerMode).toBe('stub');
  });
});

describe('(render) and (integration) command registration and project default', () => {
  it('when audit is registered, should expose scorer, project and json options', () => {
    // given: a fresh baseline parent command
    // when: registerBaselineAuditCommand attaches audit
    // then: the command carries its three options with live as the scorer default
    const { io } = makeCapturedIo();
    const baseline = new Command('baseline');
    registerBaselineAuditCommand(baseline, io);
    const audit = baseline.commands.find((command) => command.name() === 'audit');
    expect(audit?.options.map((option) => option.long)).toEqual([
      '--scorer',
      '--project',
      '--json'
    ]);
    expect(audit?.description()).toContain('Exits non-zero unless the verdict is consistent');
    const projectOption = audit?.options.find((option) => option.long === '--project');
    expect(projectOption?.defaultValue).toBe('.');
  });

  it('when --project is omitted, should read the baseline from the current directory', async () => {
    // given: a valid baseline in the current working directory
    // when: audit runs with the project default cleared
    // then: guards and the scorer receive the dot project root
    const root = makeProject();
    process.chdir(root);

    process.exitCode = 0;
    const { io, captured } = makeCapturedIo();
    const baseline = new Command('baseline');
    baseline.exitOverride();
    registerBaselineAuditCommand(baseline, io);
    const command = baseline.commands.find((entry) => entry.name() === 'audit');
    command?.setOptionValueWithSource('project', undefined, 'cli');
    await baseline.parseAsync(['audit'], { from: 'user' });

    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.ok).toBe(true);
    expect(control.guardCalls).toEqual([
      { count: GUARD_CONTRACTS.length, projectRoot: '.', sessionId: 'cli' }
    ]);
    expect(control.auditInput).toMatchObject({ projectRoot: '.' });
    expect(typeof process.exitCode === 'number' ? process.exitCode : 0).toBe(0);
  });
});

describe('(a11y) failure envelope stays machine-readable', () => {
  it('when audit fails in text mode, should still emit the JSON envelope with the code', async () => {
    // given: a project with no baseline and no --json flag
    // when: audit runs
    // then: stdout is one JSON failure envelope with the error code and empty stderr
    const root = makeProject(false);

    const run = await runAudit(['--project', root]);

    expect(run.captured.stderrText()).toBe('');
    expect(run.envelope).toMatchObject({
      ok: false,
      command: 'baseline',
      code: 'BASELINE_NOT_FOUND',
      warnings: [],
      nextActions: []
    });
    expect((run.envelope.message ?? '').length).toBeGreaterThan(0);
  });
});
