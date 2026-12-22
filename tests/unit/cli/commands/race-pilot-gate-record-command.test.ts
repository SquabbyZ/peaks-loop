// tests/unit/cli/commands/race-pilot-gate-record-command.test.ts
//
// `peaks race pilot-gate record`: the boolean flag parser, repeatable
// file/risk-surface flags, invalid-row refusal, evidence-write failure, and
// the registered Commander option surface.
//
// Dimensions covered: behavior, integration, render, a11y.

import { Command } from 'commander';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import { registerRacePilotGateRecordCommand } from '../../../../src/cli/commands/race-pilot-gate-record-command.js';

declareDimensions('tests/unit/cli/commands/race-pilot-gate-record-command.test.ts', [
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

type EvidenceFile = {
  tasks: Array<Record<string, unknown>>;
};

const roots: string[] = [];
let savedExitCode: string | number | null | undefined;

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-race-record-'));
  roots.push(root);
  return root;
}

function evidencePath(root: string): string {
  return join(root, '.peaks', 'race', 'pilot-gate.json');
}

function baseArgs(root: string): string[] {
  return [
    '--rid',
    'rid-1',
    '--session-id',
    'session-1',
    '--date',
    '2026-12-22',
    '--lane-chosen-by',
    'user-named',
    '--outcome',
    'landed',
    '--risk-surface-handling',
    'none',
    '--rolled-back',
    'false',
    '--ci-red',
    'false',
    '--missed-risk-surface',
    'false',
    '--project',
    root
  ];
}

function replaceArg(args: string[], flag: string, value: string): string[] {
  const at = args.indexOf(flag);
  if (at < 0 || at + 1 >= args.length) throw new Error(`missing flag ${flag}`);
  args[at + 1] = value;
  return args;
}

async function runRecord(
  args: readonly string[],
  json = true
): Promise<{ captured: CapturedIo; exitCode: number }> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  const race = program.command('race');
  registerRacePilotGateRecordCommand(race, io);
  await program.parseAsync(['race', 'pilot-gate', 'record', ...args, ...(json ? ['--json'] : [])], {
    from: 'user'
  });
  return {
    captured,
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

function parseJson(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

function readEvidence(root: string): EvidenceFile {
  return JSON.parse(readFileSync(evidencePath(root), 'utf8')) as EvidenceFile;
}

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

describe('(behavior) record validation and upsert', () => {
  it('when the required flags are valid, should write one evidence row and return the verdict', async () => {
    // given: a fresh project root and every required flag
    // when: pilot-gate record runs with --json
    // then: the envelope reports the rid and evidence path and the file holds the row
    const root = makeRoot();

    const { captured, exitCode } = await runRecord(baseArgs(root));

    expect(exitCode).toBe(0);
    const envelope = parseJson(captured);
    expect(envelope).toMatchObject({
      ok: true,
      command: 'race.pilot-gate.record',
      data: { rid: 'rid-1' },
      warnings: [],
      nextActions: []
    });
    expect(envelope.data?.['evidencePath']).toBe(evidencePath(root));
    expect(typeof envelope.data?.['verdict']).toBe('string');
    const evidence = readEvidence(root);
    expect(evidence.tasks).toHaveLength(1);
    expect(evidence.tasks[0]).toMatchObject({
      rid: 'rid-1',
      sessionId: 'session-1',
      filesChanged: [],
      riskSurfacesHit: [],
      rolledBack: false
    });
  });

  it('when repeatable flags and true booleans are supplied, should normalize and store them', async () => {
    // given: two --file values, a --risk-surface hit and every boolean true
    // when: pilot-gate record runs with --json
    // then: the row stores normalized files, numeric surfaces and true booleans
    const root = makeRoot();
    const args = [
      ...baseArgs(root),
      '--file',
      'src\\a.ts',
      '--file',
      'tests/b.test.ts',
      '--risk-surface',
      '2',
      '--risk-surface-handling',
      'refused',
      '--rolled-back',
      'true',
      '--ci-red',
      'true',
      '--missed-risk-surface',
      'true'
    ];

    const { exitCode } = await runRecord(args);

    expect(exitCode).toBe(0);
    const evidence = readEvidence(root);
    expect(evidence.tasks[0]).toMatchObject({
      filesChanged: ['src/a.ts', 'tests/b.test.ts'],
      riskSurfacesHit: [2],
      riskSurfaceHandling: 'refused',
      rolledBack: true,
      ciRed: true,
      missedRiskSurface: true
    });
  });

  it('when the rid is malformed, should refuse with PILOT_TASK_INVALID and write nothing', async () => {
    // given: a rid containing whitespace and punctuation outside the pattern
    // when: pilot-gate record runs with --json
    // then: the envelope names PILOT_TASK_INVALID and no evidence file exists
    const root = makeRoot();
    const args = replaceArg(baseArgs(root), '--rid', 'bad rid!');

    const { captured, exitCode } = await runRecord(args);

    expect(exitCode).toBe(1);
    expect(parseJson(captured)).toMatchObject({
      ok: false,
      command: 'race.pilot-gate.record',
      code: 'PILOT_TASK_INVALID',
      data: { rid: 'bad rid!' },
      nextActions: ['Fix the flag this message names; nothing was written']
    });
    expect(existsSync(evidencePath(root))).toBe(false);
  });

  it('when the existing evidence file is unreadable, should report PILOT_GATE_WRITE_FAILED', async () => {
    // given: a pilot-gate.json file containing broken JSON
    // when: pilot-gate record tries to upsert a valid row
    // then: the write refuses, exits 1 and leaves the file untouched
    const root = makeRoot();
    mkdirSync(join(root, '.peaks', 'race'), { recursive: true });
    writeFileSync(evidencePath(root), '{ not json', 'utf8');

    const { captured, exitCode } = await runRecord(baseArgs(root));

    expect(exitCode).toBe(1);
    expect(parseJson(captured)).toMatchObject({
      ok: false,
      command: 'race.pilot-gate.record',
      code: 'PILOT_GATE_WRITE_FAILED',
      data: { rid: 'rid-1' },
      nextActions: ['The evidence file was left as it was']
    });
    expect(readFileSync(evidencePath(root), 'utf8')).toBe('{ not json');
  });
});

describe('(a11y) boolean parsing and human output', () => {
  it('when a boolean flag is neither true nor false, should reject with the expected-value error', async () => {
    // given: a well-formed record whose --rolled-back value is "maybe"
    // when: Commander parses the record command
    // then: the custom parser throws naming the rejected value
    const root = makeRoot();
    const args = replaceArg(baseArgs(root), '--rolled-back', 'maybe');

    await expect(runRecord(args)).rejects.toThrow('expected true or false, got "maybe"');
  });

  it('when an invalid row prints without --json, should write the code and hint to stderr', async () => {
    // given: a malformed rid and human output mode
    // when: pilot-gate record runs without --json
    // then: stdout stays empty, stderr carries the code and exit code is 1
    const root = makeRoot();
    const args = replaceArg(baseArgs(root), '--rid', 'bad rid!');

    const { captured, exitCode } = await runRecord(args, false);

    expect(exitCode).toBe(1);
    expect(captured.text()).toBe('');
    expect(captured.stderrText()).toContain('PILOT_TASK_INVALID:');
    expect(captured.stderrText()).toContain('- Fix the flag this message names');
  });
});

describe('(render) human success output', () => {
  it('when a valid record runs without --json, should print the data JSON', async () => {
    // given: a fresh project and the required flags
    // when: pilot-gate record runs without --json
    // then: stdout is the pretty data object carrying the rid
    const root = makeRoot();

    const { captured, exitCode } = await runRecord(baseArgs(root), false);

    expect(exitCode).toBe(0);
    expect(captured.stderrText()).toBe('');
    expect(JSON.parse(captured.text()) as Record<string, unknown>).toMatchObject({
      rid: 'rid-1'
    });
    expect(captured.text()).toContain('\n');
  });

  it('when optional array options are omitted from direct action opts, should default them to empty arrays', () => {
    // given: the registered record command with file and riskSurface absent from opts
    // when: the action handler is invoked directly
    // then: the row is written with empty arrays and the ok envelope is printed
    const root = makeRoot();
    process.exitCode = 0;
    const { io, captured } = makeCapturedIo();
    const program = new Command();
    const race = program.command('race');
    registerRacePilotGateRecordCommand(race, io);
    const pilotGate = race.commands.find((c) => c.name() === 'pilot-gate');
    const record = pilotGate?.commands.find((c) => c.name() === 'record');
    if (record === undefined) throw new Error('record command was not registered');
    vi.spyOn(record, 'opts').mockReturnValue({
      rid: 'rid-1',
      sessionId: 'session-1',
      date: '2026-12-22',
      laneChosenBy: 'user-named',
      outcome: 'landed',
      riskSurfaceHandling: 'none',
      rolledBack: false,
      ciRed: false,
      missedRiskSurface: false,
      project: root,
      json: true
    });
    const handler = (record as unknown as { _actionHandler: (argv: string[]) => unknown })
      ._actionHandler;

    handler.call(record, []);

    expect(process.exitCode).toBe(0);
    expect(JSON.parse(captured.text()) as Record<string, unknown>).toMatchObject({
      ok: true,
      data: { rid: 'rid-1' }
    });
    expect(readEvidence(root).tasks[0]).toMatchObject({
      filesChanged: [],
      riskSurfacesHit: []
    });
  });
});
