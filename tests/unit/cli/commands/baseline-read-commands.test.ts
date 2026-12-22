// tests/unit/cli/commands/baseline-read-commands.test.ts
//
// `peaks baseline list` / `show` / `diff` through their registered Commander
// commands: the missing-baseline refusals, row projection, row lookup, diff
// summary and the default-project (cwd) path.
//
// Dimensions covered: behavior, render, integration, a11y.

import { Command } from 'commander';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import {
  registerBaselineDiffCommand,
  registerBaselineListCommand,
  registerBaselineShowCommand
} from '../../../../src/cli/commands/baseline-read-commands.js';
import { writeBaselineFile } from '../../../../src/services/capability-baseline/store.js';
import type {
  CapabilityBaselineFile,
  CapabilityBaselineRow,
  JourneyId
} from '../../../../src/services/capability-baseline/types.js';

declareDimensions('tests/unit/cli/commands/baseline-read-commands.test.ts', [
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
  data: Record<string, unknown>;
  warnings: string[];
  nextActions: string[];
};

let ws: string;
let savedExitCode: string | number | null | undefined;

function makeRow(
  journeyId: JourneyId,
  intent: string,
  invariants: readonly string[]
): CapabilityBaselineRow {
  return {
    journeyId,
    intent,
    observable: { inputs: [], outputs: [], errors: [] },
    invariants,
    forbiddenChanges: ['no forbidden change'],
    sourceFiles: ['src/index.ts']
  };
}

function validBaseline(): CapabilityBaselineFile {
  return {
    schemaVersion: '2026-08-03',
    version: 'v7',
    signedBy: 'SquabbyZ',
    signedAt: '2026-02-03T04:05:06.000Z',
    rows: [makeRow('J01', 'first intent', ['a', 'b']), makeRow('J02', 'second intent', ['c'])]
  };
}

async function runBaselineRead(
  verb: 'list' | 'show' | 'diff',
  args: readonly string[],
  omitProject = false
): Promise<{ captured: CapturedIo; exitCode: number; envelope: Envelope }> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  const baseline = new Command('baseline');
  registerBaselineListCommand(baseline, io);
  registerBaselineShowCommand(baseline, io);
  registerBaselineDiffCommand(baseline, io);
  if (omitProject) {
    const command = baseline.commands.find((entry) => entry.name() === verb);
    command?.setOptionValueWithSource('project', undefined, 'cli');
  }
  await baseline.parseAsync([verb, ...args], { from: 'user' });
  const exitCode = typeof process.exitCode === 'number' ? process.exitCode : 0;
  const envelope = JSON.parse(captured.text()) as Envelope;
  return { captured, exitCode, envelope };
}

beforeEach(() => {
  ws = mkdtempSync(join(tmpdir(), 'peaks-baseline-read-'));
  savedExitCode = process.exitCode;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  rmSync(ws, { recursive: true, force: true });
});

describe('(behavior) baseline read refusals', () => {
  it('when the baseline file is missing, list should fail BASELINE_NOT_FOUND and exit 1', async () => {
    // given: a project root with no frozen baseline
    // when: baseline list runs against it
    // then: the refusal names BASELINE_NOT_FOUND and sets exit code 1
    const run = await runBaselineRead('list', ['--project', join(ws, 'missing'), '--json']);

    expect(run.exitCode).toBe(1);
    expect(run.envelope).toMatchObject({
      ok: false,
      command: 'baseline',
      code: 'BASELINE_NOT_FOUND',
      data: {},
      warnings: [],
      nextActions: []
    });
  });

  it('when the baseline file is missing, show should fail BASELINE_NOT_FOUND', async () => {
    // given: a project root with no frozen baseline
    // when: baseline show looks for a journey row
    // then: runShow reports the store refusal instead of a row
    const run = await runBaselineRead('show', ['J01', '--project', join(ws, 'missing'), '--json']);

    expect(run.exitCode).toBe(1);
    expect(run.envelope).toMatchObject({ ok: false, code: 'BASELINE_NOT_FOUND' });
  });

  it('when the baseline file is missing, diff should fail BASELINE_NOT_FOUND', async () => {
    // given: a project root with no frozen baseline
    // when: baseline diff computes the summary
    // then: runDiff reports the store refusal
    const run = await runBaselineRead('diff', ['--project', join(ws, 'missing'), '--json']);

    expect(run.exitCode).toBe(1);
    expect(run.envelope).toMatchObject({ ok: false, code: 'BASELINE_NOT_FOUND' });
  });

  it('when the journey id is absent, show should fail BASELINE_ROW_SHAPE_INVALID', async () => {
    // given: a frozen baseline that contains only J01 and J02
    // when: baseline show asks for J99
    // then: the refusal names the missing row and exits 1
    writeBaselineFile({ projectRoot: ws, file: validBaseline() });
    const run = await runBaselineRead('show', ['J99', '--project', ws, '--json']);

    expect(run.exitCode).toBe(1);
    expect(run.envelope).toMatchObject({
      ok: false,
      command: 'baseline',
      code: 'BASELINE_ROW_SHAPE_INVALID',
      message: 'row J99 not found',
      data: {}
    });
  });
});

describe('(render) baseline read projections', () => {
  it('when list reads a valid baseline, should project each row with its invariant count', async () => {
    // given: a frozen baseline with two journey rows
    // when: baseline list runs with --json
    // then: the envelope carries version, signedAt and the projected rows
    writeBaselineFile({ projectRoot: ws, file: validBaseline() });
    const run = await runBaselineRead('list', ['--project', ws, '--json']);

    expect(run.exitCode).toBe(0);
    expect(run.envelope).toEqual({
      ok: true,
      command: 'baseline.list',
      data: {
        version: 'v7',
        signedAt: '2026-02-03T04:05:06.000Z',
        rows: [
          { journeyId: 'J01', intent: 'first intent', invariantCount: 2 },
          { journeyId: 'J02', intent: 'second intent', invariantCount: 1 }
        ]
      },
      warnings: [],
      nextActions: []
    });
  });

  it('when show reads an existing row, should return the full journey row', async () => {
    // given: a frozen baseline with J01
    // when: baseline show asks for J01
    // then: the envelope data equals the stored row
    const file = validBaseline();
    writeBaselineFile({ projectRoot: ws, file });
    const run = await runBaselineRead('show', ['J01', '--project', ws, '--json']);

    expect(run.exitCode).toBe(0);
    expect(run.envelope.ok).toBe(true);
    expect(run.envelope.command).toBe('baseline.show');
    expect(run.envelope.data).toEqual(file.rows[0]);
  });

  it('when diff reads a valid baseline, should report version, signedAt and row count', async () => {
    // given: a frozen baseline with two rows
    // when: baseline diff runs with --json
    // then: the envelope carries the summary fields
    writeBaselineFile({ projectRoot: ws, file: validBaseline() });
    const run = await runBaselineRead('diff', ['--project', ws, '--json']);

    expect(run.exitCode).toBe(0);
    expect(run.envelope).toEqual({
      ok: true,
      command: 'baseline.diff',
      data: { version: 'v7', signedAt: '2026-02-03T04:05:06.000Z', rowsCount: 2 },
      warnings: [],
      nextActions: []
    });
  });
});

describe('(integration) baseline reads default to the cwd project root', () => {
  it('when --project is omitted, list, show and diff should read relative to cwd', async () => {
    // given: the temp workspace is the cwd and holds a frozen baseline
    // when: all three read verbs run without --project
    // then: each succeeds and reports the defaulted root's contents
    writeBaselineFile({ projectRoot: ws, file: validBaseline() });
    const previous = process.cwd();
    process.chdir(ws);
    try {
      const list = await runBaselineRead('list', ['--json'], true);
      const show = await runBaselineRead('show', ['J01', '--json'], true);
      const diff = await runBaselineRead('diff', ['--json'], true);

      expect(list.exitCode).toBe(0);
      expect(list.envelope.command).toBe('baseline.list');
      expect(show.exitCode).toBe(0);
      expect(show.envelope.command).toBe('baseline.show');
      expect(diff.exitCode).toBe(0);
      expect(diff.envelope.command).toBe('baseline.diff');
    } finally {
      process.chdir(previous);
    }
  });
});

describe('(a11y) baseline read refusal text', () => {
  it('when the baseline is missing, should report a readable message and exit 1', async () => {
    // given: a project root with no baseline file
    // when: baseline list runs
    // then: the message says where the baseline was expected to be
    const missingRoot = join(ws, 'nowhere');
    const run = await runBaselineRead('list', ['--project', missingRoot, '--json']);

    expect(run.exitCode).toBe(1);
    expect(run.envelope.message).toBe(
      `baseline missing at ${join(missingRoot, 'openspec', 'baselines', 'current', 'capability-baseline.json')}`
    );
  });
});
