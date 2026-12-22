// tests/unit/cli/commands/doctor-run-command.test.ts
//
// `peaks doctor` CLI surface: conflicting flags, --rebuild-binding envelopes,
// project-root selection, stale-binding listing/cleanup, --log/--summary
// sections, JSON envelopes and the human-readable renderer/exit codes.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, withEnv } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';

declareDimensions('tests/unit/cli/commands/doctor-run-command.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

type MockCheck = {
  id: string;
  ok: boolean;
  message: string;
  severity?: 'error' | 'warning';
};

type MockReport = {
  checks: MockCheck[];
  summary: { ok: boolean; passed: number; failed: number; warnings: number };
};

type RebuildMockResult = {
  rewritten: number;
  preserved: number;
  errors: string[];
  noop: boolean;
};

const control = vi.hoisted(() => ({
  report: {
    checks: [{ id: 'workspace', ok: true, message: 'workspace ready' }],
    summary: { ok: true, passed: 1, failed: 0, warnings: 0 }
  } as MockReport,
  runDoctorArgs: [] as unknown[],
  rebuildResult: { rewritten: 0, preserved: 0, errors: [], noop: true } as RebuildMockResult,
  rebuildRoots: [] as string[],
  findProjectRoot: null as string | null,
  findProjectRootCalls: [] as string[]
}));

vi.mock('../../../../src/services/doctor/index.js', () => ({
  runDoctor: (options: unknown) => {
    control.runDoctorArgs.push(options);
    return Promise.resolve(control.report);
  }
}));

vi.mock('../../../../src/services/session/binding-store.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/session/binding-store.js')>();
  return {
    ...actual,
    rebuildBindingFromLegacy: (projectRoot: string) => {
      control.rebuildRoots.push(projectRoot);
      return control.rebuildResult;
    }
  };
});

vi.mock('../../../../src/services/config/config-safety.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/config/config-safety.js')>();
  return {
    ...actual,
    findProjectRoot: (startPath: string) => {
      control.findProjectRootCalls.push(startPath);
      return control.findProjectRoot;
    }
  };
});

import { writeBinding } from '../../../../src/services/session/binding-store.js';
import { registerDoctorCommand } from '../../../../src/cli/commands/core/doctor-run-command.js';

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-doctor-run-');
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.report = {
    checks: [{ id: 'workspace', ok: true, message: 'workspace ready' }],
    summary: { ok: true, passed: 1, failed: 0, warnings: 0 }
  };
  control.runDoctorArgs = [];
  control.rebuildResult = { rewritten: 0, preserved: 0, errors: [], noop: true };
  control.rebuildRoots = [];
  control.findProjectRoot = null;
  control.findProjectRootCalls = [];
});

afterEach(() => {
  process.exitCode = savedExitCode;
  cleanupTmpWorkspace();
});

async function runCli(
  args: readonly string[],
  parseJson = true
): Promise<{
  envelope: Record<string, unknown>;
  stdout: string[];
  stderr: string[];
  exitCode: number;
}> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerDoctorCommand(program, io);
  await program.parseAsync(['doctor', ...args], { from: 'user' });
  const last = captured.stdout[captured.stdout.length - 1] ?? '{}';
  return {
    envelope: parseJson ? (JSON.parse(last) as Record<string, unknown>) : {},
    stdout: captured.stdout,
    stderr: captured.stderr,
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

function isoAgo(ms: number): string {
  return new Date(Date.now() - ms).toISOString();
}

function seedBinding(projectRoot: string): void {
  writeBinding(projectRoot, {
    ownerHint: 'owner#1',
    pid: 4242,
    lastHeartbeat: isoAgo(0),
    scope: projectRoot,
    instances: {
      'sid-old': {
        startedAt: isoAgo(700000),
        roles: [],
        callerId: 'caller-old',
        lastHeartbeat: isoAgo(600000)
      },
      'sid-mid': {
        startedAt: isoAgo(5000),
        roles: [],
        callerId: 'caller-mid',
        lastHeartbeat: isoAgo(1000)
      },
      'sid-fresh': {
        startedAt: isoAgo(0),
        roles: [],
        callerId: 'caller-fresh',
        lastHeartbeat: isoAgo(0)
      }
    }
  });
}

describe('(behavior) flags, rebuild-binding and report envelopes', () => {
  it('when --rebuild-binding and --cleanup-stale are combined, should reject as conflicting', async () => {
    // given: both mutating flags on the command line
    // when: doctor runs with --json
    // then: the envelope is CONFLICTING_FLAGS and the exit code is 1
    const { envelope, exitCode } = await runCli(['--rebuild-binding', '--cleanup-stale', '--json']);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({
      ok: false,
      code: 'CONFLICTING_FLAGS',
      data: { rebuildBinding: true, cleanupStale: true }
    });
    expect(control.runDoctorArgs).toEqual([]);
  });

  it('when a rebuild reports rewritten entries, should emit BINDING_REBUILD_OK with data', async () => {
    // given: a rebuild result that rewrote two legacy callerIds
    // when: doctor --rebuild-binding runs with --project and --json
    // then: the envelope names BINDING_REBUILD_OK and reports the project root
    control.rebuildResult = { rewritten: 2, preserved: 1, errors: [], noop: false };
    const { envelope, exitCode } = await runCli([
      '--rebuild-binding',
      '--project',
      ws.path,
      '--json'
    ]);
    expect(exitCode).toBe(0);
    expect(envelope).toMatchObject({
      ok: false,
      code: 'BINDING_REBUILD_OK',
      data: { rebuilt: true, rewritten: 2, preserved: 1, projectRoot: ws.path }
    });
    expect(control.runDoctorArgs).toEqual([]);
  });

  it('when a rebuild reports a no-op with rewritten entries, should emit BINDING_REBUILD_NOOP', async () => {
    // given: a rebuild result that rewrote one entry but flagged noop
    // when: doctor --rebuild-binding runs with --json
    // then: the envelope code is BINDING_REBUILD_NOOP
    control.rebuildResult = { rewritten: 1, preserved: 0, errors: [], noop: true };
    const { envelope } = await runCli(['--rebuild-binding', '--project', ws.path, '--json']);
    expect(envelope).toMatchObject({
      code: 'BINDING_REBUILD_NOOP',
      message: expect.stringContaining('No legacy callerId entries')
    });
  });

  it('when nothing was rewritten in a noop rebuild, should return an ok envelope with a hint', async () => {
    // given: a rebuild result with zero rewrites and noop true
    // when: doctor --rebuild-binding runs with --json
    // then: the envelope is ok and carries the nothing-to-rewrite next action
    control.rebuildResult = { rewritten: 0, preserved: 2, errors: [], noop: true };
    const { envelope, exitCode } = await runCli([
      '--rebuild-binding',
      '--project',
      ws.path,
      '--json'
    ]);
    expect(exitCode).toBe(0);
    expect(envelope).toMatchObject({
      ok: true,
      command: 'doctor.rebuild-binding',
      data: { rebuilt: false, rewritten: 0, preserved: 2 }
    });
    expect(envelope['nextActions']).toContain(
      'no legacy callerId entries found — nothing to rewrite'
    );
  });

  it('when nothing was rewritten and noop is false, should return ok with empty actions', async () => {
    // given: a rebuild result with zero rewrites, noop false and no errors
    // when: doctor --rebuild-binding runs with --json
    // then: the envelope is ok with no next actions
    control.rebuildResult = { rewritten: 0, preserved: 0, errors: [], noop: false };
    const { envelope, exitCode } = await runCli([
      '--rebuild-binding',
      '--project',
      ws.path,
      '--json'
    ]);
    expect(exitCode).toBe(0);
    expect(envelope).toMatchObject({ ok: true, nextActions: [] });
  });

  it('when rebuild errors leave nothing rewritten, should warn on stderr and exit 1', async () => {
    // given: a rebuild result with an error and zero rewrites
    // when: doctor --rebuild-binding runs with --json
    // then: stderr lists the warning and the exit code is 1
    control.rebuildResult = { rewritten: 0, preserved: 0, errors: ['lock held'], noop: true };
    const { stderr, exitCode, envelope } = await runCli([
      '--rebuild-binding',
      '--project',
      ws.path,
      '--json'
    ]);
    expect(exitCode).toBe(1);
    expect(stderr.join('\n')).toContain('warning: lock held');
    expect(envelope).toMatchObject({ ok: true, data: { errors: ['lock held'] } });
  });

  it('when --project is omitted on rebuild, should fall back to findProjectRoot then cwd', async () => {
    // given: findProjectRoot resolving a sibling directory and then null
    // when: doctor --rebuild-binding runs twice without --project
    // then: the first uses the resolved root and the second uses process.cwd()
    const resolved = join(ws.path, 'sibling');
    mkdirSync(resolved, { recursive: true });
    control.findProjectRoot = resolved;
    control.rebuildResult = { rewritten: 1, preserved: 0, errors: [], noop: false };
    const first = await runCli(['--rebuild-binding', '--json']);
    expect((first.envelope['data'] as Record<string, unknown>)['projectRoot']).toBe(resolved);
    control.findProjectRoot = null;
    const second = await runCli(['--rebuild-binding', '--json']);
    expect((second.envelope['data'] as Record<string, unknown>)['projectRoot']).toBe(process.cwd());
    expect(control.findProjectRootCalls.length).toBeGreaterThanOrEqual(2);
  });

  it('when doctor checks all pass, should emit an ok JSON envelope and inject probes', async () => {
    // given: a successful report and no stale binding
    // when: doctor runs with --project and --json
    // then: the envelope is ok and runDoctor received all probe functions
    const { envelope, exitCode } = await runCli(['--project', ws.path, '--json']);
    expect(exitCode).toBe(0);
    expect(envelope).toMatchObject({ ok: true, command: 'doctor' });
    const data = envelope['data'] as {
      checks: MockCheck[];
      summary: MockReport['summary'];
      staleBinding: { staleCount: number };
    };
    expect(data.checks).toHaveLength(1);
    expect(data.staleBinding.staleCount).toBe(0);
    const passed = control.runDoctorArgs[0] as Record<string, unknown>;
    expect(typeof passed['loadSkills']).toBe('function');
    const resolver = passed['projectRootResolver'] as () => string | null;
    expect(typeof resolver).toBe('function');
    expect(resolver()).toBeNull();
    expect(typeof passed['isValidSessionIdProbe']).toBe('function');
    expect(typeof passed['statusLineInstalledProbe']).toBe('function');
  });

  it('when a doctor check fails, should emit DOCTOR_FAILED and exit 1', async () => {
    // given: a report with summary ok false and one failed check
    // when: doctor runs with --json
    // then: the envelope is DOCTOR_FAILED with recovery actions and exit 1
    control.report = {
      checks: [{ id: 'lint', ok: false, message: 'lint failed', severity: 'error' }],
      summary: { ok: false, passed: 0, failed: 1, warnings: 0 }
    };
    const { envelope, exitCode } = await runCli(['--project', ws.path, '--json']);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({
      ok: false,
      code: 'DOCTOR_FAILED',
      message: 'One or more doctor checks failed'
    });
    expect(envelope['nextActions']).toContain('Fix failed checks and rerun peaks doctor');
  });

  it('when stale instances exist with --cleanup-stale, should report dropped sids and fail', async () => {
    // given: a binding with one stale instance and cleanup enabled
    // when: doctor runs with --cleanup-stale --json
    // then: staleBinding lists the stale count and dropped claims, exit 1
    seedBinding(ws.path);
    const { envelope, exitCode } = await runCli([
      '--project',
      ws.path,
      '--cleanup-stale',
      '--json'
    ]);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({
      ok: false,
      code: 'DOCTOR_FAILED',
      message: expect.stringContaining('Found 1 stale binding instance(s)')
    });
    const data = envelope['data'] as {
      staleBinding: {
        ttlMs: number;
        staleCount: number;
        droppedCount: number;
        droppedSids: string[];
      };
    };
    expect(data.staleBinding.ttlMs).toBe(300000);
    expect(data.staleBinding.staleCount).toBe(1);
    expect(data.staleBinding.droppedCount).toBe(1);
    expect(data.staleBinding.droppedSids).toEqual(['sid-old']);
  });

  it('when --stale-ttl-ms is supplied, should use it for stale detection', async () => {
    // given: a binding with instances 1s and 10m old
    // when: doctor runs with a large ttl and then a 500ms ttl
    // then: the large ttl finds none and the small ttl finds two
    seedBinding(ws.path);
    const large = await runCli(['--project', ws.path, '--stale-ttl-ms', '999999999', '--json']);
    const largeData = large.envelope['data'] as { staleBinding: { staleCount: number } };
    expect(largeData.staleBinding.staleCount).toBe(0);
    expect(large.exitCode).toBe(0);
    const small = await runCli(['--project', ws.path, '--stale-ttl-ms', '500', '--json']);
    const smallData = small.envelope['data'] as { staleBinding: { staleCount: number } };
    expect(smallData.staleBinding.staleCount).toBe(2);
    expect(small.exitCode).toBe(1);
  });

  it('when --log is passed, should attach the logs section from the logger config', async () => {
    // given: PEAKS_LOG_LEVEL=warn and the --log flag
    // when: doctor runs with --json
    // then: data.logs carries the resolved log section with level warn
    withEnv('PEAKS_LOG_LEVEL', 'warn');
    const { envelope } = await runCli(['--project', ws.path, '--log', '--json']);
    const logs = (envelope['data'] as { logs: Record<string, unknown> }).logs;
    expect(logs).toMatchObject({ retentionDays: 7, level: 'warn' });
    expect(String(logs['todayFile'])).toMatch(/^peaks-loop-\d{4}-\d{2}-\d{2}\.log$/);
  });

  it('when --summary is passed, should emit the bounded summary view', async () => {
    // given: a report with an ok check and a warning check
    // when: doctor runs with --summary --json
    // then: the data view is summary with bounded check labels
    control.report = {
      checks: [
        { id: 'workspace', ok: true, message: 'ok' },
        { id: 'hooks', ok: false, message: 'missing', severity: 'warning' }
      ],
      summary: { ok: true, passed: 1, failed: 0, warnings: 1 }
    };
    const { envelope } = await runCli(['--project', ws.path, '--summary', '--json']);
    const data = envelope['data'] as {
      view: string;
      checks: { names: string[] };
      failed: { names: string[] };
    };
    expect(data.view).toBe('summary');
    expect(data.checks.names).toEqual(expect.arrayContaining(['ok workspace', 'warn hooks']));
    expect(data.failed.names).toContain('hooks: missing');
  });
});

describe('(render) human output sections', () => {
  it('when checks include ok, warning and error rows, should render all three markers', async () => {
    // given: a failing report with ok, warning and error checks
    // when: doctor runs without --json
    // then: stdout shows +, ! and x markers plus the warning count and failure line
    control.report = {
      checks: [
        { id: 'workspace', ok: true, message: 'all good' },
        { id: 'hooks', ok: false, message: 'hook warning', severity: 'warning' },
        { id: 'lint', ok: false, message: 'lint broken', severity: 'error' }
      ],
      summary: { ok: false, passed: 1, failed: 1, warnings: 1 }
    };
    const { stdout, stderr, exitCode } = await runCli(['--project', ws.path], false);
    const text = stdout.join('\n');
    expect(text).toContain('  +  all good');
    expect(text).toContain('  !  hook warning');
    expect(text).toContain('  ×  lint broken');
    expect(text).toContain('1 passed, 1 failed, 1 warning(s)');
    expect(stderr.join('\n')).toContain('DOCTOR_FAILED: 1 check(s) failed.');
    expect(exitCode).toBe(1);
  });

  it('when a warning exists and checks pass, should print the warn-only footer and exit 0', async () => {
    // given: a passing report with one warning and no stale instances
    // when: doctor runs without --json
    // then: the footer notes warn-only exit code 0 and stale-binding is empty
    control.report = {
      checks: [{ id: 'hooks', ok: false, message: 'hook warning', severity: 'warning' }],
      summary: { ok: true, passed: 0, failed: 0, warnings: 1 }
    };
    const { stdout, stderr, exitCode } = await runCli(['--project', ws.path], false);
    const text = stdout.join('\n');
    expect(text).toContain('    + no stale instances');
    expect(text).toContain('warning(s) present — exit code 0 (warn-only).');
    expect(stderr).toEqual([]);
    expect(exitCode).toBe(0);
  });

  it('when --log and stale instances exist without cleanup, should render logs and rerun hint', async () => {
    // given: a stale binding and --log without --cleanup-stale
    // when: doctor runs without --json
    // then: the logs section and stale detail lines appear in stdout
    seedBinding(ws.path);
    const { stdout, stderr, exitCode } = await runCli(
      ['--project', ws.path, '--log', '--stale-ttl-ms', '500'],
      false
    );
    const text = stdout.join('\n');
    expect(text).toContain('  logs:');
    expect(text).toContain('logDir:');
    expect(text).toContain('2 stale instance(s):');
    expect(text).toContain('sid=sid-old caller=caller-old');
    expect(text).toContain('rerun with --cleanup-stale to drop them');
    expect(stderr.join('\n')).toContain('DOCTOR_FAILED: stale binding present.');
    expect(exitCode).toBe(1);
  });

  it('when --cleanup-stale drops instances in human mode, should show the cleaned count', async () => {
    // given: a stale binding and --cleanup-stale without --json
    // when: doctor runs
    // then: stdout reports the cleaned up count
    seedBinding(ws.path);
    const { stdout, exitCode } = await runCli(
      ['--project', ws.path, '--cleanup-stale', '--stale-ttl-ms', '500'],
      false
    );
    const text = stdout.join('\n');
    expect(text).toContain('cleaned up: 2');
    expect(exitCode).toBe(1);
  });
});

describe('(a11y) error text and exit codes', () => {
  it('when conflicting flags are printed without --json, should write the code to stderr', async () => {
    // given: both mutating flags and no --json
    // when: doctor runs
    // then: stderr names CONFLICTING_FLAGS and the recovery command, exit 1
    const { stdout, stderr, exitCode } = await runCli(
      ['--rebuild-binding', '--cleanup-stale'],
      false
    );
    expect(stdout).toEqual([]);
    expect(stderr[0]).toContain('CONFLICTING_FLAGS:');
    expect(stderr.join('\n')).toContain('- Run them in separate `peaks doctor` invocations');
    expect(exitCode).toBe(1);
  });
});
