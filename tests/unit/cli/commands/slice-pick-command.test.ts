// tests/unit/cli/commands/slice-pick-command.test.ts
//
// `peaks slice pick <rid>`: decomposition existence, v1/v2 gate, option
// forwarding to the fzf picker, success envelopes and exit-code mapping for
// missing files, v2 envelopes and picker failures.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';

const control = vi.hoisted(() => ({
  root: '',
  picks: [] as Array<{
    rid: string;
    decomposition: unknown;
    projectRoot: string;
    options: Record<string, unknown>;
  }>,
  pickResult: null as unknown,
  pickError: null as Error | null
}));

vi.mock('../../../../src/services/config/config-service.js', () => ({
  resolveCanonicalProjectRoot: () => control.root
}));

vi.mock('../../../../src/services/slice/slice-pick-service.js', () => ({
  pickSlicesInteractive: async (
    rid: string,
    decomposition: unknown,
    projectRoot: string,
    options: Record<string, unknown> = {}
  ) => {
    control.picks.push({ rid, decomposition, projectRoot, options });
    if (control.pickError !== null) throw control.pickError;
    return control.pickResult;
  }
}));

import { registerSlicePickCommand } from '../../../../src/cli/commands/slice-pick-command.js';

declareDimensions('tests/unit/cli/commands/slice-pick-command.test.ts', [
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
  data?: Record<string, unknown>;
  warnings: string[];
  nextActions: string[];
};

let ws: TmpWorkspace;
let savedExitCode: typeof process.exitCode;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-slice-pick-');
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.root = ws.path;
  control.picks = [];
  control.pickResult = null;
  control.pickError = null;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  cleanupTmpWorkspace();
});

function writeDecomposition(rid: string, body: string): string {
  const dir = join(ws.path, '.peaks', 'sc', 'slice-decomposition');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${rid}.json`);
  writeFileSync(file, body, 'utf8');
  return file;
}

const V1_BODY = JSON.stringify({ rid: 'R1', parallelBatches: [] });

function pickedResult(): Record<string, unknown> {
  return {
    picked: [{ rid: 'S1' }, { rid: 'S2' }],
    outputPath: join(ws.path, '.peaks', 'sc', 'slice-decomposition', 'R1-picked.json'),
    fzfVersion: '0.38.0'
  };
}

function parseEnvelope(captured: CapturedIo): Envelope | null {
  try {
    return JSON.parse(captured.text()) as Envelope;
  } catch {
    return null;
  }
}

async function runPick(args: readonly string[]): Promise<{
  captured: CapturedIo;
  envelope: Envelope | null;
  exitCode: number;
}> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  const slice = program.command('slice');
  registerSlicePickCommand(slice, io);
  await program.parseAsync(['slice', 'pick', ...args], { from: 'user' });
  return {
    captured,
    envelope: parseEnvelope(captured),
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

async function invokePickActionWithOptions(
  options: Record<string, unknown>,
  rid = 'R1'
): Promise<{ captured: CapturedIo; envelope: Envelope | null; exitCode: number }> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  const slice = program.command('slice');
  registerSlicePickCommand(slice, io);
  const pick = slice.commands.find((command) => command.name() === 'pick');
  const internals = pick as unknown as {
    _optionValues: Record<string, unknown>;
    _actionHandler: (args: string[]) => Promise<void>;
  };
  internals._optionValues = options;
  await internals._actionHandler([rid]);
  return {
    captured,
    envelope: parseEnvelope(captured),
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

describe('(behavior) picker invocation', () => {
  it('when the v1 decomposition exists, should call the picker with forwarded options', async () => {
    // given: a valid v1 decomposition file and a successful picker result
    // when: slice pick runs with --preview, --fzf-bin and --json
    // then: the picker receives the file, preview and custom binary and the envelope reports picks
    writeDecomposition('R1', V1_BODY);
    control.pickResult = pickedResult();
    const { envelope } = await runPick([
      'R1',
      '--project',
      ws.path,
      '--preview',
      '--fzf-bin',
      '/custom/fzf',
      '--json'
    ]);
    expect(control.picks).toHaveLength(1);
    expect(control.picks[0]?.rid).toBe('R1');
    expect(control.picks[0]?.projectRoot).toBe(ws.path);
    expect(control.picks[0]?.decomposition).toMatchObject({ rid: 'R1' });
    expect(control.picks[0]?.options).toEqual({ preview: true, fzfBin: '/custom/fzf' });
    expect(envelope?.ok).toBe(true);
    expect(envelope?.command).toBe('slice.pick');
    expect(envelope?.data?.picked).toHaveLength(2);
    expect(envelope?.nextActions[0]).toContain('Picked 2 slice(s)');
    expect(envelope?.nextActions[1]).toContain('peaks slice plan R1');
  });

  it('when preview and fzf-bin are omitted, should pass the Commander defaults to the picker', async () => {
    // given: a valid v1 decomposition file and no optional picker flags
    // when: slice pick runs with only the project path
    // then: the picker options carry preview false and fzfBin fzf
    writeDecomposition('R1', V1_BODY);
    control.pickResult = pickedResult();
    await runPick(['R1', '--project', ws.path, '--json']);
    expect(control.picks[0]?.options).toEqual({ preview: false, fzfBin: 'fzf' });
  });

  it('when optional picker fields are undefined, should omit them from the picker options', async () => {
    // given: a registered pick command invoked with only a project path
    // when: the action handler runs without preview or fzfBin keys
    // then: neither key reaches the picker
    writeDecomposition('R1', V1_BODY);
    control.pickResult = pickedResult();
    const { envelope } = await invokePickActionWithOptions({ project: ws.path, json: true });
    expect(control.picks[0]?.options).toEqual({});
    expect(envelope?.ok).toBe(true);
  });
});

describe('(integration) decomposition file validation', () => {
  it('when the decomposition file is missing, should fail before invoking the picker', async () => {
    // given: no decomposition file for the requested rid
    // when: slice pick runs with --json
    // then: SLICE_PICK_FAILED names the missing path and the picker is never called
    const { envelope, exitCode } = await runPick(['MISSING', '--project', ws.path, '--json']);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({ ok: false, command: 'slice.pick', code: 'SLICE_PICK_FAILED' });
    expect(envelope?.message).toContain('decomposition not found at');
    expect(envelope?.message).toContain('peaks slice decompose MISSING');
    expect(envelope?.data).toEqual({ rid: 'MISSING', projectRoot: ws.path });
    expect(control.picks).toEqual([]);
  });

  it('when the decomposition is a v2 envelope, should refuse with the v1-only message', async () => {
    // given: a decomposition file carrying schemaVersion v2
    // when: slice pick runs
    // then: it exits 1 with the v2 guidance and does not call the picker
    writeDecomposition('R1', JSON.stringify({ schemaVersion: 'v2', rid: 'R1', passes: [] }));
    const { envelope, exitCode } = await runPick(['R1', '--project', ws.path, '--json']);
    expect(exitCode).toBe(1);
    expect(envelope?.ok).toBe(false);
    expect(envelope?.message).toContain('v2 envelope');
    expect(envelope?.message).toContain('supports v1 only');
    expect(control.picks).toEqual([]);
  });

  it('when the decomposition file is invalid JSON, should fail with exit code 1', async () => {
    // given: a decomposition file whose contents are not valid JSON
    // when: slice pick runs
    // then: the parse error is wrapped in SLICE_PICK_FAILED and exit code 1
    writeDecomposition('R1', '{not-json');
    const { envelope, exitCode } = await runPick(['R1', '--project', ws.path, '--json']);
    expect(exitCode).toBe(1);
    expect(envelope?.ok).toBe(false);
    expect(envelope?.code).toBe('SLICE_PICK_FAILED');
  });
});

describe('(a11y) picker failure exit codes and text rendering', () => {
  it('when fzf is older than required, should exit with code 127', async () => {
    // given: the picker reporting an fzf version that is too old
    // when: slice pick runs with --json
    // then: the failure envelope is SLICE_PICK_FAILED and exit code is 127
    writeDecomposition('R1', V1_BODY);
    control.pickError = new Error('fzf is older than required (0.30 < 0.38)');
    const { envelope, exitCode } = await runPick(['R1', '--project', ws.path, '--json']);
    expect(exitCode).toBe(127);
    expect(envelope?.ok).toBe(false);
    expect(envelope?.message).toContain('older than required');
    expect(envelope?.nextActions).toEqual([
      'Verify the decomposition file exists, fzf >= 0.38 is on PATH, and the rid is correct'
    ]);
  });

  it('when the picker fails for another reason, should exit with code 1', async () => {
    // given: the picker throwing an unrelated error
    // when: slice pick runs with --json
    // then: the failure envelope is SLICE_PICK_FAILED and exit code is 1
    writeDecomposition('R1', V1_BODY);
    control.pickError = new Error('unexpected picker crash');
    const { envelope, exitCode } = await runPick(['R1', '--project', ws.path, '--json']);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'slice.pick',
      code: 'SLICE_PICK_FAILED',
      message: 'unexpected picker crash'
    });
  });

  it('when a pick fails without --json, should print the failure line and next action to stderr', async () => {
    // given: no decomposition file and no --json flag
    // when: slice pick runs
    // then: stdout stays empty and stderr carries the failure plus hint
    const { captured, exitCode } = await runPick(['MISSING', '--project', ws.path]);
    expect(exitCode).toBe(1);
    expect(captured.text()).toBe('');
    expect(captured.stderrText()).toContain('SLICE_PICK_FAILED:');
    expect(captured.stderrText()).toContain(
      '- Verify the decomposition file exists, fzf >= 0.38 is on PATH, and the rid is correct'
    );
  });
});

describe('(render) success text output', () => {
  it('when --json is omitted on success, should print the data and next-action lines', async () => {
    // given: a successful pick and no --json flag
    // when: slice pick runs
    // then: stdout holds the result data and next action lines
    writeDecomposition('R1', V1_BODY);
    control.pickResult = pickedResult();
    const { captured } = await runPick(['R1', '--project', ws.path]);
    const data = JSON.parse(captured.stdout[0] ?? '{}') as Record<string, unknown>;
    expect(data['fzfVersion']).toBe('0.38.0');
    expect(captured.stdout[1]).toContain('next: Picked 2 slice(s)');
    expect(captured.stdout[2]).toContain('Next: peaks slice plan R1');
  });
});
