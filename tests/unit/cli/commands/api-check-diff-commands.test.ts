// tests/unit/cli/commands/api-check-diff-commands.test.ts
//
// P6 (`api-db-standards`): `peaks api check --diff <base> <head>` classifies
// every difference between two evaluated OpenAPI documents. A breaking change
// exits 1 with a stable `DIFF001`–`DIFF009` code; a purely additive change
// exits 0 and is labelled 兼容变更 (compatible change); an unevaluable side
// exits 2 and NEVER prints "no breaking changes".
//
// Dimensions: render (help + human text), behavior (the service's code set),
// integration (the CLI exit codes and envelopes against real fixture files),
// a11y (the refusal text a producer acts on).

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Command, CommanderError } from 'commander';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { registerApiCheckCommands } from '../../../../src/cli/commands/api-check-commands.js';
import { checkApiDiff } from '../../../../src/services/api-check/api-check-diff.js';
import { API_DIFF_RULE_IDS } from '../../../../src/services/api-check/api-check-types.js';

declareDimensions(
  'tests/unit/cli/commands/api-check-diff-commands.test.ts',
  ['render', 'behavior', 'integration', 'a11y'],
  []
);

const FIXTURES = fileURLToPath(new URL('../../../fixtures/api-check/diff/', import.meta.url));
const BASE = join(FIXTURES, 'base.yaml');
const BREAKING_HEAD = join(FIXTURES, 'breaking-head.yaml');
const COMPATIBLE_HEAD = join(FIXTURES, 'compatible-head.yaml');

type DiffEnvelope = {
  ok: boolean;
  code?: string;
  data: {
    breaking?: Array<{ code: string; location: string; field: string | null }>;
    compatible?: Array<{ kind: string; location: string; message: string }>;
    rulesEvaluated?: string[];
  };
  nextActions: string[];
};

function newProgram(io: { stdout(s: string): void; stderr(s: string): void }): Command {
  const program = new Command();
  registerApiCheckCommands(program, io);
  return program;
}

async function runJson(
  projectRoot: string,
  args: readonly string[]
): Promise<{ exitCode: number | undefined; parsed: DiffEnvelope }> {
  const { io, captured } = makeCapturedIo();
  await newProgram(io).parseAsync([...args, '--project', projectRoot, '--json'], {
    from: 'user'
  });
  return {
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : undefined,
    parsed: JSON.parse(captured.text()) as DiffEnvelope
  };
}

afterEach(() => {
  process.exitCode = undefined;
});

describe('Scenario: behavior — the service classifies each breaking class once', () => {
  it('when the breaking fixture pair is diffed, should emit every DIFF code exactly once', () => {
    // given: a base document and a head that breaks one instance of each class
    // when: the diff service runs
    // then: the reason-code set is exactly DIFF001–DIFF009, no duplicates
    const report = checkApiDiff({
      projectRoot: FIXTURES,
      basePath: BASE,
      headPath: BREAKING_HEAD
    });
    const codes = report.breaking.map((entry) => entry.code);
    expect(new Set(codes)).toEqual(new Set(API_DIFF_RULE_IDS));
    expect(codes).toHaveLength(API_DIFF_RULE_IDS.length);
    expect(report.compatible).toEqual([]);
  });

  it('when the compatible fixture pair is diffed, should report additions and no breaking change', () => {
    // given: a head that only adds an endpoint, optional fields, an enum value and a status
    // when: the diff service runs
    // then: nothing is breaking and each addition is classified
    const report = checkApiDiff({
      projectRoot: FIXTURES,
      basePath: BASE,
      headPath: COMPATIBLE_HEAD
    });
    expect(report.breaking).toEqual([]);
    const kinds = report.compatible.map((entry) => entry.kind);
    expect(kinds).toContain('new-endpoint');
    expect(kinds).toContain('new-optional-response-field');
    expect(kinds).toContain('new-optional-request-field');
    expect(kinds).toContain('new-error-code');
    expect(kinds).toContain('new-enum-value');
  });
});

describe('Scenario: integration — the CLI exit code and envelope', () => {
  const ws = withTmpWorkspacePerTest('peaks-api-diff-cli-');

  it('when a breaking pair is diffed, should exit 1 with API_CHECK_DIFF_BREAKING', async () => {
    // given: the breaking fixture pair
    // when: the checker runs with --diff --json
    // then: exit 1 and every DIFF code is in the envelope
    const { exitCode, parsed } = await runJson(ws().path, [
      'api',
      'check',
      '--diff',
      BASE,
      BREAKING_HEAD
    ]);
    expect(exitCode).toBe(1);
    expect(parsed.ok).toBe(false);
    expect(parsed.code).toBe('API_CHECK_DIFF_BREAKING');
    expect([...new Set((parsed.data.breaking ?? []).map((entry) => entry.code))]).toEqual(
      expect.arrayContaining([...API_DIFF_RULE_IDS])
    );
  });

  it('when a compatible pair is diffed, should exit 0 and label the compatible change', async () => {
    // given: the compatible fixture pair
    // when: the checker runs with --diff --json
    // then: exit 0 and the next actions carry the 兼容变更 marker
    const { exitCode, parsed } = await runJson(ws().path, [
      'api',
      'check',
      '--diff',
      BASE,
      COMPATIBLE_HEAD
    ]);
    expect(exitCode).toBe(0);
    expect(parsed.ok).toBe(true);
    expect(parsed.code).toBe('API_CHECK_DIFF_OK');
    expect(parsed.nextActions.join('\n')).toContain('兼容变更 (compatible change)');
  });

  it('when the base document is missing, should exit 2 and never claim no breaking change', async () => {
    // given: a base path that does not exist
    // when: the checker runs with --diff
    // then: exit 2 with API_CHECK_UNEVALUABLE and no "no breaking" verdict
    const missing = join(ws().path, 'no-such-base.yaml');
    const { exitCode, parsed } = await runJson(ws().path, [
      'api',
      'check',
      '--diff',
      missing,
      BREAKING_HEAD
    ]);
    expect(exitCode).toBe(2);
    expect(parsed.code).toBe('API_CHECK_UNEVALUABLE');
    expect(JSON.stringify(parsed)).not.toContain('No breaking changes');
    expect(JSON.stringify(parsed)).not.toContain('无破坏性变更');
  });

  it('when the head document cannot be parsed, should exit 2 rather than compare half a pair', async () => {
    // given: a syntactically broken head document
    // when: the checker runs with --diff
    // then: the unevaluable code is reported, not a clean diff
    const broken = join(ws().path, 'broken-head.yaml');
    writeFileSync(broken, 'openapi: [unterminated\n');
    const { exitCode, parsed } = await runJson(ws().path, ['api', 'check', '--diff', BASE, broken]);
    expect(exitCode).toBe(2);
    expect(parsed.code).toBe('API_CHECK_UNEVALUABLE');
  });

  it('when --diff names one path, should exit 2 with the arity refusal', async () => {
    // given: a single document path after --diff
    // when: the checker runs
    // then: the pair is unevaluable rather than silently comparing a doc to itself
    const { exitCode, parsed } = await runJson(ws().path, ['api', 'check', '--diff', BASE]);
    expect(exitCode).toBe(2);
    expect(parsed.code).toBe('API_CHECK_UNEVALUABLE');
  });
});

describe('Scenario: render — the human and help surfaces', () => {
  const ws = withTmpWorkspacePerTest('peaks-api-diff-render-');

  it('when a breaking pair is printed without --json, should name the code and the fix', async () => {
    // given: the breaking fixture pair
    // when: the checker runs without --json
    // then: the text names DIFF001 and the per-entry fix line
    const { io, captured } = makeCapturedIo();
    await newProgram(io).parseAsync(
      ['api', 'check', '--diff', BASE, BREAKING_HEAD, '--project', ws().path],
      { from: 'user' }
    );
    expect(process.exitCode).toBe(1);
    const text = captured.text();
    expect(text).toContain('DIFF001');
    expect(text).toContain('fix:');
  });

  it('when a compatible pair is printed without --json, should label it 兼容变更', async () => {
    // given: the compatible fixture pair
    // when: the checker runs without --json
    // then: the compatible change is labelled in the output
    const { io, captured } = makeCapturedIo();
    await newProgram(io).parseAsync(
      ['api', 'check', '--diff', BASE, COMPATIBLE_HEAD, '--project', ws().path],
      { from: 'user' }
    );
    expect(process.exitCode).toBe(0);
    expect(captured.text()).toContain('兼容变更 (compatible change)');
  });

  it('when --help runs, should list every DIFF code and the exit codes', async () => {
    // given: a program with exitOverride applied to every command
    // when: `api check --help` runs
    // then: the fixed diff contract is in the help text
    const { io, captured } = makeCapturedIo();
    const program = newProgram(io);
    const applyOverride = (command: Command): void => {
      command.exitOverride();
      command.configureOutput({
        writeOut: (text) => io.stdout(text),
        writeErr: (text) => io.stderr(text)
      });
      for (const child of command.commands) applyOverride(child);
    };
    applyOverride(program);

    let helpExit: number | undefined;
    try {
      await program.parseAsync(['api', 'check', '--help'], { from: 'user' });
    } catch (error) {
      if (!(error instanceof CommanderError)) throw error;
      helpExit = error.exitCode;
    }

    expect(helpExit).toBe(0);
    const text = captured.text();
    for (const code of API_DIFF_RULE_IDS) expect(text).toContain(code);
    expect(text).toContain('--diff rules:');
  });
});
