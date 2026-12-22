// tests/unit/cli/commands/log-commands.test.ts
//
// CLI layer of `peaks log tail` and `peaks log ls`: option parsing and line
// sanitisation, service call composition, JSON/text rendering, batch match
// fallback, the log directory listing and the named tail-failure envelope.
//
// Dimensions covered: render, behavior, integration, a11y.

import { Command } from 'commander';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';

declareDimensions('tests/unit/cli/commands/log-commands.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

const control = vi.hoisted(() => ({
  tailResult: {
    file: null,
    entries: [] as Array<Record<string, unknown>>,
    total: 0
  } as {
    file: string | null;
    entries: Array<Record<string, unknown>>;
    total: number;
    batchMatches?: number;
  },
  tailError: null as unknown,
  tailCalls: [] as Array<Record<string, unknown>>,
  lsFiles: [] as string[],
  lsCalls: 0
}));

vi.mock('../../../../src/services/log/log-commands-service.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/log/log-commands-service.js')>();
  return {
    ...actual,
    tailLog: (options: Record<string, unknown>) => {
      control.tailCalls.push(options);
      if (control.tailError !== null) throw control.tailError;
      return control.tailResult;
    },
    listLogFiles: () => {
      control.lsCalls += 1;
      return control.lsFiles;
    }
  };
});

import { registerLogCommands } from '../../../../src/cli/commands/log-commands.js';

const ENTRY = { ts: '2026-12-22T00:00:00.000Z', level: 'info', command: 'log.tail', msg: 'hi' };
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.tailResult = { file: '/logs/today.log', entries: [ENTRY], total: 1 };
  control.tailError = null;
  control.tailCalls.length = 0;
  control.lsFiles = [];
  control.lsCalls = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
});

async function runLog(args: readonly string[]): Promise<CapturedIo> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  const program = new Command('peaks');
  registerLogCommands(program, io);
  await program.parseAsync(['log', ...args], { from: 'user' });
  return captured;
}

function envelopeOf(captured: CapturedIo): Record<string, unknown> {
  return JSON.parse(captured.text()) as Record<string, unknown>;
}

describe('(render) tail envelopes and log listing output', () => {
  it('when tail runs with --json and no options, should emit a fifty-line envelope', async () => {
    // given: a service result with one log entry and no batch filter
    // when: peaks log tail --json runs
    // then: the envelope reports fifty requested lines and omits the batch fields
    const captured = await runLog(['tail', '--json']);
    expect(control.tailCalls[0]).toEqual({ lines: 50 });
    const envelope = envelopeOf(captured);
    expect(envelope).toMatchObject({
      ok: true,
      command: 'log.tail',
      data: { file: '/logs/today.log', total: 1, lines: 50, entries: [ENTRY] }
    });
    const data = envelope.data as Record<string, unknown>;
    expect(data).not.toHaveProperty('batch');
    expect(data).not.toHaveProperty('batchMatches');
    expect(process.exitCode).toBe(0);
  });

  it('when a batch filter matches nothing, should report zero batch matches', async () => {
    // given: a non-empty log with no batchMatches count from the service
    // when: log tail runs with --batch and --json
    // then: the envelope includes the batch id and defaults batchMatches to zero
    control.tailResult = { file: '/logs/today.log', entries: [], total: 4 };
    const captured = await runLog(['tail', '--batch', 'missing', '--json']);
    const data = envelopeOf(captured).data as Record<string, unknown>;
    expect(data.batch).toBe('missing');
    expect(data.batchMatches).toBe(0);
    expect(data.entries).toEqual([]);
  });

  it('when log ls runs with and without --json, should report the directory and files', async () => {
    // given: two log files reported by the service
    // when: log ls runs in JSON mode and then text mode
    // then: both outputs carry the home log directory, count and files
    control.lsFiles = ['peaks-loop-2026-12-22.log', 'peaks-loop-2026-12-21.log'];
    const jsonRun = await runLog(['ls', '--json']);
    const envelope = envelopeOf(jsonRun);
    const logDir = join(homedir(), '.peaks', 'logs');
    expect(envelope).toMatchObject({
      ok: true,
      command: 'log.ls',
      data: { logDir, total: 2, files: control.lsFiles }
    });
    const textRun = await runLog(['ls']);
    const data = JSON.parse(textRun.text()) as Record<string, unknown>;
    expect(data).toEqual({
      logDir,
      total: 2,
      files: ['peaks-loop-2026-12-22.log', 'peaks-loop-2026-12-21.log']
    });
    expect(control.lsCalls).toBe(2);
  });
});

describe('(behavior) line count sanitisation and option forwarding', () => {
  it('when --lines is non-finite, zero or negative, should fall back to fifty', async () => {
    // given: invalid --lines values that parse to NaN, zero or a negative number
    // when: log tail runs with each value
    // then: every call asks the service for fifty lines
    for (const value of ['abc', '0', '-4']) {
      await runLog(['tail', '--lines', value, '--json']);
    }
    expect(control.tailCalls.map((call) => call.lines)).toEqual([50, 50, 50]);
  });

  it('when fractional lines, date and batch are passed, should floor lines and forward filters', async () => {
    // given: a result with three batch matches
    // when: log tail runs in text mode with 12.9 lines, a date and a batch id
    // then: the service receives 12 lines with both filters and the output is the data JSON
    control.tailResult = {
      file: '/logs/2026-01-02.log',
      entries: [ENTRY],
      total: 9,
      batchMatches: 3
    };
    const captured = await runLog([
      'tail',
      '--lines',
      '12.9',
      '--date',
      '2026-01-02',
      '--batch',
      'b1'
    ]);
    expect(control.tailCalls[0]).toEqual({
      lines: 12,
      dateOverride: '2026-01-02',
      batchId: 'b1'
    });
    expect(captured.stderrText()).toBe('');
    const data = JSON.parse(captured.text()) as Record<string, unknown>;
    expect(data).toMatchObject({
      file: '/logs/2026-01-02.log',
      lines: 12,
      batch: 'b1',
      batchMatches: 3,
      entries: [ENTRY]
    });
  });
});

describe('(integration) registered subcommands dispatch to the service', () => {
  it('when tail and ls actions fire, should call the corresponding service exactly once', async () => {
    // given: fresh captured IO and mocked service functions
    // when: log tail and log ls each run once
    // then: tailLog and listLogFiles are each invoked once with the expected options
    await runLog(['tail', '--date', '2026-12-22', '--json']);
    await runLog(['ls', '--json']);
    expect(control.tailCalls).toHaveLength(1);
    expect(control.tailCalls[0]).toEqual({ lines: 50, dateOverride: '2026-12-22' });
    expect(control.lsCalls).toBe(1);
  });
});

describe('(a11y) tail failure envelope and exit code', () => {
  it('when the log read throws, should emit LOG_TAIL_FAILED in JSON and text modes', async () => {
    // given: a service that throws an Error while reading the log
    // when: log tail runs once with --json and once without it
    // then: JSON prints the failed envelope, text prints stderr, and both exit one
    control.tailError = new Error('disk boom');
    const jsonRun = await runLog(['tail', '--json']);
    const envelope = envelopeOf(jsonRun);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'log.tail',
      code: 'LOG_TAIL_FAILED',
      message: 'disk boom',
      data: {}
    });
    expect(envelope.nextActions).toEqual(['Check `peaks log ls` to see available log files']);
    expect(process.exitCode).toBe(1);

    const textRun = await runLog(['tail']);
    expect(textRun.stdout).toEqual([]);
    expect(textRun.stderrText()).toContain('LOG_TAIL_FAILED: disk boom');
    expect(textRun.stderrText()).toContain('- Check `peaks log ls` to see available log files');
    expect(process.exitCode).toBe(1);
  });
});
