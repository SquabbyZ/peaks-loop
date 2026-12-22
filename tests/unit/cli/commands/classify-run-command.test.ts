// tests/unit/cli/commands/classify-run-command.test.ts
//
// `peaks classify run` through its registered Commander command: default
// heuristic classification with audit append, validated `--override` +
// `--reason`, both override refusals, preference-load failure and the
// human-readable (non-JSON) render paths.
//
// Dimensions covered: behavior, render, integration, a11y.

import { Command } from 'commander';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import { registerClassifyRunCommand } from '../../../../src/cli/commands/classify-run-command.js';

declareDimensions('tests/unit/cli/commands/classify-run-command.test.ts', [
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

async function runClassifyRun(args: readonly string[]): Promise<{
  captured: CapturedIo;
  exitCode: number;
  envelope: Envelope;
}> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  const classify = new Command('classify');
  registerClassifyRunCommand(classify, io);
  await classify.parseAsync(['run', ...args], { from: 'user' });
  const exitCode = typeof process.exitCode === 'number' ? process.exitCode : 0;
  const envelope = JSON.parse(captured.text()) as Envelope;
  return { captured, exitCode, envelope };
}

beforeEach(() => {
  ws = mkdtempSync(join(tmpdir(), 'peaks-classify-run-'));
  savedExitCode = process.exitCode;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  rmSync(ws, { recursive: true, force: true });
});

describe('(behavior) classify run heuristic and override', () => {
  it('when no override is given, should classify the empty diff as typo and append audit', async () => {
    // given: a temp project without a git repository so the diff signals are zeros
    // when: classify run executes with --json
    // then: level is typo, nextActions name the gate set and audit was appended
    const run = await runClassifyRun(['--project', ws, '--json']);

    expect(run.exitCode).toBe(0);
    expect(run.envelope.ok).toBe(true);
    expect(run.envelope.command).toBe('classify.run');
    expect(run.envelope.data.level).toBe('typo');
    expect(run.envelope.data.rationale).toContain('0 file(s), 0 line(s)');
    expect(run.envelope.nextActions).toEqual([
      'gate set for level "typo": typecheck, lint',
      'audit log: .peaks/_runtime/classify-audit.jsonl'
    ]);
    const auditPath = join(ws, '.peaks', '_runtime', 'classify-audit.jsonl');
    expect(existsSync(auditPath)).toBe(true);
    const entries = readFileSync(auditPath, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { output: string; overrideApplied: boolean });
    expect(entries).toHaveLength(1);
    expect(entries[0]?.output).toBe('typo');
    expect(entries[0]?.overrideApplied).toBe(false);
  });

  it('when a valid override and reason are given, should force that level', async () => {
    // given: a temp project and an explicit feature override with a reason
    // when: classify run executes with --override and --reason
    // then: the result and audit entry both record the forced level
    const run = await runClassifyRun([
      '--project',
      ws,
      '--override',
      'feature',
      '--reason',
      'deliberate feature work',
      '--json'
    ]);

    expect(run.exitCode).toBe(0);
    expect(run.envelope.ok).toBe(true);
    expect(run.envelope.data.level).toBe('feature');
    expect(run.envelope.data.rationale).toBe('level forced via override');
    const audit = run.envelope.data.audit as {
      overrideApplied: boolean;
      reason: string;
      output: string;
    };
    expect(audit.overrideApplied).toBe(true);
    expect(audit.reason).toBe('deliberate feature work');
    expect(audit.output).toBe('feature');
  });

  it('when the override level is unknown, should refuse INVALID_LEVEL and exit 1', async () => {
    // given: a temp project and an unknown override level
    // when: classify run executes with --override nope
    // then: the refusal lists the accepted levels and sets exit code 1
    const run = await runClassifyRun([
      '--project',
      ws,
      '--override',
      'nope',
      '--reason',
      'x',
      '--json'
    ]);

    expect(run.exitCode).toBe(1);
    expect(run.envelope).toMatchObject({
      ok: false,
      command: 'classify.run',
      code: 'INVALID_LEVEL',
      message: 'level must be one of: typo, bug, feature, refactor, migration',
      data: { provided: 'nope' },
      nextActions: ['Pass one of typo, bug, feature, refactor, migration']
    });
  });

  it('when the override reason is missing or empty, should refuse REASON_REQUIRED', async () => {
    // given: a temp project and a valid override with no reason
    // when: classify run runs once without --reason and once with an empty value
    // then: both refusals carry REASON_REQUIRED and exit code 1
    const omitted = await runClassifyRun(['--project', ws, '--override', 'bug', '--json']);
    const empty = await runClassifyRun([
      '--project',
      ws,
      '--override',
      'bug',
      '--reason',
      '',
      '--json'
    ]);

    expect(omitted.exitCode).toBe(1);
    expect(omitted.envelope).toMatchObject({
      ok: false,
      code: 'REASON_REQUIRED',
      message: '--reason is required when --override is set',
      data: {},
      nextActions: ['Provide a non-empty reason for the override']
    });
    expect(empty.exitCode).toBe(1);
    expect(empty.envelope.code).toBe('REASON_REQUIRED');
  });

  it('when the preferences file is malformed, should fail CLASSIFY_RUN_FAILED and exit 1', async () => {
    // given: a temp project whose preferences.json is not valid JSON
    // when: classify run loads the preferences
    // then: the catch path wraps the parse failure in CLASSIFY_RUN_FAILED
    mkdirSync(join(ws, '.peaks'), { recursive: true });
    writeFileSync(join(ws, '.peaks', 'preferences.json'), '{not-json', 'utf8');
    const run = await runClassifyRun(['--project', ws, '--json']);

    expect(run.exitCode).toBe(1);
    expect(run.envelope).toMatchObject({
      ok: false,
      command: 'classify.run',
      code: 'CLASSIFY_RUN_FAILED',
      data: { projectRoot: ws },
      nextActions: ['Run peaks classify --help for usage']
    });
    expect(run.envelope.message).toContain('PREFERENCES_JSON_INVALID');
  });
});

describe('(integration) classify run audit log appends across runs', () => {
  it('when classify run executes twice, should append both audit entries', async () => {
    // given: a temp project with no audit log yet
    // when: classify run executes once with an override and once without
    // then: the audit file holds both entries in order
    const first = await runClassifyRun([
      '--project',
      ws,
      '--override',
      'bug',
      '--reason',
      'first run',
      '--json'
    ]);
    const second = await runClassifyRun(['--project', ws, '--json']);

    expect(first.exitCode).toBe(0);
    expect(second.exitCode).toBe(0);
    const auditPath = join(ws, '.peaks', '_runtime', 'classify-audit.jsonl');
    const outputs = readFileSync(auditPath, 'utf8')
      .trim()
      .split('\n')
      .map((line) => (JSON.parse(line) as { output: string }).output);
    expect(outputs).toEqual(['bug', 'typo']);
  });
});

describe('(render) classify run human-readable output', () => {
  it('when --json is omitted, should print the result data and next actions to stdout', async () => {
    // given: a temp project with default preferences
    // when: classify run executes without --json
    // then: stdout carries the data JSON plus next lines and stderr stays empty
    process.exitCode = 0;
    const { io, captured } = makeCapturedIo();
    const classify = new Command('classify');
    registerClassifyRunCommand(classify, io);
    await classify.parseAsync(['run', '--project', ws], { from: 'user' });

    expect(typeof process.exitCode === 'number' ? process.exitCode : 0).toBe(0);
    expect(captured.text()).toContain('"level": "typo"');
    expect(captured.text()).toContain('next: gate set for level "typo": typecheck, lint');
    expect(captured.stderrText()).toBe('');
  });
});

describe('(a11y) classify refusal surface', () => {
  it('when a refusal runs without --json, should print code, message and hint to stderr', async () => {
    // given: an invalid override level
    // when: classify run executes without --json
    // then: stderr names the code, the message and the next-action hint
    process.exitCode = 0;
    const { io, captured } = makeCapturedIo();
    const classify = new Command('classify');
    registerClassifyRunCommand(classify, io);
    await classify.parseAsync(['run', '--project', ws, '--override', 'nope', '--reason', 'x'], {
      from: 'user'
    });

    expect(typeof process.exitCode === 'number' ? process.exitCode : 0).toBe(1);
    expect(captured.stdout).toEqual([]);
    expect(captured.stderrText()).toContain(
      'INVALID_LEVEL: level must be one of: typo, bug, feature, refactor, migration'
    );
    expect(captured.stderrText()).toContain(
      '- Pass one of typo, bug, feature, refactor, migration'
    );
  });
});
