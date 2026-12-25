// tests/unit/cli/commands/exec-commands.test.ts
//
// `peaks exec` CLI surface: JSON envelope, dry-run, runner/jobs flags, process
// exit codes, error envelopes, Node fallback warning, and on-disk plan/summary.
// Dimensions covered: behavior, integration, render, a11y.

import { Command } from 'commander';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import { registerExecCommands } from '../../../../src/cli/commands/exec-commands.js';

declareDimensions('tests/unit/cli/commands/exec-commands.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data?: Record<string, unknown>;
  warnings: string[];
  nextActions: string[];
};

type RunData = {
  runnerPreference: string;
  runner: string | null;
  fallbackReason: string | null;
  dryRun: boolean;
  outDir: string;
  planPath: string;
  summaryPath: string | null;
  plan: { jobs: number; tasks: Array<{ id: string }> };
  report: null | {
    status: string;
    jobs: number;
    summary: { total: number; passed: number; failed: number };
    tasks: Array<{ id: string; status: string; stdoutPath: string; stderrPath: string }>;
  };
};

const roots: string[] = [];
let savedExitCode: string | number | null | undefined;

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-exec-cli-'));
  roots.push(root);
  return root;
}

function writeManifest(root: string, value: unknown, name = 'manifest.json'): string {
  const file = join(root, name);
  writeFileSync(file, JSON.stringify(value), 'utf8');
  return file;
}

async function runExec(
  args: readonly string[]
): Promise<{ captured: CapturedIo; exitCode: number }> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  registerExecCommands(program, io);
  await program.parseAsync(['exec', ...args, '--json'], { from: 'user' });
  return {
    captured,
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

function parseEnvelope(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

function removeRoot(root: string): void {
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}

afterEach(() => {
  process.exitCode = savedExitCode;
  while (roots.length > 0) removeRoot(roots.pop() as string);
});

describe('(behavior) dry-run, runner override and fallback', () => {
  it('when --dry-run is passed, should return ok with a written plan and no report', async () => {
    // given: a valid manifest in a temp project
    // when: exec runs with --dry-run --runner node
    // then: exit code is 0, ok is true, runner is null and plan.json exists
    const root = makeRoot();
    const manifest = writeManifest(root, {
      schemaVersion: 1,
      tasks: [{ id: 'dry', argv: ['nonexistent-tool-xyz'], timeoutMs: 1000 }]
    });
    const { captured, exitCode } = await runExec([
      '--manifest',
      manifest,
      '--project',
      root,
      '--runner',
      'node',
      '--dry-run'
    ]);
    const envelope = parseEnvelope(captured);
    const data = envelope.data as RunData;
    expect(exitCode).toBe(0);
    expect(envelope).toMatchObject({ ok: true, command: 'exec.run' });
    expect(data.dryRun).toBe(true);
    expect(data.runner).toBeNull();
    expect(data.report).toBeNull();
    expect(existsSync(data.planPath)).toBe(true);
  });

  it('when --jobs is passed without manifest jobs, should override the adaptive default', async () => {
    // given: a manifest with no jobs field
    // when: exec runs with --dry-run --jobs 7
    // then: plan.jobs is the explicit 7 rather than an adaptive default
    const root = makeRoot();
    const manifest = writeManifest(root, {
      schemaVersion: 1,
      tasks: [{ id: 'cli-jobs', argv: ['nonexistent-tool-xyz'], timeoutMs: 1000 }]
    });
    const { captured, exitCode } = await runExec([
      '--manifest',
      manifest,
      '--project',
      root,
      '--dry-run',
      '--jobs',
      '7'
    ]);
    const envelope = parseEnvelope(captured);
    const data = envelope.data as RunData;
    expect(exitCode).toBe(0);
    expect(data.plan.jobs).toBe(7);
  });

  it('when auto has no Go toolchain, should fall back to Node and warn once', async () => {
    // given: a fresh project with Go pointed at a missing command
    // when: exec runs with --runner auto
    // then: runner is node, fallbackReason is recorded and a warning is emitted
    const root = makeRoot();
    const manifest = writeManifest(root, {
      schemaVersion: 1,
      tasks: [
        { id: 'fallback', argv: [process.execPath, '-e', 'console.log("ok")'], timeoutMs: 5000 }
      ]
    });
    const savedGo = process.env.PEAKS_EXEC_GO_BIN;
    const savedBin = process.env.PEAKS_EXEC_BIN;
    process.env.PEAKS_EXEC_GO_BIN = 'missing-go-cli-xyz';
    process.env.PEAKS_EXEC_BIN = '';
    try {
      const { captured, exitCode } = await runExec([
        '--manifest',
        manifest,
        '--project',
        root,
        '--runner',
        'auto'
      ]);
      const envelope = parseEnvelope(captured);
      const data = envelope.data as RunData;
      expect(exitCode).toBe(0);
      expect(data.runner).toBe('node');
      expect(String(data.fallbackReason)).toContain('Go toolchain unavailable');
      expect(envelope.warnings.join('\n')).toContain('Go runner unavailable');
    } finally {
      if (savedGo === undefined) delete process.env.PEAKS_EXEC_GO_BIN;
      else process.env.PEAKS_EXEC_GO_BIN = savedGo;
      if (savedBin === undefined) delete process.env.PEAKS_EXEC_BIN;
      else process.env.PEAKS_EXEC_BIN = savedBin;
    }
  }, 20000);
});

describe('(integration) real Node runs and exit codes', () => {
  it('when a task passes, should return exit 0 and override manifest jobs from --jobs', async () => {
    // given: a manifest with jobs=1 and one passing task
    // when: exec runs with --runner node --jobs 2
    // then: exit code is 0, report.jobs is 2, logs and summary exist
    const root = makeRoot();
    const manifest = writeManifest(root, {
      schemaVersion: 1,
      jobs: 1,
      tasks: [
        { id: 'pass', argv: [process.execPath, '-e', 'console.log("cli-pass")'], timeoutMs: 5000 }
      ]
    });
    const { captured, exitCode } = await runExec([
      '--manifest',
      manifest,
      '--project',
      root,
      '--runner',
      'node',
      '--jobs',
      '2'
    ]);
    const envelope = parseEnvelope(captured);
    const data = envelope.data as RunData;
    expect(exitCode).toBe(0);
    expect(envelope.ok).toBe(true);
    expect(data.plan.jobs).toBe(2);
    expect(data.report?.jobs).toBe(2);
    expect(data.report?.summary).toMatchObject({ total: 1, passed: 1, failed: 0 });
    const task = data.report?.tasks[0];
    expect(task?.status).toBe('pass');
    expect(readFileSync(task?.stdoutPath ?? '', 'utf8')).toContain('cli-pass');
    expect(existsSync(task?.stderrPath ?? '')).toBe(true);
    expect(existsSync(data.summaryPath ?? '')).toBe(true);
  }, 20000);

  it('when a task fails, should exit 1 while keeping the run report in the envelope', async () => {
    // given: a manifest whose task exits with code 4
    // when: exec runs with --runner node
    // then: exit code is 1, envelope ok is true, and the report shows the failed task
    const root = makeRoot();
    const manifest = writeManifest(root, {
      schemaVersion: 1,
      tasks: [{ id: 'fail', argv: [process.execPath, '-e', 'process.exit(4)'], timeoutMs: 5000 }]
    });
    const { captured, exitCode } = await runExec([
      '--manifest',
      manifest,
      '--project',
      root,
      '--runner',
      'node'
    ]);
    const envelope = parseEnvelope(captured);
    const data = envelope.data as RunData;
    expect(exitCode).toBe(1);
    expect(envelope.ok).toBe(true);
    expect(data.report?.status).toBe('fail');
    expect(envelope.nextActions.join('\n')).toContain('Inspect task logs');
  }, 20000);
});

describe('(render) JSON envelope shape', () => {
  it('when --json is used, should return the standard result envelope fields', async () => {
    // given: a dry-run invocation
    // when: the envelope is parsed
    // then: it carries ok, command, data, warnings and nextActions
    const root = makeRoot();
    const manifest = writeManifest(root, {
      schemaVersion: 1,
      tasks: [{ id: 'shape', argv: ['nonexistent-tool-xyz'], timeoutMs: 1000 }]
    });
    const { captured } = await runExec(['--manifest', manifest, '--project', root, '--dry-run']);
    const envelope = parseEnvelope(captured);
    expect(envelope).toMatchObject({
      ok: true,
      command: 'exec.run',
      warnings: []
    });
    expect(Array.isArray(envelope.nextActions)).toBe(true);
    expect(envelope.data).toBeDefined();
  });
});

describe('(a11y) readable errors and non-zero exit codes', () => {
  it('when runner, jobs or manifest are invalid, should fail with named codes and exit 1', async () => {
    // given: invalid --runner, invalid --jobs and a missing manifest
    // when: each invocation runs
    // then: each returns ok=false, exit 1, and a readable error code/message
    const root = makeRoot();
    const manifest = writeManifest(root, {
      schemaVersion: 1,
      tasks: [{ id: 'x', argv: [process.execPath, '-e', '1'], timeoutMs: 5000 }]
    });
    const badRunner = await runExec([
      '--manifest',
      manifest,
      '--project',
      root,
      '--runner',
      'python'
    ]);
    expect(badRunner.exitCode).toBe(1);
    expect(parseEnvelope(badRunner.captured)).toMatchObject({
      ok: false,
      command: 'exec.run',
      code: 'EXEC_RUNNER_INVALID'
    });
    expect(String(parseEnvelope(badRunner.captured).message)).toContain('auto, go, or node');
    const badJobs = await runExec(['--manifest', manifest, '--project', root, '--jobs', '0']);
    expect(badJobs.exitCode).toBe(1);
    expect(parseEnvelope(badJobs.captured).code).toBe('EXEC_JOBS_INVALID');
    const missing = await runExec(['--manifest', 'missing-manifest.json', '--project', root]);
    expect(missing.exitCode).toBe(1);
    const missingEnvelope = parseEnvelope(missing.captured);
    expect(missingEnvelope.code).toBe('EXEC_MANIFEST_NOT_FOUND');
    expect(String(missingEnvelope.message)).toContain('missing-manifest.json');
  });
});
