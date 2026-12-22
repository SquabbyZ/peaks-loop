// tests/unit/cli/commands/quality-screen-command.test.ts
//
// Branch coverage for `peaks quality screen`: every action maps its subject
// and flags into the Clipy tool options, pass/fail/not-run reports become the
// right envelope and exit code, JSON and text output both work, and a thrown
// QualityInputError or generic error becomes a structured failure.
//
// Dimensions covered:
//   - behavior:    action option mapping, report envelope branches, error paths
//   - render:      JSON and text output plus envelope code/message fields
//   - integration: real commander parsing over the registered screen command
//   - a11y:        exit codes and readable failure messages

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import { QualityInputError } from '../../../../src/services/quality/quality-types.js';

const control = vi.hoisted(() => ({
  report: null as unknown,
  error: null as unknown,
  calls: [] as Array<Record<string, unknown>>
}));

vi.mock('../../../../src/services/quality/quality-tool-adapters.js', () => ({
  runQualityTool: async (input: Record<string, unknown>): Promise<unknown> => {
    control.calls.push(input);
    if (control.error !== null) throw control.error;
    return control.report;
  }
}));

import { registerScreenCommand } from '../../../../src/cli/commands/quality-screen-command.js';

declareDimensions('tests/unit/cli/commands/quality-screen-command.test.ts', [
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
};

let savedExitCode: typeof process.exitCode;

function report(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: 'quality-tool-run/1',
    tool: { id: 'clipy', version: '0.24.0' },
    screen: { action: 'show', subject: 'rec-1' },
    status: 'pass',
    exitCode: 0,
    reasonCode: null,
    message: 'clipy ran successfully',
    evidencePath: 'evidence.json',
    outputPath: 'output.txt',
    startedAt: '2026-12-16T00:00:00.000Z',
    finishedAt: '2026-12-16T00:00:01.000Z',
    ...overrides
  };
}

function lastOptions(): Record<string, unknown> {
  const call = control.calls[control.calls.length - 1];
  const options = call?.['options'];
  if (options === null || typeof options !== 'object') {
    throw new Error('no options were recorded');
  }
  return options as Record<string, unknown>;
}

async function runScreen(
  args: string[]
): Promise<{ exitCode: number | undefined; stdout: string; stderr: string }> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  program.configureOutput({
    writeOut: (text) => io.stdout(text),
    writeErr: (text) => io.stderr(text)
  });
  registerScreenCommand(program, io);
  await program.parseAsync(['screen', ...args], { from: 'user' });
  return {
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : undefined,
    stdout: captured.text(),
    stderr: captured.stderrText()
  };
}

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = undefined;
  control.report = report();
  control.error = null;
  control.calls = [];
});

afterEach(() => {
  process.exitCode = savedExitCode;
});

describe('(behavior) each screen action maps subject and flags into tool options', () => {
  it('when search and memory-search run, should map the subject to query', async () => {
    // given: search and memory-search actions with a subject
    // when: each command runs
    // then: each forwards the subject as query
    await runScreen(['search', 'auth bug', '--json']);
    expect(lastOptions()).toMatchObject({ screenAction: 'search', query: 'auth bug' });
    await runScreen(['memory-search', 'login flow', '--json']);
    expect(lastOptions()).toMatchObject({ screenAction: 'memory-search', query: 'login flow' });
  });

  it('when context-read runs, should map the subject to bundlePath', async () => {
    // given: a context-read action with a bundle path subject
    // when: the command runs
    // then: the subject is forwarded as bundlePath
    await runScreen(['context-read', 'bundle/rec', '--json']);
    expect(lastOptions()).toMatchObject({
      screenAction: 'context-read',
      bundlePath: 'bundle/rec'
    });
  });

  it('when list runs with and without --limit, should parse the limit or leave it undefined', async () => {
    // given: list with --limit 25 and list without a limit
    // when: each command runs
    // then: the parsed number is forwarded and the omitted limit stays undefined
    await runScreen(['list', '--limit', '25', '--json']);
    expect(lastOptions()).toMatchObject({ screenAction: 'list', limit: 25 });
    await runScreen(['list', '--json']);
    expect(lastOptions().screenAction).toBe('list');
    expect(lastOptions().limit).toBeUndefined();
  });

  it('when diagnostics runs with filters, should forward every diagnostics flag', async () => {
    // given: a recording and all diagnostics flags with a status filter
    // when: the command runs
    // then: recording, boolean filters and status are mapped
    await runScreen([
      'diagnostics',
      'rec-1',
      '--errors',
      '--console',
      '--network',
      '--status',
      '5xx',
      '--json'
    ]);
    expect(lastOptions()).toMatchObject({
      screenAction: 'diagnostics',
      recording: 'rec-1',
      errorsOnly: true,
      consoleLogs: true,
      networkOnly: true,
      httpStatus: '5xx'
    });
  });

  it('when transcript and interactions run, should forward marks-only and types', async () => {
    // given: a transcript with --marks-only and interactions with --types
    // when: each command runs
    // then: their specific option names are mapped
    await runScreen(['transcript', 'rec-1', '--marks-only', '--json']);
    expect(lastOptions()).toMatchObject({
      screenAction: 'transcript',
      recording: 'rec-1',
      marksOnly: true
    });
    await runScreen(['interactions', 'rec-1', '--types', 'click,typing', '--json']);
    expect(lastOptions()).toMatchObject({
      screenAction: 'interactions',
      recording: 'rec-1',
      interactionTypes: 'click,typing'
    });
  });

  it('when recheck runs with and without --no-upload, should invert the upload flag', async () => {
    // given: recheck with --plan, --url and --no-upload, then recheck without --no-upload
    // when: each command runs
    // then: noUpload is true only when --no-upload was given
    await runScreen([
      'recheck',
      'rec-1',
      '--url',
      'https://app.test',
      '--plan',
      '--no-upload',
      '--json'
    ]);
    expect(lastOptions()).toMatchObject({
      screenAction: 'recheck',
      recording: 'rec-1',
      url: 'https://app.test',
      plan: true,
      noUpload: true
    });
    await runScreen(['recheck', 'rec-1', '--url', 'https://app.test', '--json']);
    expect(lastOptions().noUpload).toBe(false);
  });

  it('when a plain recording action runs, should map only the recording subject', async () => {
    // given: a show action with a recording subject
    // when: the command runs
    // then: the default subject mapping keeps recording and no action-specific keys
    await runScreen(['show', 'rec-1', '--json']);
    const options = lastOptions();
    expect(options).toMatchObject({ screenAction: 'show', recording: 'rec-1' });
    expect(options.query).toBeUndefined();
    expect(options.bundlePath).toBeUndefined();
    expect(options.limit).toBeUndefined();
  });

  it('when consent, reuse or project are given, should forward them to the tool adapter', async () => {
    // given: a search with --allow-external, --reuse and --project
    // when: the command runs
    // then: the adapter receives id clipy, the project root and both flags
    await runScreen([
      'search',
      'query',
      '--allow-external',
      '--reuse',
      '.peaks/quality/old.json',
      '--project',
      '/tmp/app',
      '--json'
    ]);
    const call = control.calls[0];
    expect(call?.['id']).toBe('clipy');
    expect(call?.['projectRoot']).toBe('/tmp/app');
    expect(lastOptions()).toMatchObject({
      allowExternal: true,
      reuse: '.peaks/quality/old.json'
    });
  });

  it('when no project option is given, should default the project root to cwd', async () => {
    // given: a list action without --project
    // when: the command runs
    // then: the adapter receives process.cwd() as projectRoot
    await runScreen(['list', '--json']);
    expect(control.calls[0]?.['projectRoot']).toBe(process.cwd());
  });
});

describe('(behavior) screen reports become envelopes and exit codes', () => {
  it('when the tool passes in JSON mode, should return ok with QUALITY_TOOL_PASS and exit 0', async () => {
    // given: a passing report and --json
    // when: the command runs
    // then: the JSON envelope is ok, carries the report data and exits 0
    const { exitCode, stdout } = await runScreen(['show', 'rec-1', '--json']);
    const parsed = JSON.parse(stdout) as Envelope;
    expect(exitCode).toBe(0);
    expect(parsed.ok).toBe(true);
    expect(parsed.command).toBe('quality.screen');
    expect(parsed.code).toBe('QUALITY_TOOL_PASS');
    expect(parsed.data).toMatchObject({ status: 'pass', tool: { id: 'clipy' } });
  });

  it('when the tool fails with a reason code, should return a failure envelope and exit 2', async () => {
    // given: a blocked report with a reason code
    // when: the command runs in JSON mode
    // then: the envelope carries that code, the message and the report data
    control.report = report({
      status: 'blocked',
      reasonCode: 'QUALITY_TOOL_EXTERNAL_CONSENT_REQUIRED',
      message: 'consent required'
    });
    const { exitCode, stdout } = await runScreen(['show', 'rec-1', '--json']);
    const parsed = JSON.parse(stdout) as Envelope;
    expect(exitCode).toBe(2);
    expect(parsed.ok).toBe(false);
    expect(parsed.code).toBe('QUALITY_TOOL_EXTERNAL_CONSENT_REQUIRED');
    expect(parsed.message).toContain('consent required');
    expect(parsed.data).toMatchObject({ status: 'blocked' });
  });

  it('when the tool fails without a reason code, should fall back to QUALITY_TOOL_NOT_RUN', async () => {
    // given: a not-run report with reasonCode null
    // when: the command runs in JSON mode
    // then: the envelope code defaults to QUALITY_TOOL_NOT_RUN
    control.report = report({ status: 'not-run', reasonCode: null, message: 'nothing ran' });
    const { exitCode, stdout } = await runScreen(['show', 'rec-1', '--json']);
    const parsed = JSON.parse(stdout) as Envelope;
    expect(exitCode).toBe(2);
    expect(parsed.ok).toBe(false);
    expect(parsed.code).toBe('QUALITY_TOOL_NOT_RUN');
  });

  it('when JSON mode is off, should print report data on success and error text on failure', async () => {
    // given: a passing report and then a failing report without --json
    // when: each command runs
    // then: success prints the data JSON to stdout while failure prints code and message to stderr
    const pass = await runScreen(['show', 'rec-1']);
    expect(pass.exitCode).toBe(0);
    expect(JSON.parse(pass.stdout)).toMatchObject({ status: 'pass' });
    expect(pass.stdout).not.toContain('QUALITY_TOOL_PASS');
    control.report = report({
      status: 'blocked',
      reasonCode: 'QUALITY_TOOL_MISSING',
      message: 'missing'
    });
    const fail = await runScreen(['show', 'rec-1']);
    expect(fail.exitCode).toBe(2);
    expect(fail.stderr).toContain('QUALITY_TOOL_MISSING');
    expect(fail.stderr).toContain('missing');
  });

  it('when the adapter throws a QualityInputError, should surface its code and exit 2', async () => {
    // given: runQualityTool rejecting with a QualityInputError
    // when: the command runs in JSON mode
    // then: the envelope carries the input error code, message and not-run data
    control.error = new QualityInputError('QUALITY_TOOL_OPTION_INVALID', 'recording is malformed');
    const { exitCode, stdout } = await runScreen(['show', 'rec-1', '--json']);
    const parsed = JSON.parse(stdout) as Envelope;
    expect(exitCode).toBe(2);
    expect(parsed.ok).toBe(false);
    expect(parsed.code).toBe('QUALITY_TOOL_OPTION_INVALID');
    expect(parsed.message).toBe('recording is malformed');
    expect(parsed.data).toEqual({ status: 'not-run' });
  });

  it('when the adapter throws another error, should use QUALITY_TOOL_ERROR and exit 2', async () => {
    // given: runQualityTool rejecting with a plain Error
    // when: the command runs without JSON mode
    // then: the failure envelope uses the generic code and the error message
    control.error = new Error('adapter exploded');
    const { exitCode, stderr } = await runScreen(['show', 'rec-1']);
    expect(exitCode).toBe(2);
    expect(stderr).toContain('QUALITY_TOOL_ERROR');
    expect(stderr).toContain('adapter exploded');
  });

  it('when a non-Error value is thrown, should still exit 2 with the generic code', async () => {
    // given: runQualityTool rejecting with a string
    // when: the command runs in JSON mode
    // then: the envelope uses the generic code and the string as its message
    control.error = 'string failure';
    const { exitCode, stdout } = await runScreen(['show', 'rec-1', '--json']);
    const parsed = JSON.parse(stdout) as Envelope;
    expect(exitCode).toBe(2);
    expect(parsed.ok).toBe(false);
    expect(parsed.code).toBe('QUALITY_TOOL_ERROR');
    expect(parsed.message).toBe('string failure');
  });
});

describe('(render) and (a11y) the command surface is registered with its options', () => {
  it('when the screen command is registered, should expose the action argument and option help text', () => {
    // given: a parent command with the screen command registered
    // when: the help text is rendered
    // then: the action argument, key options and descriptions are present
    const program = new Command();
    const { io, captured } = makeCapturedIo();
    program.exitOverride();
    program.configureOutput({
      writeOut: (text) => io.stdout(text),
      writeErr: (text) => io.stderr(text)
    });
    registerScreenCommand(program, io);
    program.commands[0]?.outputHelp();
    const help = captured.text();
    expect(help).toContain('screen');
    expect(help).toContain('<action>');
    expect(help).toContain('--allow-external');
    expect(help).toContain('--no-upload');
    expect(help).toContain('capture Clipy screen-recording evidence');
  });
});
