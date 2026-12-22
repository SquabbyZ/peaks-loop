// tests/unit/cli/commands/quality-testcase-generate-command.test.ts
//
// Branch-focused coverage for `peaks quality testcases generate|revise`:
// input validation, threshold bounds, unsafe paths, missing files, malformed
// API specs, JSON and plain output, pass / needs-supplement / reject verdicts
// and error envelopes. Knowledge-base routes live in the sibling knowledge
// test. All filesystem work happens under os.tmpdir().
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { Command } from 'commander';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { registerQualityCommands } from '../../../../src/cli/commands/quality-commands.js';

declareDimensions('tests/unit/cli/commands/quality-testcase-generate-command.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

type Envelope = {
  ok: boolean;
  command?: string;
  code?: string;
  message?: string;
  data?: {
    verdict?: string;
    total?: number;
    evidencePath?: string;
    supplements?: number;
    humanConfirmationRequired?: boolean;
    status?: string;
    coverage?: { strategies: string[] };
  };
};

type KnowledgeEvidence = {
  knowledge?: { status?: string; matched?: Array<{ path: string }> } | null;
  requirement?: { apiSpecProvided: boolean; diffProvided: boolean; diffLines: number };
};

const SIMPLE_REQUIREMENT = '# Simple\n\nA thing happens.';

const REQUIREMENT = [
  '# Login API',
  '',
  'POST /login',
  '',
  'The username has a max length of 10 characters.',
  'states: draft, active, archived',
  '',
  'The UI page has a login form; performance latency matters.'
].join('\n');

const WEAK = [
  '| id | title | preconditions | steps | expected result | assertions | tags | priority |',
  '| --- | --- | --- | --- | --- | --- | --- | --- |',
  '| T1 | Login works | none | open the page | ok | 正常即可 | C01 | P1 |'
].join('\n');

const ws = withTmpWorkspacePerTest('peaks-testcase-generate-command-');

afterEach(() => {
  process.exitCode = undefined;
});

function writeAt(root: string, relativePath: string, content: string): void {
  const full = join(root, relativePath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content, 'utf8');
}

type CliRun = {
  exitCode: number | undefined;
  stdout: string;
  stderr: string;
};

async function runCli(
  args: string[],
  opts: { json?: boolean; project?: string } = {}
): Promise<CliRun> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  program.configureOutput({
    writeOut: (text) => io.stdout(text),
    writeErr: (text) => io.stderr(text)
  });
  registerQualityCommands(program, io);
  const full = [...args];
  if (opts.project !== undefined) full.push('--project', opts.project);
  if (opts.json !== false) full.push('--json');
  await program.parseAsync(full, { from: 'user' });
  return {
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : undefined,
    stdout: captured.text(),
    stderr: captured.stderrText()
  };
}

async function runJson(
  args: string[],
  opts: { project?: string } = {}
): Promise<{ exitCode: number | undefined; parsed: Envelope }> {
  const result = await runCli(args, opts);
  return { exitCode: result.exitCode, parsed: JSON.parse(result.stdout) as Envelope };
}

function evidenceOf(root: string, evidencePath: string | undefined): KnowledgeEvidence {
  if (evidencePath === undefined) throw new Error('expected an evidence path');
  return JSON.parse(readFileSync(join(root, evidencePath), 'utf8')) as KnowledgeEvidence;
}

describe('(behavior) generate verdicts and threshold bounds', () => {
  it('when generate runs with a valid requirement, should pass and exit 0', async () => {
    // given: a requirement file in the temporary project
    // when: generate runs without an explicit project (cwd default)
    // then: the set passes, evidence is written and the confirmation flag is set
    const root = ws().path;
    writeAt(root, 'req.md', REQUIREMENT);
    const { exitCode, parsed } = await runJson([
      'quality',
      'testcases',
      'generate',
      '--input',
      'req.md'
    ]);
    expect(exitCode).toBe(0);
    expect(parsed.ok).toBe(true);
    expect(parsed.command).toBe('quality.testcases.generate');
    expect(parsed.data?.verdict).toBe('pass');
    expect(parsed.data?.humanConfirmationRequired).toBe(true);
    expect(parsed.data?.supplements).toBe(0);
    expect(readFileSync(join(root, parsed.data?.evidencePath ?? ''), 'utf8')).toContain(
      '"schemaVersion": "quality-testcase-generation/1"'
    );
  });

  it('when generate uses the minimum threshold explicitly, should still pass', async () => {
    // given: a requirement and the lowest allowed threshold
    // when: generate runs with --threshold 70 and an explicit project
    // then: the threshold is accepted and the verdict passes
    const root = ws().path;
    writeAt(root, 'req.md', REQUIREMENT);
    const { exitCode, parsed } = await runJson(
      ['quality', 'testcases', 'generate', '--input', 'req.md', '--threshold', '70'],
      { project: root }
    );
    expect(exitCode).toBe(0);
    expect(parsed.data?.verdict).toBe('pass');
  });

  it('when generate uses the maximum threshold, should exit 2 with needs supplement', async () => {
    // given: a minimal requirement scoring below 100 and the highest threshold
    // when: generate runs with --threshold 100
    // then: the below-threshold result fails with the supplement verdict code
    const root = ws().path;
    writeAt(root, 'req.md', SIMPLE_REQUIREMENT);
    const { exitCode, parsed } = await runJson([
      'quality',
      'testcases',
      'generate',
      '--input',
      'req.md',
      '--threshold',
      '100'
    ]);
    expect(exitCode).toBe(2);
    expect(parsed.ok).toBe(false);
    expect(parsed.code).toBe('QUALITY_TESTCASES_NEEDS_SUPPLEMENT');
    expect(parsed.message).toContain('originals kept');
    expect(parsed.data?.verdict).toBe('needs-supplement');
  });

  it('when generate receives invalid thresholds, should exit 2 with threshold invalid', async () => {
    // given: non-integer and out-of-range threshold values
    // when: generate runs with each threshold
    // then: every call is refused with the threshold error code
    const root = ws().path;
    writeAt(root, 'req.md', REQUIREMENT);
    for (const value of ['abc', '69', '101']) {
      const { exitCode, parsed } = await runJson([
        'quality',
        'testcases',
        'generate',
        '--input',
        'req.md',
        '--threshold',
        value
      ]);
      expect(exitCode).toBe(2);
      expect(parsed.code).toBe('QUALITY_TESTCASE_THRESHOLD_INVALID');
      expect(parsed.message).toContain('between 70 and 100');
    }
  });

  it('when generate omits the json flag, should print the summary as plain JSON', async () => {
    // given: a valid requirement in the temporary project
    // when: generate runs without --json
    // then: the data payload is printed and the exit code is 0
    const root = ws().path;
    writeAt(root, 'req.md', REQUIREMENT);
    const result = await runCli(['quality', 'testcases', 'generate', '--input', 'req.md'], {
      json: false
    });
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('"verdict": "pass"');
  });
});

describe('(behavior) generate input validation and error envelopes', () => {
  it('when the input path is empty, should exit 2 with input required', async () => {
    // given: an empty --input value
    // when: generate runs
    // then: the command reports the missing input code
    const { exitCode, parsed } = await runJson(['quality', 'testcases', 'generate', '--input', '']);
    expect(exitCode).toBe(2);
    expect(parsed.code).toBe('QUALITY_TESTCASE_INPUT_REQUIRED');
    expect(parsed.message).toContain('--input is required');
  });

  it('when the diff path escapes the project, should exit 2 with path unsafe', async () => {
    // given: a requirement and a diff path pointing outside the project
    // when: generate runs
    // then: the diff flag is named in the refusal message
    const root = ws().path;
    writeAt(root, 'req.md', REQUIREMENT);
    const { exitCode, parsed } = await runJson([
      'quality',
      'testcases',
      'generate',
      '--input',
      'req.md',
      '--diff',
      '../outside.diff'
    ]);
    expect(exitCode).toBe(2);
    expect(parsed.code).toBe('QUALITY_TESTCASE_PATH_UNSAFE');
    expect(parsed.message).toBe('--diff must stay inside the project');
  });

  it('when the input file is missing, should exit 2 with the generic error code', async () => {
    // given: a project without the requested input file
    // when: generate runs
    // then: the non-domain filesystem error maps to the generic generate code
    const { exitCode, parsed } = await runJson([
      'quality',
      'testcases',
      'generate',
      '--input',
      'missing.md'
    ]);
    expect(exitCode).toBe(2);
    expect(parsed.code).toBe('QUALITY_TESTCASE_GENERATE_ERROR');
    expect(parsed.data?.status).toBe('not-run');
  });

  it('when the API spec is malformed JSON, should exit 2 with the generic error code', async () => {
    // given: a requirement and a malformed API spec JSON file
    // when: generate runs
    // then: parsing fails into the generic generate error envelope
    const root = ws().path;
    writeAt(root, 'req.md', REQUIREMENT);
    writeAt(root, 'bad.json', '{not valid json');
    const { exitCode, parsed } = await runJson([
      'quality',
      'testcases',
      'generate',
      '--input',
      'req.md',
      '--api-spec',
      'bad.json'
    ]);
    expect(exitCode).toBe(2);
    expect(parsed.code).toBe('QUALITY_TESTCASE_GENERATE_ERROR');
  });

  it('when a valid API spec and diff are supplied, should record them in evidence', async () => {
    // given: a valid requirement, API spec and diff file inside the project
    // when: generate runs
    // then: the evidence marks both inputs provided and counts the diff lines
    const root = ws().path;
    writeAt(root, 'req.md', REQUIREMENT);
    writeAt(root, 'api.json', '{"paths":{"/login":{"post":{}}}}');
    writeAt(root, 'change.diff', 'line one\nline two');
    const { exitCode, parsed } = await runJson([
      'quality',
      'testcases',
      'generate',
      '--input',
      'req.md',
      '--api-spec',
      'api.json',
      '--diff',
      'change.diff'
    ]);
    expect(exitCode).toBe(0);
    const evidence = evidenceOf(root, parsed.data?.evidencePath);
    expect(evidence.requirement?.apiSpecProvided).toBe(true);
    expect(evidence.requirement?.diffProvided).toBe(true);
    expect(evidence.requirement?.diffLines).toBe(2);
  });
});

describe('(behavior) revise verdicts and error envelopes', () => {
  it('when a weak case set is revised, should exit 2 with the reject code', async () => {
    // given: a weak case Markdown file scoring below 70
    // when: revise runs
    // then: the score rejects the set and the envelope carries the reject code
    const root = ws().path;
    writeAt(root, 'weak.md', WEAK);
    const { exitCode, parsed } = await runJson([
      'quality',
      'testcases',
      'revise',
      '--input',
      'weak.md'
    ]);
    expect(exitCode).toBe(2);
    expect(parsed.code).toBe('QUALITY_TESTCASES_REJECT');
    expect(parsed.data?.verdict).toBe('reject');
  });

  it('when an empty case file is revised, should exit 2 with the empty case error', async () => {
    // given: an empty case Markdown file
    // when: revise runs
    // then: the input error code is passed through to the envelope
    const root = ws().path;
    writeAt(root, 'empty.md', '');
    const { exitCode, parsed } = await runJson([
      'quality',
      'testcases',
      'revise',
      '--input',
      'empty.md'
    ]);
    expect(exitCode).toBe(2);
    expect(parsed.code).toBe('QUALITY_TESTCASES_EMPTY');
  });

  it('when a generated case set is revised, should pass and exit 0', async () => {
    // given: the Markdown generated from a passing requirement
    // when: revise scores that Markdown
    // then: the revision passes and exits 0
    const root = ws().path;
    writeAt(root, 'req.md', REQUIREMENT);
    const generated = await runJson(['quality', 'testcases', 'generate', '--input', 'req.md']);
    const markdownPath = join(
      root,
      (generated.parsed.data?.evidencePath ?? '').replace(/\.json$/, '.md')
    );
    const markdown = readFileSync(markdownPath, 'utf8');
    writeAt(root, 'cases.md', markdown);
    const { exitCode, parsed } = await runJson(
      ['quality', 'testcases', 'revise', '--input', 'cases.md', '--threshold', '70'],
      { project: root }
    );
    expect(exitCode).toBe(0);
    expect(parsed.command).toBe('quality.testcases.revise');
    expect(parsed.data?.verdict).toBe('pass');
  });

  it('when a near-complete case set is revised at threshold 100, should report needs supplement', async () => {
    // given: a minimal generated case set scoring 98 and the maximum threshold
    // when: revise runs with --threshold 100
    // then: the verdict is needs-supplement and the exit code is 2
    const root = ws().path;
    writeAt(root, 'req.md', SIMPLE_REQUIREMENT);
    const generated = await runJson(['quality', 'testcases', 'generate', '--input', 'req.md']);
    const markdownPath = join(
      root,
      (generated.parsed.data?.evidencePath ?? '').replace(/\.json$/, '.md')
    );
    writeAt(root, 'cases.md', readFileSync(markdownPath, 'utf8'));
    const { exitCode, parsed } = await runJson([
      'quality',
      'testcases',
      'revise',
      '--input',
      'cases.md',
      '--threshold',
      '100'
    ]);
    expect(exitCode).toBe(2);
    expect(parsed.code).toBe('QUALITY_TESTCASES_NEEDS_SUPPLEMENT');
    expect(parsed.data?.verdict).toBe('needs-supplement');
  });

  it('when revise omits the json flag, should print the failure on stderr', async () => {
    // given: a weak case file and no --json flag
    // when: revise runs
    // then: the error code is printed to stderr and the exit code is 2
    const root = ws().path;
    writeAt(root, 'weak.md', WEAK);
    const result = await runCli(['quality', 'testcases', 'revise', '--input', 'weak.md'], {
      json: false
    });
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain('QUALITY_TESTCASES_');
  });

  it('when revise reads a missing file, should exit 2 with the generic revise code', async () => {
    // given: a project without the requested case file
    // when: revise runs
    // then: the filesystem error maps to the generic revise error code
    const { exitCode, parsed } = await runJson([
      'quality',
      'testcases',
      'revise',
      '--input',
      'missing.md'
    ]);
    expect(exitCode).toBe(2);
    expect(parsed.code).toBe('QUALITY_TESTCASE_REVISE_ERROR');
  });

  it('when revise reads a path outside the project, should exit 2 with path unsafe', async () => {
    // given: a case path that escapes the project
    // when: revise runs
    // then: the input flag is named in the refusal message
    const { exitCode, parsed } = await runJson([
      'quality',
      'testcases',
      'revise',
      '--input',
      '../outside.md'
    ]);
    expect(exitCode).toBe(2);
    expect(parsed.code).toBe('QUALITY_TESTCASE_PATH_UNSAFE');
    expect(parsed.message).toBe('--input must stay inside the project');
  });

  it('when revise receives an invalid threshold, should exit 2 with threshold invalid', async () => {
    // given: a weak case file and an out-of-range threshold
    // when: revise runs with --threshold 101
    // then: the threshold error code is returned
    const root = ws().path;
    writeAt(root, 'weak.md', WEAK);
    const { exitCode, parsed } = await runJson([
      'quality',
      'testcases',
      'revise',
      '--input',
      'weak.md',
      '--threshold',
      '101'
    ]);
    expect(exitCode).toBe(2);
    expect(parsed.code).toBe('QUALITY_TESTCASE_THRESHOLD_INVALID');
  });
});
