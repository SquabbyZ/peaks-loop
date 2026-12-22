// tests/unit/cli/commands/heartbeat-commands.test.ts
//
// `peaks sub-agent heartbeat`: command registration + action wiring plus the
// exported graph-node projections `heartbeat` and `markLost`, including every
// default/fallback and the consumed/terminal mark-lost refusal.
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
  heartbeat,
  markLost,
  registerHeartbeatCommand
} from '../../../../src/cli/commands/heartbeat-commands.js';
import { writeInitialDispatchRecord } from '../../../../src/services/dispatch/dispatch-record-writer.js';

declareDimensions('tests/unit/cli/commands/heartbeat-commands.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-heartbeat-cmd-');
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  cleanupTmpWorkspace();
});

describe('Scenario: behavior — heartbeat projection', () => {
  it('when all optional inputs are absent, should default to the dispatched projection with null ids', () => {
    // given: no status, timestamps or node identifiers
    // when: heartbeat projects the node
    // then: status is running, ids are null and lastHeartbeat is a fresh ISO timestamp
    const result = heartbeat({});
    expect(result.status).toBe('running');
    expect(result.graphNodeId).toBeNull();
    expect(result.dispatchRef).toBeNull();
    expect(Number.isNaN(Date.parse(String(result.lastHeartbeat)))).toBe(false);
  });

  it('when explicit ids and lastHeartbeat are supplied, should keep them verbatim', () => {
    // given: a dispatched status with lastHeartbeat, graphNodeId and dispatchRef
    // when: heartbeat projects the node
    // then: the explicit values are returned unchanged
    const result = heartbeat({
      status: 'dispatched',
      lastHeartbeat: '2026-12-22T10:00:00.000Z',
      now: '2026-12-22T11:00:00.000Z',
      graphNodeId: 'node-1',
      dispatchRef: 'dispatch/one.json'
    });
    expect(result).toEqual({
      status: 'running',
      lastHeartbeat: '2026-12-22T10:00:00.000Z',
      graphNodeId: 'node-1',
      dispatchRef: 'dispatch/one.json'
    });
  });

  it('when only now is supplied with a non-dispatched status, should use now as lastHeartbeat', () => {
    // given: a running status and only the now clock
    // when: heartbeat projects the node
    // then: lastHeartbeat equals now while ids stay null
    const result = heartbeat({
      status: 'running',
      now: '2026-12-22T11:30:00.000Z'
    });
    expect(result).toEqual({
      status: 'running',
      lastHeartbeat: '2026-12-22T11:30:00.000Z',
      graphNodeId: null,
      dispatchRef: null
    });
  });
});

describe('Scenario: behavior — markLost projection', () => {
  it('when reason and identifiers are omitted, should default reason to unknown', () => {
    // given: no reason or identifiers
    // when: markLost projects the node
    // then: status is lost with an unknown terminalReason and null ids
    expect(markLost({})).toEqual({
      status: 'lost',
      terminalReason: 'unknown',
      graphNodeId: null,
      dispatchRef: null
    });
  });

  it('when reason and identifiers are supplied, should carry them into the lost projection', () => {
    // given: a running node with a crash reason and identifiers
    // when: markLost projects the node
    // then: the reason and ids are preserved
    expect(
      markLost({
        status: 'running',
        reason: 'sub-agent-crashed',
        graphNodeId: 'node-9',
        dispatchRef: 'dispatch/nine.json'
      })
    ).toEqual({
      status: 'lost',
      terminalReason: 'sub-agent-crashed',
      graphNodeId: 'node-9',
      dispatchRef: 'dispatch/nine.json'
    });
  });

  it('when the node is consumed-by-parent, should throw PEAKS_NODE_TRANSITION_INVALID', () => {
    // given: a node already consumed by its parent
    // when: markLost is called
    // then: it throws an error carrying the transition code
    expect(() => markLost({ status: 'consumed-by-parent' })).toThrow(
      'PEAKS_NODE_TRANSITION_INVALID: cannot mark-lost a consumed/terminal node'
    );
    try {
      markLost({ status: 'consumed-by-parent' });
    } catch (error) {
      expect((error as Error & { code?: string }).code).toBe('PEAKS_NODE_TRANSITION_INVALID');
    }
  });

  it('when the node is terminalized, should also throw PEAKS_NODE_TRANSITION_INVALID', () => {
    // given: a terminalized node
    // when: markLost is called
    // then: it throws the same transition error code
    expect(() => markLost({ status: 'terminalized' })).toThrow(/cannot mark-lost/);
  });
});

describe('Scenario: integration — registered command action', () => {
  it('when a valid dispatch record is heartbeated, should append the beat and print the success envelope', async () => {
    // given: a fresh dispatch record in the temp workspace
    // when: the registered heartbeat command runs with --json
    // then: the envelope reports one heartbeat and the running status
    const { path } = writeInitialDispatchRecord({
      projectRoot: ws.path,
      sessionId: '2026-12-22-session-heartbeat',
      requestId: 'rid-heartbeat',
      role: 'rd',
      prompt: 'do the work',
      toolCall: { name: 'Task', args: {} },
      batchId: 'batch-heartbeat'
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
        '50',
        '--stage',
        'planning',
        '--steps',
        '3',
        '--cost-usd',
        '0.25',
        '--project',
        ws.path,
        '--json'
      ],
      { from: 'user' }
    );
    const envelope = JSON.parse(captured.stdout.join('\n')) as {
      ok: boolean;
      command: string;
      data: { heartbeatCount: number; status: string; truncated: boolean; leaseHint: null };
      nextActions: string[];
    };
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('sub-agent.heartbeat');
    expect(envelope.data).toMatchObject({
      heartbeatCount: 1,
      status: 'running',
      truncated: false,
      leaseHint: null
    });
    expect(envelope.nextActions).toEqual([
      'Continue business logic; heartbeat is fire-and-forget.'
    ]);
  });

  it('when the record path does not exist, should reject through the action with exit 1', async () => {
    // given: a missing dispatch record path
    // when: the registered heartbeat command runs with --json
    // then: the failure envelope is INVALID_RECORD_PATH and exit code is 1
    const { io, captured } = makeCapturedIo();
    const program = new Command();
    program.exitOverride();
    registerHeartbeatCommand(program, io);
    await program.parseAsync(
      [
        'heartbeat',
        '--record',
        `${ws.path}/missing-record.json`,
        '--status',
        'running',
        '--progress',
        '10',
        '--json'
      ],
      { from: 'user' }
    );
    expect(process.exitCode).toBe(1);
    const envelope = JSON.parse(captured.stdout.join('\n')) as {
      ok: boolean;
      code: string;
      data: { recordPath: string };
    };
    expect(envelope).toMatchObject({ ok: false, code: 'INVALID_RECORD_PATH' });
    expect(envelope.data.recordPath).toContain('missing-record.json');
  });
});

describe('Scenario: render — registration surface', () => {
  it('when the command is registered, should expose required and optional heartbeat options', () => {
    // given: an empty commander program
    // when: registerHeartbeatCommand runs
    // then: the heartbeat command carries record/status/progress required and optional flags
    const { io } = makeCapturedIo();
    const program = new Command();
    registerHeartbeatCommand(program, io);
    const command = program.commands.find((candidate) => candidate.name() === 'heartbeat');
    expect(command).toBeDefined();
    const longs = (command?.options ?? []).map((option) => option.long);
    expect(longs).toEqual(
      expect.arrayContaining([
        '--json',
        '--record',
        '--status',
        '--progress',
        '--note',
        '--stage',
        '--steps',
        '--cost-usd',
        '--project'
      ])
    );
    expect(command?.options.find((option) => option.long === '--record')?.mandatory).toBe(true);
  });
});

describe('Scenario: a11y — non-JSON failure rendering', () => {
  it('when the record path is missing without --json, should write the failure to stderr', async () => {
    // given: a missing dispatch record path and no --json option
    // when: the registered heartbeat command runs
    // then: stderr carries INVALID_RECORD_PATH and the exit code is 1
    const { io, captured } = makeCapturedIo();
    const program = new Command();
    program.exitOverride();
    registerHeartbeatCommand(program, io);
    await program.parseAsync(
      [
        'heartbeat',
        '--record',
        `${ws.path}/missing-record.json`,
        '--status',
        'running',
        '--progress',
        '10'
      ],
      { from: 'user' }
    );
    expect(process.exitCode).toBe(1);
    expect(captured.stdout).toEqual([]);
    expect(captured.stderr.join('\n')).toContain('INVALID_RECORD_PATH');
  });
});
