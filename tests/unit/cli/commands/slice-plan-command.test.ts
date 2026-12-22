// tests/unit/cli/commands/slice-plan-command.test.ts
//
// `peaks slice plan <rid>` and its `-picked.json` envelope validator: schema
// errors, dry-run/apply plans with dependsOn edges, failure envelopes, and
// human-readable output.
//
// Dimensions covered: behavior, integration, render, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Command } from 'commander';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';

import {
  parsePickedFile,
  registerSlicePlanCommand
} from '../../../../src/cli/commands/slice-plan-command.js';

declareDimensions('tests/unit/cli/commands/slice-plan-command.test.ts', [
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
  data: Record<string, unknown>;
  warnings: string[];
  nextActions: string[];
};

type PlanEntry = {
  newRid: string;
  type: string;
  dependsOn: string[];
  files: string[];
  label: string;
  applied: boolean;
};

const roots: string[] = [];

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-slice-plan-'));
  roots.push(root);
  return root;
}

function pickedPath(root: string, rid: string): string {
  return join(root, '.peaks', 'sc', 'slice-decomposition', `${rid}-picked.json`);
}

function writePicked(root: string, rid: string, body: string): string {
  const file = pickedPath(root, rid);
  mkdirSync(join(root, '.peaks', 'sc', 'slice-decomposition'), { recursive: true });
  writeFileSync(file, body, 'utf8');
  return file;
}

async function runSlicePlan(args: readonly string[]): Promise<{
  stdout: string;
  stderr: string;
  exitCode: number;
}> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  const slice = program.command('slice');
  registerSlicePlanCommand(slice, io);
  const previousExitCode = process.exitCode;
  process.exitCode = 0;
  await program.parseAsync(['slice', 'plan', ...args], { from: 'user' });
  const exitCode = typeof process.exitCode === 'number' ? process.exitCode : 0;
  process.exitCode = previousExitCode;
  return {
    stdout: captured.text(),
    stderr: captured.stderrText(),
    exitCode
  };
}

function parseEnvelope(stdout: string): Envelope {
  return JSON.parse(stdout) as Envelope;
}

function writeTempJson(raw: string): string {
  const root = makeRoot();
  const file = join(root, 'picked.json');
  writeFileSync(file, raw, 'utf8');
  return file;
}

afterEach(() => {
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

describe('(behavior) picked envelope validation rejects every invalid shape', () => {
  it('when the picked file is not valid JSON, should report a parse error naming the path', () => {
    // given: a picked file containing broken JSON
    // when: parsePickedFile reads it
    // then: an Error explains that the envelope is not valid JSON
    const file = writeTempJson('{not-json');
    expect(() => parsePickedFile(file)).toThrow(
      new RegExp(`picked envelope at .* is not valid JSON`)
    );
  });

  it('when the picked file is missing, should wrap the read error as invalid JSON', () => {
    // given: a path that does not exist
    // when: parsePickedFile reads it
    // then: the read failure is wrapped with the envelope prefix
    const root = makeRoot();
    const missing = join(root, 'absent.json');
    expect(() => parsePickedFile(missing)).toThrow(/picked envelope at .* is not valid JSON/);
  });

  it('when the top-level JSON is null or a primitive, should reject a non-object envelope', () => {
    // given: files holding null and a number
    // when: parsePickedFile validates both
    // then: each fails with the non-object message reporting the typeof value
    const nullFile = writeTempJson('null');
    expect(() => parsePickedFile(nullFile)).toThrow(`must be a JSON object, got object`);
    const numberFile = writeTempJson('42');
    expect(() => parsePickedFile(numberFile)).toThrow(`must be a JSON object, got number`);
  });

  it('when rid is missing or empty, should reject the envelope', () => {
    // given: envelopes without a usable rid field
    // when: parsePickedFile validates each
    // then: both report the missing required string field rid
    const missing = writeTempJson(JSON.stringify({ picked: [] }));
    expect(() => parsePickedFile(missing)).toThrow(`is missing required string field 'rid'`);
    const empty = writeTempJson(JSON.stringify({ rid: '', picked: [] }));
    expect(() => parsePickedFile(empty)).toThrow(`is missing required string field 'rid'`);
  });

  it('when picked is not an array, should reject the envelope', () => {
    // given: an envelope whose picked field is an object
    // when: parsePickedFile validates it
    // then: it reports the missing required array field picked
    const file = writeTempJson(JSON.stringify({ rid: 'parent', picked: {} }));
    expect(() => parsePickedFile(file)).toThrow(`is missing required array field 'picked'`);
  });

  it('when a picked entry is null or a string, should reject that entry', () => {
    // given: envelopes with null and string entries inside picked
    // when: parsePickedFile validates each
    // then: the message names the index and the received type
    const nullEntry = writeTempJson(JSON.stringify({ rid: 'parent', picked: [null] }));
    expect(() => parsePickedFile(nullEntry)).toThrow('picked[0] must be an object, got object');
    const stringEntry = writeTempJson(JSON.stringify({ rid: 'parent', picked: ['x'] }));
    expect(() => parsePickedFile(stringEntry)).toThrow('picked[0] must be an object, got string');
  });

  it('when a picked entry has invalid rid, files or label, should reject with a field-specific message', () => {
    // given: entries missing each required field or with malformed files arrays
    // when: parsePickedFile validates each
    // then: every schema violation yields its own descriptive Error
    const missingRid = writeTempJson(
      JSON.stringify({ rid: 'parent', picked: [{ files: ['a'], label: 'L' }] })
    );
    expect(() => parsePickedFile(missingRid)).toThrow(
      `picked[0] is missing required string field 'rid'`
    );
    const emptyRid = writeTempJson(
      JSON.stringify({ rid: 'parent', picked: [{ rid: '', files: ['a'], label: 'L' }] })
    );
    expect(() => parsePickedFile(emptyRid)).toThrow(
      `picked[0] is missing required string field 'rid'`
    );
    const missingFiles = writeTempJson(
      JSON.stringify({ rid: 'parent', picked: [{ rid: 'one', label: 'L' }] })
    );
    expect(() => parsePickedFile(missingFiles)).toThrow(
      `picked[0] is missing or has empty required array field 'files'`
    );
    const emptyFiles = writeTempJson(
      JSON.stringify({ rid: 'parent', picked: [{ rid: 'one', files: [], label: 'L' }] })
    );
    expect(() => parsePickedFile(emptyFiles)).toThrow(
      `picked[0] is missing or has empty required array field 'files'`
    );
    const nonStringFile = writeTempJson(
      JSON.stringify({ rid: 'parent', picked: [{ rid: 'one', files: [1], label: 'L' }] })
    );
    expect(() => parsePickedFile(nonStringFile)).toThrow(
      `picked[0].files must contain only strings`
    );
    const missingLabel = writeTempJson(
      JSON.stringify({ rid: 'parent', picked: [{ rid: 'one', files: ['a'] }] })
    );
    expect(() => parsePickedFile(missingLabel)).toThrow(
      `picked[0] is missing required string field 'label'`
    );
    const emptyLabel = writeTempJson(
      JSON.stringify({ rid: 'parent', picked: [{ rid: 'one', files: ['a'], label: '' }] })
    );
    expect(() => parsePickedFile(emptyLabel)).toThrow(
      `picked[0] is missing required string field 'label'`
    );
  });

  it('when the envelope is valid, should return the normalised rid and picked entries', () => {
    // given: a valid envelope with extra ignored fields
    // when: parsePickedFile reads it
    // then: it returns only rid and the picked fields
    const file = writeTempJson(
      JSON.stringify({
        rid: 'parent',
        extra: true,
        picked: [{ rid: 'one', files: ['a.ts'], label: 'First', ignored: 1 }]
      })
    );
    expect(parsePickedFile(file)).toEqual({
      rid: 'parent',
      picked: [{ rid: 'one', files: ['a.ts'], label: 'First' }]
    });
  });
});

describe('(integration) slice plan command reads temporary picked files', () => {
  it('when a picked file has two slices, should build sequential rids and dependsOn edges', async () => {
    // given: a temp project with a two-slice picked envelope
    // when: slice plan runs in JSON dry-run mode
    // then: the plan chains the second slice onto the first and reports dry-run guidance
    const root = makeRoot();
    writePicked(
      root,
      'parent',
      JSON.stringify({
        rid: 'parent',
        picked: [
          { rid: 'one', files: ['a.ts'], label: 'First' },
          { rid: 'two', files: ['b.ts', 'c.ts'], label: 'Second' }
        ]
      })
    );
    const result = await runSlicePlan(['parent', '--project', root, '--json']);
    expect(result.exitCode).toBe(0);
    const envelope = parseEnvelope(result.stdout);
    expect(envelope).toMatchObject({
      ok: true,
      command: 'slice.plan',
      data: { parentRid: 'parent', apply: false }
    });
    const plan = envelope.data['plan'] as PlanEntry[];
    expect(plan).toEqual([
      {
        newRid: 'parent-1-one',
        type: 'feat',
        dependsOn: [],
        files: ['a.ts'],
        label: 'First',
        applied: false
      },
      {
        newRid: 'parent-2-two',
        type: 'feat',
        dependsOn: ['one'],
        files: ['b.ts', 'c.ts'],
        label: 'Second',
        applied: false
      }
    ]);
    expect(envelope.nextActions).toEqual([
      'Planned 2 new rids from 2 picked slices',
      'Dry-run: pass --apply to actually create the rids (v1.1: wire to peaks request init spawn)'
    ]);
  });

  it('when --apply is passed, should mark apply mode in data and guidance', async () => {
    // given: a temp project with a one-slice picked envelope
    // when: slice plan runs with --apply and --json
    // then: data.apply is true and the apply-mode guidance is emitted
    const root = makeRoot();
    writePicked(
      root,
      'parent',
      JSON.stringify({
        rid: 'parent',
        picked: [{ rid: 'one', files: ['a.ts'], label: 'First' }]
      })
    );
    const result = await runSlicePlan(['parent', '--project', root, '--apply', '--json']);
    const envelope = parseEnvelope(result.stdout);
    expect(envelope.data['apply']).toBe(true);
    expect(envelope.nextActions).toEqual([
      'Planned 1 new rids from 1 picked slices',
      'Apply mode: would call peaks request init for each (v1.1: wire to spawn child)'
    ]);
  });

  it('when the picked file is missing, should fail with SLICE_PLAN_FAILED and a picked-path hint', async () => {
    // given: a temp project without the picked file
    // when: slice plan runs with --json
    // then: the failure names the missing path, the rid, and the missing-file hint
    const root = makeRoot();
    const result = await runSlicePlan(['missing', '--project', root, '--json']);
    expect(result.exitCode).toBe(1);
    const envelope = parseEnvelope(result.stdout);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'slice.plan',
      code: 'SLICE_PLAN_FAILED',
      data: {
        rid: 'missing',
        projectRoot: root,
        pickedPath: pickedPath(root, 'missing')
      },
      nextActions: [
        'Verify the picked file exists, the rid is correct, and peaks request init is available'
      ]
    });
    expect(envelope.message).toContain('picked file not found at');
    expect(envelope.message).toContain('peaks slice pick missing');
  });

  it('when the picked file contains malformed JSON, should fail with PICKED_ENVELOPE_INVALID', async () => {
    // given: a temp project whose picked file is not JSON
    // when: slice plan runs with --json
    // then: the failure uses PICKED_ENVELOPE_INVALID and the schema hint
    const root = makeRoot();
    writePicked(root, 'parent', '{not-json');
    const result = await runSlicePlan(['parent', '--project', root, '--json']);
    expect(result.exitCode).toBe(1);
    const envelope = parseEnvelope(result.stdout);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'slice.plan',
      code: 'PICKED_ENVELOPE_INVALID'
    });
    expect(envelope.message).toContain('is not valid JSON');
    expect(envelope.nextActions).toEqual([
      'Verify the -picked.json envelope matches the schema: { rid: string, picked: Array<{ rid, files: string[], label }> }'
    ]);
  });

  it('when the picked envelope violates the schema, should also fail with PICKED_ENVELOPE_INVALID', async () => {
    // given: a temp project whose picked envelope lacks the picked array
    // when: slice plan runs with --json
    // then: the validator error is mapped to PICKED_ENVELOPE_INVALID
    const root = makeRoot();
    writePicked(root, 'parent', JSON.stringify({ rid: 'parent' }));
    const result = await runSlicePlan(['parent', '--project', root, '--json']);
    expect(result.exitCode).toBe(1);
    expect(parseEnvelope(result.stdout)).toMatchObject({
      ok: false,
      code: 'PICKED_ENVELOPE_INVALID'
    });
  });
});

describe('(render) human-readable plan output', () => {
  it('when slice plan runs without --json on a valid picked file, should print the plan and next actions', async () => {
    // given: a temp project with a one-slice picked envelope
    // when: slice plan runs without --json
    // then: stdout carries the parentRid data block and next: guidance lines
    const root = makeRoot();
    writePicked(
      root,
      'parent',
      JSON.stringify({
        rid: 'parent',
        picked: [{ rid: 'one', files: ['a.ts'], label: 'First' }]
      })
    );
    const result = await runSlicePlan(['parent', '--project', root]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('"parentRid": "parent"');
    expect(result.stdout).toContain('next: Planned 1 new rids from 1 picked slices');
    expect(result.stderr).toBe('');
  });
});

describe('(a11y) human-facing failure output and exit codes', () => {
  it('when the picked file is missing without --json, should print the failure and hint on stderr', async () => {
    // given: a temp project without the picked file
    // when: slice plan runs without --json
    // then: stderr carries SLICE_PLAN_FAILED and the hint while exiting 1
    const root = makeRoot();
    const result = await runSlicePlan(['missing', '--project', root]);
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('SLICE_PLAN_FAILED:');
    expect(result.stderr).toContain(
      '- Verify the picked file exists, the rid is correct, and peaks request init is available'
    );
  });
});
