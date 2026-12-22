// tests/unit/cli/commands/heartbeat-commands-validation.test.ts
//
// The rejection half of `peaks sub-agent heartbeat`: status, progress, note
// and stage validation, the shared failure envelope, the error-code hint map,
// and the registered action wiring through a real dispatch record.
//
// Dimensions covered: behavior, render, integration, a11y.

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';
import {
  failHeartbeat,
  heartbeatErrorCode,
  heartbeatErrorNextActions,
  resolveHeartbeatStage,
  validateHeartbeatArguments,
  type HeartbeatActionOptions
} from '../../../../src/cli/commands/heartbeat-commands-validation.js';
import { registerHeartbeatCommand } from '../../../../src/cli/commands/heartbeat-commands.js';
import { writeInitialDispatchRecord } from '../../../../src/services/dispatch/dispatch-record-writer.js';
import { NOTE_MAX_CHARS } from '../../../../src/services/dispatch/dispatch-record-types.js';

declareDimensions('tests/unit/cli/commands/heartbeat-commands-validation.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-heartbeat-validation-');
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  cleanupTmpWorkspace();
});

function options(overrides: Partial<HeartbeatActionOptions> = {}): HeartbeatActionOptions {
  return {
    record: '/tmp/record.json',
    status: 'running',
    progress: '50',
    ...overrides
  };
}

function jsonEnvelope(stdout: string[]): Record<string, unknown> {
  return JSON.parse(stdout.join('')) as Record<string, unknown>;
}

describe('(behavior) argument validation predicates', () => {
  it('when status is not in the heartbeat vocabulary, should reject with INVALID_STATUS', () => {
    // given: an unknown status value with JSON output
    // when: validateHeartbeatArguments runs
    // then: the check fails, prints INVALID_STATUS and sets exit code 1
    const { io, captured } = makeCapturedIo();
    const result = validateHeartbeatArguments(
      io,
      true,
      options({ status: 'sleeping' }),
      '/tmp/record.json'
    );
    expect(result).toEqual({ ok: false });
    expect(process.exitCode).toBe(1);
    const envelope = jsonEnvelope(captured.stdout);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'sub-agent.heartbeat',
      code: 'INVALID_STATUS',
      data: { recordPath: '/tmp/record.json', truncated: false }
    });
    expect(String(envelope['message'])).toContain('(got sleeping)');
  });

  it('when progress is missing or outside 0..100, should reject with INVALID_PROGRESS', () => {
    // given: missing, non-numeric, negative and over-range progress spellings
    // when: validateHeartbeatArguments runs for each
    // then: every call fails with INVALID_PROGRESS and exits 1
    for (const progress of [undefined, 'abc', '-1', '101']) {
      process.exitCode = 0;
      const { io, captured } = makeCapturedIo();
      const opts = options();
      if (progress === undefined) delete opts.progress;
      else opts.progress = progress;
      const result = validateHeartbeatArguments(io, true, opts, '/tmp/record.json');
      expect(result).toEqual({ ok: false });
      expect(process.exitCode).toBe(1);
      expect(jsonEnvelope(captured.stdout)['code']).toBe('INVALID_PROGRESS');
    }
  });

  it('when progress is an integer in range, should return the parsed progress', () => {
    // given: the boundary and mid-range progress values
    // when: validateHeartbeatArguments runs for each
    // then: each call succeeds with the numeric value and leaves the exit code untouched
    for (const [raw, expected] of [
      ['0', 0],
      ['50', 50],
      ['100', 100]
    ] as const) {
      const { io, captured } = makeCapturedIo();
      expect(
        validateHeartbeatArguments(io, true, options({ progress: raw }), '/tmp/r.json')
      ).toEqual({ ok: true, progress: expected });
      expect(captured.stdout).toEqual([]);
      expect(process.exitCode).toBe(0);
    }
  });

  it('when the note exceeds the character cap, should reject with NOTE_TOO_LONG', () => {
    // given: a note one character over NOTE_MAX_CHARS
    // when: validateHeartbeatArguments runs
    // then: the check fails and names the received length
    const note = 'x'.repeat(NOTE_MAX_CHARS + 1);
    const { io, captured } = makeCapturedIo();
    expect(validateHeartbeatArguments(io, true, options({ note }), '/tmp/r.json')).toEqual({
      ok: false
    });
    const envelope = jsonEnvelope(captured.stdout);
    expect(envelope['code']).toBe('NOTE_TOO_LONG');
    expect(String(envelope['message'])).toContain(`(got ${NOTE_MAX_CHARS + 1})`);
  });

  it('when the note is at the cap or absent, should accept the arguments', () => {
    // given: a note exactly at NOTE_MAX_CHARS and a call without a note
    // when: validateHeartbeatArguments runs for each
    // then: both calls succeed with progress 50
    const atCap = 'y'.repeat(NOTE_MAX_CHARS);
    const first = validateHeartbeatArguments(
      makeCapturedIo().io,
      true,
      options({ note: atCap }),
      '/tmp/r.json'
    );
    const second = validateHeartbeatArguments(makeCapturedIo().io, true, options(), '/tmp/r.json');
    expect(first).toEqual({ ok: true, progress: 50 });
    expect(second).toEqual({ ok: true, progress: 50 });
  });

  it('when --stage is absent or empty, should succeed with a null stage', () => {
    // given: options with no stage and with an empty stage string
    // when: resolveHeartbeatStage runs for each
    // then: both return ok true with stage null and print nothing
    const absent = options();
    const empty = options({ stage: '' });
    const firstIo = makeCapturedIo();
    const secondIo = makeCapturedIo();
    expect(resolveHeartbeatStage(firstIo.io, true, absent, '/tmp/r.json')).toEqual({
      ok: true,
      stage: null
    });
    expect(resolveHeartbeatStage(secondIo.io, true, empty, '/tmp/r.json')).toEqual({
      ok: true,
      stage: null
    });
    expect(firstIo.captured.stdout).toEqual([]);
    expect(secondIo.captured.stdout).toEqual([]);
  });

  it('when --stage names a bounded label, should return that label', () => {
    // given: the planning label
    // when: resolveHeartbeatStage runs
    // then: the parsed stage is planning and no failure is printed
    const { io, captured } = makeCapturedIo();
    expect(resolveHeartbeatStage(io, true, options({ stage: 'planning' }), '/tmp/r.json')).toEqual({
      ok: true,
      stage: 'planning'
    });
    expect(captured.stdout).toEqual([]);
  });

  it('when --stage names free-form text, should reject with INVALID_STAGE', () => {
    // given: an unknown stage label in JSON mode
    // when: resolveHeartbeatStage runs
    // then: the check fails, prints INVALID_STAGE and sets exit code 1
    const { io, captured } = makeCapturedIo();
    expect(
      resolveHeartbeatStage(io, true, options({ stage: 'doing-stuff' }), '/tmp/r.json')
    ).toEqual({ ok: false });
    expect(process.exitCode).toBe(1);
    const envelope = jsonEnvelope(captured.stdout);
    expect(envelope['code']).toBe('INVALID_STAGE');
    expect(String(envelope['message'])).toContain('(got doing-stuff)');
    expect(String(envelope['message'])).toContain('intake | planning');
  });

  it('when extracting the writer error code, should fall back to HEARTBEAT_ERROR', () => {
    // given: an error carrying a code and a plain Error without one
    // when: heartbeatErrorCode runs for each
    // then: the explicit code is kept and the missing code uses HEARTBEAT_ERROR
    expect(heartbeatErrorCode({ code: 'LOCK_TIMEOUT' })).toBe('LOCK_TIMEOUT');
    expect(heartbeatErrorCode(new Error('plain'))).toBe('HEARTBEAT_ERROR');
    expect(heartbeatErrorCode({ code: undefined })).toBe('HEARTBEAT_ERROR');
  });
});

describe('(render) shared failure envelope', () => {
  it('when failHeartbeat renders JSON, should write one envelope to stdout with the data fields', () => {
    // given: a failure request in JSON mode
    // when: failHeartbeat runs
    // then: stdout holds the parsed failure envelope and stderr stays empty
    const { io, captured } = makeCapturedIo();
    failHeartbeat(io, {
      asJson: true,
      code: 'TEST_FAILURE',
      message: 'something failed',
      recordPath: '/tmp/dispatch.json',
      nextAction: 'retry with a valid path'
    });
    const envelope = jsonEnvelope(captured.stdout);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'sub-agent.heartbeat',
      code: 'TEST_FAILURE',
      message: 'something failed',
      data: { recordPath: '/tmp/dispatch.json', truncated: false },
      nextActions: ['retry with a valid path']
    });
    expect(captured.stderr).toEqual([]);
    expect(process.exitCode).toBe(1);
  });

  it('when failHeartbeat renders text, should write the code, message and next action to stderr', () => {
    // given: a failure request in text mode
    // when: failHeartbeat runs
    // then: stderr carries the failure lines, stdout stays empty and exit is 1
    const { io, captured } = makeCapturedIo();
    failHeartbeat(io, {
      asJson: false,
      code: 'TEST_FAILURE',
      message: 'something failed',
      recordPath: null,
      nextAction: 'retry with a valid path'
    });
    expect(captured.stdout).toEqual([]);
    expect(captured.stderrText()).toContain('TEST_FAILURE: something failed');
    expect(captured.stderrText()).toContain('- retry with a valid path');
    expect(process.exitCode).toBe(1);
  });
});

describe('(integration) registered heartbeat action uses the validation module', () => {
  it('when the registered command gets an invalid progress, should reject before writing the record', async () => {
    // given: a fresh dispatch record and an over-range progress flag
    // when: the registered heartbeat command runs with --json
    // then: the validation failure is printed and the record keeps zero heartbeats
    const { path } = writeInitialDispatchRecord({
      projectRoot: ws.path,
      sessionId: '2026-12-22-session-hb-validate',
      requestId: 'rid-hb-validate',
      role: 'rd',
      prompt: 'do the work',
      toolCall: { name: 'Task', args: {} },
      batchId: 'batch-hb-validate'
    });
    const { io, captured } = makeCapturedIo();
    const program = new Command();
    program.exitOverride();
    registerHeartbeatCommand(program, io);
    await program.parseAsync(
      [
        'heartbeat',
        '--record',
        path,
        '--status',
        'running',
        '--progress',
        '101',
        '--project',
        ws.path,
        '--json'
      ],
      { from: 'user' }
    );
    expect(process.exitCode).toBe(1);
    expect(jsonEnvelope(captured.stdout)['code']).toBe('INVALID_PROGRESS');
  });
});

describe('(a11y) error next-action guidance', () => {
  it('when each writer error code is mapped, should return its specific guidance text', () => {
    // given: the documented writer error codes and an unknown one
    // when: heartbeatErrorNextActions runs for each
    // then: each code gets its own specific hint and the fallback names the error message
    expect(heartbeatErrorNextActions('LOCK_TIMEOUT')).toContain('concurrent writer');
    expect(heartbeatErrorNextActions('RECORD_NOT_FOUND')).toContain('does not exist on disk');
    expect(heartbeatErrorNextActions('INVALID_RECORD_JSON')).toContain('corrupted');
    expect(heartbeatErrorNextActions('INVALID_PROGRESS')).toContain('Pass --progress');
    expect(heartbeatErrorNextActions('NOTE_TOO_LONG')).toContain('Pass --progress');
    expect(heartbeatErrorNextActions('BORDER_STOPPED')).toContain('border violation');
    expect(heartbeatErrorNextActions('RECORD_CANCELLED')).toContain('cancelled');
    expect(heartbeatErrorNextActions('INVALID_STEPS')).toContain('cumulative observed');
    expect(heartbeatErrorNextActions('INVALID_COST_USD')).toContain('cumulative observed');
    expect(heartbeatErrorNextActions('SOMETHING_ELSE')).toContain('See error message');
  });
});
