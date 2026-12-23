// tests/unit/cli/commands/dispatch-detached-branch.test.ts
//
// The `--mode detached` dispatch branch: brief composition (prompt + scratch
// block), option forwarding (requestId, vendor, noThrottle, maxConcurrent),
// ok/fail result envelopes, and the import/call error envelope.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, withEnv, type CapturedIo } from '../../_setup/io.js';
import type { DispatchOptions } from '../../../../src/cli/commands/sub-agent-shared.js';

const control = vi.hoisted(() => ({
  outcome: 'ok' as 'ok' | 'fail' | 'throw',
  result: undefined as unknown,
  error: undefined as unknown,
  calls: [] as Array<Record<string, unknown>>
}));

vi.mock('../../../../src/cli/commands/sub-agent/detached.js', () => ({
  dispatch: vi.fn(async (args: Record<string, unknown>) => {
    control.calls.push(args);
    if (control.outcome === 'throw') throw control.error;
    return control.result;
  })
}));

import { runDetachedDispatch } from '../../../../src/cli/commands/dispatch-detached-branch.js';

declareDimensions('tests/unit/cli/commands/dispatch-detached-branch.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data: unknown;
  warnings: string[];
  nextActions: string[];
};

const roots: string[] = [];
let savedExitCode: typeof process.exitCode;
let previousCwd: string;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  previousCwd = process.cwd();
  control.outcome = 'ok';
  control.result = undefined;
  control.error = undefined;
  control.calls.length = 0;
});

afterEach(() => {
  process.chdir(previousCwd);
  process.exitCode = savedExitCode;
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

function makeProject(): string {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'peaks-detached-branch-')));
  roots.push(root);
  return root;
}

function envelopeOf(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

const OK_RESULT = {
  ok: true,
  command: 'sub-agent.dispatch.detached',
  data: { mode: 'detached', vendor: 'codex', pid: 1234 },
  warnings: ['warn-one'],
  nextActions: ['next-one']
};

describe('(behavior) successful detached launches', () => {
  it('when dispatch returns ok, should print an ok envelope and forward every option', async () => {
    // given: an ok dispatch result and an options object with vendor, throttle and concurrency
    // when: the detached branch runs in JSON mode
    // then: the envelope mirrors the handler result and all options reach the handler
    const project = makeProject();
    withEnv('PEAKS_SESSION_ID', 'sid-detached');
    control.result = OK_RESULT;
    const { io, captured } = makeCapturedIo();
    const options: DispatchOptions = {
      prompt: 'do the work',
      project,
      requestId: 'rid-1',
      vendor: 'codex',
      noThrottle: true,
      maxConcurrent: '4'
    };

    await runDetachedDispatch(io, 'rd', options, true);

    const envelope = envelopeOf(captured);
    expect(envelope).toMatchObject({
      ok: true,
      command: 'sub-agent.dispatch.detached',
      data: OK_RESULT.data,
      warnings: ['warn-one'],
      nextActions: ['next-one']
    });
    expect(process.exitCode).toBe(0);
    const call = control.calls[0];
    expect(call).toMatchObject({
      role: 'rd',
      requestId: 'rid-1',
      mode: 'detached',
      vendor: 'codex',
      project,
      json: true,
      noThrottle: true,
      maxConcurrent: 4
    });
    expect(String(call?.prompt)).toContain('do the work');
    expect(String(call?.prompt)).toContain('Scratch path (REQUIRED');
    expect(String(call?.prompt)).toContain('sid-detached/rd/scratch');
  });

  it('when optional fields are absent, should default requestId, session, prompt, project and envelope lists', async () => {
    // given: a temp cwd, no session env, and only a project option
    // when: the detached branch runs in text mode
    // then: defaults apply and the output is the data block with no warnings or next actions
    const project = makeProject();
    withEnv('PEAKS_SESSION_ID', undefined);
    control.result = { ok: true, command: 'c', data: { mode: 'detached', pid: 9 } };
    const { io, captured } = makeCapturedIo();

    await runDetachedDispatch(io, 'qa', { project }, false);

    expect(JSON.parse(captured.text())).toEqual({ mode: 'detached', pid: 9 });
    expect(captured.stderrText()).toBe('');
    expect(process.exitCode).toBe(0);
    const call = control.calls[0];
    expect(call).toMatchObject({
      role: 'qa',
      requestId: 'unknown-rid',
      mode: 'detached',
      project,
      json: false
    });
    expect(call?.vendor).toBeUndefined();
    expect(call?.noThrottle).toBeUndefined();
    expect(call?.maxConcurrent).toBeUndefined();
    expect(String(call?.prompt)).toContain('/.peaks/_runtime/local/qa/scratch');
    expect(String(call?.prompt)).toContain('Scratch path (REQUIRED');
  });

  it('when project is omitted, should resolve the scratch root from the process cwd', async () => {
    // given: the cwd changed to a temp project and no project option
    // when: the detached branch runs
    // then: the handler receives the cwd as project and the scratch path lives under it
    const project = makeProject();
    withEnv('PEAKS_SESSION_ID', 'sid-cwd');
    control.result = { ok: true, command: 'c', data: {} };
    const { io } = makeCapturedIo();
    process.chdir(project);

    await runDetachedDispatch(io, 'rd', { prompt: 'cwd work' }, true);

    const call = control.calls[0];
    expect(String(call?.project).toLowerCase()).toBe(resolve(project).toLowerCase());
    expect(String(call?.prompt)).toContain('sid-cwd/rd/scratch');
  });

  it('when maxConcurrent is parsed, should forward only positive integers and drop the rest', async () => {
    // given: empty, zero, non-numeric, negative, decimal and positive maxConcurrent strings
    // when: the detached branch runs for each
    // then: only positive parsed integers reach the handler
    const project = makeProject();
    control.result = { ok: true, command: 'c', data: {} };
    const { io } = makeCapturedIo();
    const cases: ReadonlyArray<readonly [string, number | undefined]> = [
      ['', undefined],
      ['0', undefined],
      ['abc', undefined],
      ['-1', undefined],
      ['2.5', 2],
      ['7', 7]
    ];

    for (const [raw, expected] of cases) {
      control.calls.length = 0;
      await runDetachedDispatch(io, 'rd', { project, maxConcurrent: raw }, true);
      const call = control.calls[0];
      expect(call?.maxConcurrent).toBe(expected);
    }
  });
});

describe('(a11y) launch and error failures', () => {
  it('when the handler reports a spawn failure, should emit DISPATCH_DETACHED_SPAWN_FAILED and exit 1', async () => {
    // given: a failed detached result with data and next actions
    // when: the branch runs in JSON mode
    // then: the envelope carries the failure code, message, data and hint and sets exit 1
    const project = makeProject();
    control.outcome = 'fail';
    control.result = {
      ok: false,
      command: 'sub-agent.dispatch.detached',
      data: { pid: -1, spawnError: { code: 'ENOENT', message: 'not found' } },
      warnings: ['warn'],
      nextActions: ['install the vendor CLI']
    };
    const { io, captured } = makeCapturedIo();

    await runDetachedDispatch(io, 'rd', { project, requestId: 'rid-fail' }, true);

    const envelope = envelopeOf(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'sub-agent.dispatch.detached',
      code: 'DISPATCH_DETACHED_SPAWN_FAILED',
      message: 'Could not launch the vendor CLI for a detached dispatch; nothing was started.',
      data: { pid: -1, spawnError: { code: 'ENOENT', message: 'not found' } },
      nextActions: ['install the vendor CLI']
    });
    expect(envelope.warnings).toEqual([]);
    expect(process.exitCode).toBe(1);
  });

  it('when a failed result has no next actions, should default them to an empty list', async () => {
    // given: a failed detached result without warnings or nextActions
    // when: the branch runs in JSON mode
    // then: the failure envelope has an empty nextActions list and sets exit 1
    const project = makeProject();
    control.result = { ok: false, command: 'c', data: { pid: -1 } };
    const { io, captured } = makeCapturedIo();

    await runDetachedDispatch(io, 'rd', { project }, true);

    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('DISPATCH_DETACHED_SPAWN_FAILED');
    expect(envelope.nextActions).toEqual([]);
    expect(process.exitCode).toBe(1);
  });

  it('when the handler throws, should emit DISPATCH_DETACHED_ERROR with recovery hints and exit 1', async () => {
    // given: a handler that throws an Error and an explicit role
    // when: the branch runs in JSON mode
    // then: the error envelope names the role, nulls pointers and offers the two hints
    const project = makeProject();
    control.outcome = 'throw';
    control.error = new Error('detached boom');
    const { io, captured } = makeCapturedIo();

    await runDetachedDispatch(io, 'rd', { project }, true);

    const envelope = envelopeOf(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'sub-agent.dispatch',
      code: 'DISPATCH_DETACHED_ERROR',
      message: 'detached boom',
      data: { role: 'rd', toolCall: null, dispatchRecordPath: null }
    });
    expect(envelope.nextActions[0]).toContain('peaks-loop-internal-runtime package may be missing');
    expect(envelope.nextActions[1]).toContain('drop --mode to fall back');
    expect(process.exitCode).toBe(1);
  });
});
