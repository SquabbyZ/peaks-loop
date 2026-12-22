// tests/unit/cli/commands/shared-read-runners.test.ts
//
// `peaks sub-agent shared-read` (`runSharedRead`): missing-batch refusal,
// successful channel reads through the real package, since/key forwarding and
// filtering, option defaults (project, request id, session), coded vs default
// error mapping, JSON/text envelopes and command registration.
//
// Dimensions covered: behavior, render, integration, a11y.

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, withEnv, type CapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';

const control = vi.hoisted(() => ({
  calls: [] as Array<Record<string, unknown>>,
  throwMessage: null as string | null,
  throwCode: null as string | null
}));

vi.mock('peaks-loop-shared-channel', async (importOriginal) => {
  const actual = await importOriginal<typeof import('peaks-loop-shared-channel')>();
  return {
    ...actual,
    readSharedChannel: (opts: Parameters<typeof actual.readSharedChannel>[0]) => {
      control.calls.push({ ...opts });
      if (control.throwMessage !== null) {
        const error = new Error(control.throwMessage) as Error & { code?: string };
        if (control.throwCode !== null) error.code = control.throwCode;
        throw error;
      }
      return actual.readSharedChannel(opts);
    }
  };
});

import { registerSharedReadCommand } from '../../../../src/cli/commands/share-commands.js';
import { runSharedRead } from '../../../../src/cli/commands/shared-read-runners.js';
import type { SharedReadOptions } from '../../../../src/cli/commands/sub-agent-shared.js';
import { writeSharedEntry } from 'peaks-loop-shared-channel';

declareDimensions('tests/unit/cli/commands/shared-read-runners.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

type Envelope = {
  ok: boolean;
  command?: string;
  code?: string;
  message?: string;
  data?: Record<string, unknown>;
  warnings?: string[];
  nextActions?: string[];
};

let ws: TmpWorkspace;
let savedExitCode: typeof process.exitCode;

const GENERIC_HINT =
  'See error message; check that --batch matches the dispatch envelope (typo / wrong batch will return an empty channel, not an error).';
const BATCH_HINT =
  'Pass --batch <batchId> exactly as returned by the `peaks sub-agent dispatch` envelope.';
const READ_HINT =
  'Shared channel is dispatcher-mediated; do not attempt to read sibling dispatch records directly.';

function seedEntry(
  opts: {
    key?: string;
    value?: Record<string, unknown>;
    rid?: string;
    batchId?: string;
    sid?: string;
  } = {}
): void {
  const result = writeSharedEntry({
    projectRoot: ws.path,
    sid: opts.sid ?? 'sid-1',
    rid: opts.rid ?? 'rid-1',
    batchId: opts.batchId ?? 'batch-1',
    key: opts.key ?? 'rd.status',
    from: 'rd',
    value: opts.value ?? { state: 'done' }
  });
  expect(result.ok).toBe(true);
}

function baseOptions(overrides: Partial<SharedReadOptions> = {}): SharedReadOptions {
  return {
    project: ws.path,
    sessionId: 'sid-1',
    requestId: 'rid-1',
    batch: 'batch-1',
    ...overrides
  };
}

function invoke(options: SharedReadOptions): {
  captured: CapturedIo;
  exitCode: number;
} {
  const { io, captured } = makeCapturedIo();
  process.exitCode = 0;
  runSharedRead(options, io);
  return {
    captured,
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

function parseEnvelope(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

beforeEach(() => {
  ws = useTmpWorkspace('peaks-shared-read-');
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.calls.length = 0;
  control.throwMessage = null;
  control.throwCode = null;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  cleanupTmpWorkspace();
});

describe('(behavior) shared-read validation and option forwarding', () => {
  it('when batch is missing, should refuse with MISSING_BATCH and exit 1', () => {
    // given: options with no batch id and JSON disabled
    // when: runSharedRead is invoked
    // then: MISSING_BATCH is printed with the retry action and exit is 1
    const { captured, exitCode } = invoke({ project: ws.path, json: true });
    expect(exitCode).toBe(1);
    const envelope = parseEnvelope(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'sub-agent.shared-read',
      code: 'MISSING_BATCH',
      message: '--batch is required',
      data: { ok: false },
      nextActions: ['Re-run with --batch <batchId>.']
    });
    expect(control.calls).toEqual([]);
  });

  it('when batch is present, should forward explicit project, session, rid and batch', () => {
    // given: a seeded channel entry and explicit identity options
    // when: runSharedRead runs as JSON
    // then: the entry is returned in the envelope and since/key are omitted
    seedEntry();
    const { captured, exitCode } = invoke(baseOptions({ json: true }));
    expect(exitCode).toBe(0);
    const envelope = parseEnvelope(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('sub-agent.shared-read');
    expect(envelope.data).toMatchObject({
      envelopeVersion: '2.1.0',
      ok: true,
      batchId: 'batch-1',
      totalEntries: 1
    });
    expect(Object.keys(envelope.data?.['entries'] as Record<string, unknown>)).toEqual([
      'rd.status'
    ]);
    expect(typeof envelope.data?.['channelSize']).toBe('number');
    expect(typeof envelope.data?.['updatedAt']).toBe('string');
    expect(envelope.warnings).toEqual([]);
    expect(envelope.nextActions).toEqual([READ_HINT]);
    expect(control.calls[0]).toEqual({
      projectRoot: ws.path,
      sid: 'sid-1',
      rid: 'rid-1',
      batchId: 'batch-1'
    });
  });

  it('when project and request id are omitted, should fall back to cwd and unknown-rid', () => {
    // given: options with only batch and json, no env session id and no binding
    // when: runSharedRead runs
    // then: the project defaults to cwd, rid to unknown-rid and session to unknown-sid
    withEnv('PEAKS_SESSION_ID', undefined);
    control.calls.length = 0;
    const { captured, exitCode } = invoke({ batch: 'batch-1', json: true });
    expect(exitCode).toBe(0);
    expect(control.calls[0]).toMatchObject({
      projectRoot: ws.path,
      sid: 'unknown-sid',
      rid: 'unknown-rid',
      batchId: 'batch-1'
    });
    expect(parseEnvelope(captured).ok).toBe(true);
  });
});

describe('(render) shared-read output formats', () => {
  it('when JSON is omitted, should print the payload and next action to stdout', () => {
    // given: a seeded channel entry and no JSON flag
    // when: runSharedRead runs
    // then: stdout carries the data payload followed by the next action line
    seedEntry();
    const { captured, exitCode } = invoke(baseOptions());
    expect(exitCode).toBe(0);
    const payload = JSON.parse(captured.stdout[0] ?? '{}') as Record<string, unknown>;
    expect(payload['batchId']).toBe('batch-1');
    expect(payload['totalEntries']).toBe(1);
    expect(captured.text()).toContain(`next: ${READ_HINT}`);
    expect(captured.stderrText()).toBe('');
  });

  it('when a coded error is caught with JSON disabled, should print the failure to stderr', () => {
    // given: a readSharedChannel throwing a coded error and no JSON flag
    // when: runSharedRead runs
    // then: stdout stays empty and stderr carries the code, message and hint
    control.throwMessage = 'bad batch spelling';
    control.throwCode = 'INVALID_BATCH_ID';
    const { captured, exitCode } = invoke(baseOptions());
    expect(exitCode).toBe(1);
    expect(captured.stdout).toEqual([]);
    expect(captured.stderrText()).toContain('INVALID_BATCH_ID: bad batch spelling');
    expect(captured.stderrText()).toContain(`- ${BATCH_HINT}`);
  });
});

describe('(integration) channel reading and error mapping', () => {
  it('when since and key filters are passed, should forward them and filter entries', () => {
    // given: two seeded entries under different key prefixes
    // when: runSharedRead runs with a past since and a qa key pattern
    // then: only the qa entry is returned and both filters were forwarded
    seedEntry({ key: 'rd.status' });
    seedEntry({ key: 'qa.status' });
    const { captured, exitCode } = invoke(
      baseOptions({
        since: '1970-01-01T00:00:00.000Z',
        key: 'qa.*',
        json: true
      })
    );
    expect(exitCode).toBe(0);
    const envelope = parseEnvelope(captured);
    expect(envelope.data?.['totalEntries']).toBe(1);
    expect(Object.keys(envelope.data?.['entries'] as Record<string, unknown>)).toEqual([
      'qa.status'
    ]);
    expect(control.calls[0]).toMatchObject({
      since: '1970-01-01T00:00:00.000Z',
      keyPattern: 'qa.*'
    });
  });

  it('when the real channel rejects an invalid batch id, should map to SHARED_READ_ERROR', () => {
    // given: a batch id containing whitespace that the real package refuses
    // when: runSharedRead runs as JSON
    // then: the uncoded error maps to SHARED_READ_ERROR with the generic hint
    const { captured, exitCode } = invoke(baseOptions({ batch: 'bad batch', json: true }));
    expect(exitCode).toBe(1);
    const envelope = parseEnvelope(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'sub-agent.shared-read',
      code: 'SHARED_READ_ERROR',
      data: { ok: false, batchId: 'bad batch' },
      nextActions: [GENERIC_HINT]
    });
    expect(envelope.message).toContain('batchId must match');
  });

  it('when readSharedChannel throws a coded error, should preserve that code and hint', () => {
    // given: readSharedChannel throwing an error carrying INVALID_BATCH_ID
    // when: runSharedRead runs as JSON
    // then: the envelope keeps the code and uses the batch-specific hint
    control.throwMessage = 'invalid batch';
    control.throwCode = 'INVALID_BATCH_ID';
    const { captured, exitCode } = invoke(baseOptions({ json: true }));
    expect(exitCode).toBe(1);
    const envelope = parseEnvelope(captured);
    expect(envelope).toMatchObject({
      ok: false,
      code: 'INVALID_BATCH_ID',
      message: 'invalid batch',
      data: { ok: false, batchId: 'batch-1' },
      nextActions: [BATCH_HINT]
    });
  });

  it('when the command is registered, should run shared-read through commander', async () => {
    // given: a registered sub-agent shared-read command and a seeded entry
    // when: commander parses the command with batch, session and project flags
    // then: the ok envelope carries the entry and options are forwarded
    seedEntry();
    const { io, captured } = makeCapturedIo();
    const program = new Command();
    program.exitOverride();
    const parent = program.command('sub-agent');
    registerSharedReadCommand(parent, io);
    process.exitCode = 0;
    await program.parseAsync(
      [
        'sub-agent',
        'shared-read',
        '--batch',
        'batch-1',
        '--session-id',
        'sid-1',
        '--request-id',
        'rid-1',
        '--project',
        ws.path,
        '--json'
      ],
      { from: 'user' }
    );
    expect(process.exitCode).toBe(0);
    const envelope = parseEnvelope(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.data?.['totalEntries']).toBe(1);
    expect(control.calls[0]?.sid).toBe('sid-1');
  });
});

describe('(a11y) human-facing shared-read refusals', () => {
  it('when batch is missing without JSON, should print MISSING_BATCH to stderr', () => {
    // given: options with no batch id and no JSON flag
    // when: runSharedRead is invoked
    // then: stdout stays empty and stderr prints the refusal and retry action
    const { captured, exitCode } = invoke({ project: ws.path });
    expect(exitCode).toBe(1);
    expect(captured.stdout).toEqual([]);
    expect(captured.stderrText()).toContain('MISSING_BATCH: --batch is required');
    expect(captured.stderrText()).toContain('- Re-run with --batch <batchId>.');
  });

  it('when a read fails without JSON, should print the failure line with its hint', () => {
    // given: readSharedChannel throwing a plain error and no JSON flag
    // when: runSharedRead is invoked with a valid batch
    // then: stderr names SHARED_READ_ERROR and the generic hint
    control.throwMessage = 'channel read exploded';
    const { captured, exitCode } = invoke(baseOptions());
    expect(exitCode).toBe(1);
    expect(captured.stdout).toEqual([]);
    expect(captured.stderrText()).toContain('SHARED_READ_ERROR: channel read exploded');
    expect(captured.stderrText()).toContain(`- ${GENERIC_HINT}`);
  });
});
