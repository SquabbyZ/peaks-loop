// tests/unit/cli/commands/wave-plan-commands.test.ts
//
// `peaks sub-agent wave-plan` CLI: slices source selection (inline/file),
// input/shape validation failures, duplicate-id warnings, single and multi-wave
// plans, and JSON vs human output.
//
// Dimensions covered: behavior, integration, render, a11y.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';

import { registerWavePlanCommand } from '../../../../src/cli/commands/wave-plan-commands.js';

declareDimensions('tests/unit/cli/commands/wave-plan-commands.test.ts', [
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
  data: {
    ok?: boolean;
    waves: Array<{
      waveIndex: number;
      slices: string[];
      files: string[];
      deferred: Array<{ id: string; collidingFile: string; collidedWith: string; reason: string }>;
    }>;
    sliceCount?: number;
    waveCount?: number;
    duplicateIds?: string[];
    maxParallelism?: number;
  };
  warnings: string[];
  nextActions: string[];
};

const roots: string[] = [];
let savedExitCode: string | number | null | undefined;

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-wave-plan-'));
  roots.push(root);
  return root;
}

async function runWavePlan(args: readonly string[]): Promise<{
  stdout: string;
  stderr: string;
  exitCode: number;
}> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  const subAgent = program.command('sub-agent');
  registerWavePlanCommand(subAgent, io);
  const previousExitCode = process.exitCode;
  process.exitCode = 0;
  await program.parseAsync(['sub-agent', 'wave-plan', ...args], { from: 'user' });
  const exitCode = typeof process.exitCode === 'number' ? process.exitCode : 0;
  process.exitCode = previousExitCode;
  return { stdout: captured.text(), stderr: captured.stderrText(), exitCode };
}

function parseEnvelope(stdout: string): Envelope {
  return JSON.parse(stdout) as Envelope;
}

beforeEach(() => {
  savedExitCode = process.exitCode;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

describe('(behavior) input validation and plan semantics', () => {
  it('when no slice source is supplied, should fail with MISSING_INPUT', async () => {
    // given: no --slices or --slices-json flag
    // when: wave-plan runs with --json
    // then: a MISSING_INPUT envelope is emitted with empty waves
    const result = await runWavePlan(['--json']);
    expect(result.exitCode).toBe(1);
    expect(parseEnvelope(result.stdout)).toMatchObject({
      ok: false,
      command: 'sub-agent.wave-plan',
      code: 'MISSING_INPUT',
      data: { ok: false, waves: [] }
    });
  });

  it('when --slices-json is an empty string and no file is given, should treat input as missing', async () => {
    // given: an empty inline JSON value and no --slices option
    // when: wave-plan runs with --json
    // then: MISSING_INPUT is reported rather than a parse error
    const result = await runWavePlan(['--slices-json', '', '--json']);
    expect(result.exitCode).toBe(1);
    expect(parseEnvelope(result.stdout).code).toBe('MISSING_INPUT');
  });

  it('when --slices points to a missing file, should fail with INVALID_INPUT naming the path', async () => {
    // given: a path that does not exist
    // when: wave-plan runs with --slices <missing> --json
    // then: INVALID_INPUT explains the file could not be read
    const missing = join(makeRoot(), 'absent.json');
    const result = await runWavePlan(['--slices', missing, '--json']);
    expect(result.exitCode).toBe(1);
    const envelope = parseEnvelope(result.stdout);
    expect(envelope).toMatchObject({ ok: false, code: 'INVALID_INPUT' });
    expect(envelope.message).toContain(`cannot read --slices file ${missing}`);
  });

  it('when --slices-json is not valid JSON, should fail with INVALID_JSON', async () => {
    // given: malformed inline JSON
    // when: wave-plan runs with --slices-json --json
    // then: INVALID_JSON carries the parse error message
    const result = await runWavePlan(['--slices-json', '{not-json', '--json']);
    expect(result.exitCode).toBe(1);
    const envelope = parseEnvelope(result.stdout);
    expect(envelope).toMatchObject({ ok: false, code: 'INVALID_JSON' });
    expect(envelope.message).toContain('input is not valid JSON:');
  });

  it('when the parsed JSON is not an object, should fail with INVALID_SHAPE', async () => {
    // given: JSON values that are null, an array, a number and a string
    // when: wave-plan runs on each --slices-json value
    // then: every one is rejected as INVALID_SHAPE
    for (const raw of ['null', '[]', '42', '"text"']) {
      const result = await runWavePlan(['--slices-json', raw, '--json']);
      expect(result.exitCode).toBe(1);
      expect(parseEnvelope(result.stdout).code).toBe('INVALID_SHAPE');
    }
  });

  it('when slices is missing or not an array, should fail with INVALID_SHAPE', async () => {
    // given: objects whose slices field is absent or an object
    // when: wave-plan runs on each --slices-json value
    // then: both shapes are rejected as INVALID_SHAPE
    for (const raw of ['{}', '{"slices":{"a":1}}', '{"slices":"x"}']) {
      const result = await runWavePlan(['--slices-json', raw, '--json']);
      expect(result.exitCode).toBe(1);
      expect(parseEnvelope(result.stdout).code).toBe('INVALID_SHAPE');
    }
  });

  it('when a slice item is not an object, should fail with INVALID_SHAPE', async () => {
    // given: slices entries that are null, an array and a string
    // when: wave-plan runs on each --slices-json value
    // then: each entry is rejected as INVALID_SHAPE
    for (const raw of ['{"slices":[null]}', '{"slices":[[]]}', '{"slices":["s1"]}']) {
      const result = await runWavePlan(['--slices-json', raw, '--json']);
      expect(result.exitCode).toBe(1);
      expect(parseEnvelope(result.stdout).code).toBe('INVALID_SHAPE');
    }
  });

  it('when a slice id is missing, non-string or empty, should fail with INVALID_SHAPE', async () => {
    // given: slice entries with invalid ids
    // when: wave-plan runs on each --slices-json value
    // then: each invalid id is rejected as INVALID_SHAPE
    for (const raw of ['{"slices":[{}]}', '{"slices":[{"id":7}]}', '{"slices":[{"id":""}]}']) {
      const result = await runWavePlan(['--slices-json', raw, '--json']);
      expect(result.exitCode).toBe(1);
      expect(parseEnvelope(result.stdout).code).toBe('INVALID_SHAPE');
    }
  });

  it('when slice files are not an array of strings, should fail with INVALID_SHAPE', async () => {
    // given: slice entries whose files field is a string or holds a number
    // when: wave-plan runs on each --slices-json value
    // then: each malformed files field is rejected as INVALID_SHAPE
    for (const raw of [
      '{"slices":[{"id":"s1","files":"a.ts"}]}',
      '{"slices":[{"id":"s1","files":[1]}]}'
    ]) {
      const result = await runWavePlan(['--slices-json', raw, '--json']);
      expect(result.exitCode).toBe(1);
      expect(parseEnvelope(result.stdout).code).toBe('INVALID_SHAPE');
    }
  });

  it('when slices omit files or give an empty list, should schedule them in one wave', async () => {
    // given: two file-disjoint slices with omitted and empty file lists
    // when: wave-plan runs with --json
    // then: one wave holds both slices and the single-wave guidance is emitted
    const raw = JSON.stringify({ slices: [{ id: 's1' }, { id: 's2', files: [] }] });
    const result = await runWavePlan(['--slices-json', raw, '--json']);
    expect(result.exitCode).toBe(0);
    const envelope = parseEnvelope(result.stdout);
    expect(envelope).toMatchObject({
      ok: true,
      command: 'sub-agent.wave-plan',
      data: {
        ok: true,
        sliceCount: 2,
        waveCount: 1,
        duplicateIds: [],
        maxParallelism: 2
      }
    });
    expect(envelope.data.waves).toEqual([
      { waveIndex: 0, slices: ['s1', 's2'], files: [], deferred: [] }
    ]);
    expect(envelope.nextActions).toEqual([
      'All slices are file-disjoint: dispatch them in a single wave.'
    ]);
  });

  it('when slices overlap on files, should defer overlapping slices with the colliding file', async () => {
    // given: three slices where s2 collides with s1 on a and s3 collides with s1 on b
    // when: wave-plan runs with --json
    // then: the plan has two waves with deferrals naming the colliding files
    const raw = JSON.stringify({
      slices: [
        { id: 's1', files: ['src/a.ts', 'src/b.ts'] },
        { id: 's2', files: ['src/a.ts'] },
        { id: 's3', files: ['src/b.ts'] }
      ]
    });
    const result = await runWavePlan(['--slices-json', raw, '--json']);
    expect(result.exitCode).toBe(0);
    const envelope = parseEnvelope(result.stdout);
    expect(envelope).toMatchObject({
      ok: true,
      data: { sliceCount: 3, waveCount: 2, maxParallelism: 2 }
    });
    expect(envelope.data.waves[0]).toEqual({
      waveIndex: 0,
      slices: ['s1'],
      files: ['src/a.ts', 'src/b.ts'],
      deferred: []
    });
    expect(envelope.data.waves[1]).toMatchObject({
      waveIndex: 1,
      slices: ['s2', 's3'],
      files: ['src/a.ts', 'src/b.ts']
    });
    expect(envelope.data.waves[1]?.deferred).toEqual([
      {
        id: 's2',
        waveIndex: 1,
        collidingFile: 'src/a.ts',
        collidedWith: 's1',
        reason: 'deferred to wave 1: file "src/a.ts" already scheduled in wave 0 by slice "s1"'
      },
      {
        id: 's3',
        waveIndex: 1,
        collidingFile: 'src/b.ts',
        collidedWith: 's1',
        reason: 'deferred to wave 1: file "src/b.ts" already scheduled in wave 0 by slice "s1"'
      }
    ]);
    expect(envelope.nextActions).toEqual([
      'Dispatch wave 0 first, then each later wave after its predecessors finish; the deferred[] entries name the blocking file.'
    ]);
  });

  it('when duplicate slice ids are supplied, should warn and schedule only the first descriptor', async () => {
    // given: two descriptors sharing id s1 plus a distinct s2
    // when: wave-plan runs with --json
    // then: duplicateIds reports s1, sliceCount is 2, and the first files win
    const raw = JSON.stringify({
      slices: [
        { id: 's1', files: ['src/a.ts'] },
        { id: 's1', files: ['src/b.ts'] },
        { id: 's2', files: [] }
      ]
    });
    const result = await runWavePlan(['--slices-json', raw, '--json']);
    expect(result.exitCode).toBe(0);
    const envelope = parseEnvelope(result.stdout);
    expect(envelope.data.duplicateIds).toEqual(['s1']);
    expect(envelope.data.sliceCount).toBe(2);
    expect(envelope.data.waves).toEqual([
      { waveIndex: 0, slices: ['s1', 's2'], files: ['src/a.ts'], deferred: [] }
    ]);
    expect(envelope.warnings).toEqual([
      'DUPLICATE_SLICE_IDS: s1 (first descriptor wins; the rest were not scheduled)'
    ]);
  });

  it('when both --slices-json and --slices are supplied, should prefer the inline JSON', async () => {
    // given: valid inline JSON alongside a missing --slices file
    // when: wave-plan runs with --json
    // then: the inline plan succeeds without reading the file
    const raw = JSON.stringify({ slices: [{ id: 'inline', files: ['src/x.ts'] }] });
    const result = await runWavePlan([
      '--slices-json',
      raw,
      '--slices',
      join(makeRoot(), 'absent.json'),
      '--json'
    ]);
    expect(result.exitCode).toBe(0);
    expect(parseEnvelope(result.stdout).data.waves[0]?.slices).toEqual(['inline']);
  });
});

describe('(integration) reading slices from a JSON file', () => {
  it('when --slices points to a valid JSON file, should plan from its contents', async () => {
    // given: a temp JSON file with one slice descriptor
    // when: wave-plan runs with --slices <file> --json
    // then: the plan names the slice from the file
    const file = join(makeRoot(), 'slices.json');
    writeFileSync(file, JSON.stringify({ slices: [{ id: 'from-file', files: ['a.ts'] }] }), 'utf8');
    const result = await runWavePlan(['--slices', file, '--json']);
    expect(result.exitCode).toBe(0);
    expect(parseEnvelope(result.stdout).data).toMatchObject({
      sliceCount: 1,
      waveCount: 1,
      waves: [{ waveIndex: 0, slices: ['from-file'], files: ['a.ts'], deferred: [] }]
    });
  });
});

describe('(render) human-readable wave plan output', () => {
  it('when wave-plan succeeds without --json, should print the data block and next action line', async () => {
    // given: a single slice passed inline
    // when: wave-plan runs without --json
    // then: stdout carries the plan data JSON and a next: guidance line
    const raw = JSON.stringify({ slices: [{ id: 's1', files: ['a.ts'] }] });
    const result = await runWavePlan(['--slices-json', raw]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('"waveCount": 1');
    expect(result.stdout).toContain(
      'next: All slices are file-disjoint: dispatch them in a single wave.'
    );
    expect(result.stderr).toBe('');
  });
});

describe('(a11y) human-facing failures and exit codes', () => {
  it('when input is missing without --json, should print MISSING_INPUT and hints on stderr', async () => {
    // given: no slice source flag
    // when: wave-plan runs without --json
    // then: stderr carries the code, message and actionable hint with exit 1
    const result = await runWavePlan([]);
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('MISSING_INPUT: pass --slices <file> or --slices-json <json>');
    expect(result.stderr).toContain(
      '- Provide slice descriptors as { "slices": [{ "id": "s1", "files": ["src/a.ts"] }] }.'
    );
  });

  it('when the JSON is malformed without --json, should print INVALID_JSON and its hint on stderr', async () => {
    // given: malformed inline JSON
    // when: wave-plan runs without --json
    // then: stderr carries INVALID_JSON and the fix-JSON-syntax hint
    const result = await runWavePlan(['--slices-json', '{oops']);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('INVALID_JSON: input is not valid JSON:');
    expect(result.stderr).toContain('- Fix the JSON syntax and re-run.');
  });
});
