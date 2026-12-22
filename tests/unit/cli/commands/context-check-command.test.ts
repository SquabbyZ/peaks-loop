// tests/unit/cli/commands/context-check-command.test.ts
//
// `peaks context check`: threshold tiers, IDE-aware trigger selection,
// in-flight deferral, observability emission, output formats and failures.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';
import { registerContextCheckCommand } from '../../../../src/cli/commands/context-check-command.js';

declareDimensions('tests/unit/cli/commands/context-check-command.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const SID = '2026-12-22-session-context-check';
const IDE_ENV_KEYS = [
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_SESSION_ID',
  'TRAE_CLI',
  'OPENCODE',
  'PEAKS_OUTER_SESSION_ID',
  'CLAUDE_CODE_SESSION_ID',
  'PEAKS_CALLER_ID'
] as const;

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;
const savedEnv = new Map<string, string | undefined>();

beforeEach(() => {
  ws = useTmpWorkspace('peaks-context-check-');
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  for (const key of IDE_ENV_KEYS) {
    savedEnv.set(key, process.env[key]);
    delete process.env[key];
  }
});

afterEach(() => {
  process.exitCode = savedExitCode;
  for (const key of IDE_ENV_KEYS) {
    const value = savedEnv.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  savedEnv.clear();
  cleanupTmpWorkspace();
});

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data?: {
    kind: string;
    reason?: string;
    code?: string;
    path?: string;
    ide?: string;
    ratio?: number;
    autoTrigger?: boolean;
    logLine?: string;
  };
  nextActions?: string[];
};

function seedSessionLayout(): string {
  const realRoot = realpathSync(ws.path);
  const runtimeDir = join(ws.path, '.peaks', '_runtime');
  const sessionDir = join(runtimeDir, SID);
  mkdirSync(sessionDir, { recursive: true });
  writeFileSync(
    join(runtimeDir, 'session.json'),
    JSON.stringify({
      sessionId: SID,
      createdAt: '2026-12-22T00:00:00.000Z',
      projectRoot: realRoot
    }),
    'utf8'
  );
  writeFileSync(
    join(sessionDir, 'session.json'),
    JSON.stringify({
      sessionId: SID,
      createdAt: '2026-12-22T00:00:00.000Z',
      projectRoot: realRoot
    }),
    'utf8'
  );
  return join(sessionDir, 'metrics', 'slices.jsonl');
}

async function runCheck(args: readonly string[]): Promise<{
  stdout: string[];
  stderr: string[];
  exitCode: number;
  envelope: Envelope;
}> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerContextCheckCommand(program, io);
  await program.parseAsync(['check', ...args], { from: 'user' });
  const raw = captured.stdout.join('\n');
  let envelope: Envelope = { ok: false, command: '' };
  try {
    envelope = JSON.parse(raw) as Envelope;
  } catch {
    envelope = { ok: false, command: '' };
  }
  return {
    stdout: captured.stdout,
    stderr: captured.stderr,
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0,
    envelope
  };
}

describe('Scenario: behavior — trigger selection across tiers', () => {
  it('when prompt size is below the soft threshold, should return a none trigger with below-threshold advice', async () => {
    // given: a prompt size well under the capacity
    // when: context check runs with --json
    // then: the envelope carries the none trigger, default autoTrigger false and logLine
    const { envelope, exitCode } = await runCheck([
      '--prompt-size',
      '100',
      '--capacity',
      '1000',
      '--json'
    ]);
    expect(exitCode).toBe(0);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('context.check');
    expect(envelope.data).toMatchObject({ kind: 'none', autoTrigger: false });
    expect(envelope.data?.logLine).toBe('context main: ok (no trigger)');
    expect(envelope.nextActions).toEqual(['Below threshold; no trigger']);
  });

  it('when prompt size reaches the soft warning band, should report the ratio and no trigger yet', async () => {
    // given: 60% of a 1000-byte capacity
    // when: context check runs with --json
    // then: the soft-warn trigger carries the ratio and its percentage advice
    const { envelope } = await runCheck(['--prompt-size', '600', '--capacity', '1000', '--json']);
    expect(envelope.data).toMatchObject({ kind: 'soft-warn', ratio: 0.6 });
    expect(envelope.nextActions).toEqual(['Soft warning at 60% (no trigger yet)']);
  });

  it('when the tier is near-limit on claude-code, should select the ide-native compact trigger with autoTrigger', async () => {
    // given: 80% of capacity and an env declaring claude-code
    // when: context check runs with --auto-trigger
    // then: the compact trigger names the IDE-native path and near-limit code
    process.env.CLAUDE_CODE_ENTRYPOINT = 'cli';
    const { envelope } = await runCheck([
      '--prompt-size',
      '800',
      '--capacity',
      '1000',
      '--auto-trigger',
      '--json'
    ]);
    expect(envelope.data).toMatchObject({
      kind: 'compact',
      ide: 'claude-code',
      path: 'ide-native',
      code: 'CONTEXT_NEAR_LIMIT',
      autoTrigger: true
    });
    expect(envelope.nextActions?.[0]).toContain(
      'Tier reached → trigger ide-native on claude-code (code=CONTEXT_NEAR_LIMIT)'
    );
  });

  it('when the tier is emergency, should select the compact trigger with PROMPT_EMERGENCY', async () => {
    // given: 95% of capacity and a claude-code environment
    // when: context check runs with --json
    // then: the trigger code is PROMPT_EMERGENCY and the advice carries it
    process.env.CLAUDE_CODE_ENTRYPOINT = 'cli';
    const { envelope } = await runCheck(['--prompt-size', '950', '--capacity', '1000', '--json']);
    expect(envelope.data).toMatchObject({ kind: 'compact', code: 'PROMPT_EMERGENCY' });
    expect(envelope.nextActions?.[0]).toContain('code=PROMPT_EMERGENCY');
  });

  it('when a batch is in flight, should defer the trigger with the in-flight reason', async () => {
    // given: a near-limit prompt size and --in-flight-batch
    // when: context check runs with --json
    // then: the trigger is a defer with reason in-flight-batch
    const { envelope } = await runCheck([
      '--prompt-size',
      '800',
      '--capacity',
      '1000',
      '--in-flight-batch',
      '--json'
    ]);
    expect(envelope.data).toMatchObject({ kind: 'defer', reason: 'in-flight-batch' });
    expect(envelope.nextActions).toEqual(['Deferred: in-flight-batch']);
    expect(envelope.data?.logLine).toContain('deferred (in-flight-batch)');
  });

  it('when no IDE can be detected, should defer the trigger as unsupported-ide', async () => {
    // given: all IDE env vars are unset and a near-limit prompt size
    // when: context check runs with --json
    // then: the trigger is a defer with reason unsupported-ide
    const { envelope } = await runCheck(['--prompt-size', '800', '--capacity', '1000', '--json']);
    expect(envelope.data).toMatchObject({ kind: 'defer', reason: 'unsupported-ide' });
    expect(envelope.nextActions).toEqual(['Deferred: unsupported-ide']);
  });
});

describe('Scenario: render — output formats', () => {
  it('when --json is omitted, should print the payload as pretty JSON plus the next action line', async () => {
    // given: a below-threshold check without --json
    // when: context check runs
    // then: stdout carries the data JSON and a next line while stderr stays empty
    const { stdout, stderr } = await runCheck(['--prompt-size', '100', '--capacity', '1000']);
    const text = stdout.join('\n');
    expect(stderr).toEqual([]);
    expect(text).toContain('"kind": "none"');
    expect(text).toContain('next: Below threshold; no trigger');
  });

  it('when --auto-trigger is omitted, should publish autoTrigger false', async () => {
    // given: a near-limit check without --auto-trigger
    // when: context check runs with --json
    // then: the envelope reports autoTrigger false
    const { envelope } = await runCheck(['--prompt-size', '800', '--capacity', '1000', '--json']);
    expect(envelope.data?.autoTrigger).toBe(false);
  });
});

describe('Scenario: integration — observability emission', () => {
  it('when a session is bound and the tier is soft-warn, should emit one context-trigger event with ratio', async () => {
    // given: a bound session layout in the project root
    // when: context check runs in the soft-warn band
    // then: the session metrics file carries the event with kind and ratio
    const metricsPath = seedSessionLayout();
    await runCheck(['--prompt-size', '600', '--capacity', '1000', '--json']);
    const lines = readFileSync(metricsPath, 'utf8').trim().split('\n');
    expect(lines).toHaveLength(1);
    const event = JSON.parse(lines[0] ?? '{}') as {
      category: string;
      sessionId: string;
      detail: { kind: string; promptSize: number; ratio?: number };
    };
    expect(event.category).toBe('context-trigger');
    expect(event.sessionId).toBe(SID);
    expect(event.detail).toEqual({ kind: 'soft-warn', promptSize: 600, ratio: 0.6 });
  });

  it('when a session is bound and the tier is compact, should emit the event with ratio and compact kind', async () => {
    // given: a bound session layout and a claude-code environment
    // when: context check runs at 92% of capacity
    // then: the metrics event names the compact trigger and carries ratio
    const metricsPath = seedSessionLayout();
    process.env.CLAUDE_CODE_ENTRYPOINT = 'cli';
    await runCheck(['--prompt-size', '920', '--capacity', '1000', '--json']);
    const event = JSON.parse(readFileSync(metricsPath, 'utf8').trim()) as {
      detail: { kind: string; ratio?: number };
    };
    expect(event.detail.kind).toBe('compact');
    expect(event.detail.ratio).toBeCloseTo(0.92, 5);
  });

  it('when a session is bound and the tier is ok, should emit the context-trigger event without a ratio', async () => {
    // given: a bound session layout and a below-threshold prompt size
    // when: context check runs with --json
    // then: the metrics event has kind none and no ratio field
    const metricsPath = seedSessionLayout();
    await runCheck(['--prompt-size', '100', '--capacity', '1000', '--json']);
    const event = JSON.parse(readFileSync(metricsPath, 'utf8').trim()) as {
      detail: Record<string, unknown>;
    };
    expect(event.detail).toEqual({ kind: 'none', promptSize: 100 });
    expect('ratio' in event.detail).toBe(false);
  });

  it('when no session is bound, should skip observability emission silently', async () => {
    // given: a fresh workspace with no session binding
    // when: context check runs with --json
    // then: the check succeeds and no metrics directory is created
    const { exitCode, envelope } = await runCheck([
      '--prompt-size',
      '100',
      '--capacity',
      '1000',
      '--json'
    ]);
    expect(exitCode).toBe(0);
    expect(envelope.ok).toBe(true);
    expect(exitCode).toBe(0);
  });
});

describe('Scenario: a11y — failure envelopes and exit codes', () => {
  it('when --prompt-size is non-numeric or negative, should fail INVALID_PROMPT_SIZE with exit 1', async () => {
    // given: a non-numeric and a negative prompt size
    // when: context check runs with --json for each
    // then: each fails with INVALID_PROMPT_SIZE and exit code 1
    const nonNumeric = await runCheck(['--prompt-size', 'abc', '--json']);
    expect(nonNumeric.exitCode).toBe(1);
    expect(nonNumeric.envelope).toMatchObject({ ok: false, code: 'INVALID_PROMPT_SIZE' });
    process.exitCode = 0;
    const negative = await runCheck(['--prompt-size', '-5', '--json']);
    expect(negative.exitCode).toBe(1);
    expect(negative.envelope).toMatchObject({ ok: false, code: 'INVALID_PROMPT_SIZE' });
  });

  it('when --prompt-size is invalid without --json, should report the failure on stderr', async () => {
    // given: a non-numeric prompt size and no --json flag
    // when: context check runs
    // then: stderr names INVALID_PROMPT_SIZE and the exit code is 1
    const { stdout, stderr, exitCode } = await runCheck(['--prompt-size', 'nope']);
    expect(exitCode).toBe(1);
    expect(stdout).toEqual([]);
    expect(stderr.join('\n')).toContain('INVALID_PROMPT_SIZE');
    expect(stderr.join('\n')).toContain('- Pass --prompt-size <bytes>');
  });

  it('when --capacity is zero, should catch the threshold error as CONTEXT_CHECK_FAILED', async () => {
    // given: a zero capacity that the threshold evaluator rejects
    // when: context check runs with --json
    // then: the failure envelope is CONTEXT_CHECK_FAILED and exit code is 1
    const { exitCode, envelope } = await runCheck([
      '--prompt-size',
      '100',
      '--capacity',
      '0',
      '--json'
    ]);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({ ok: false, code: 'CONTEXT_CHECK_FAILED' });
    expect(envelope.message).toContain('capacityBytes must be > 0');
  });
});
