// tests/unit/cli/commands/quality-testcase-generate-cli.test.ts
//
// The internal `peaks quality testcases generate|revise` surface: a passing
// generated set exits 0, a below-threshold revision exits 2 with the verdict
// from the score, and a path outside the project is refused.

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { Command } from 'commander';
import { afterEach, describe, expect, it } from 'vitest';

import { makeCapturedIo } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { registerQualityCommands } from '../../../../src/cli/commands/quality-commands.js';

type Envelope = {
  ok: boolean;
  code?: string;
  message?: string;
  data?: {
    verdict?: string;
    total?: number;
    evidencePath?: string;
    supplements?: number;
    coverage?: { strategies: string[] };
  };
};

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

async function runJson(
  root: string,
  args: string[]
): Promise<{ exitCode: number | undefined; parsed: Envelope }> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  program.configureOutput({
    writeOut: (text) => io.stdout(text),
    writeErr: (text) => io.stderr(text)
  });
  registerQualityCommands(program, io);
  await program.parseAsync([...args, '--project', root, '--json'], { from: 'user' });
  return {
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : undefined,
    parsed: JSON.parse(captured.text()) as Envelope
  };
}

describe('peaks quality testcases CLI', () => {
  const ws = withTmpWorkspacePerTest('peaks-testcase-generate-cli-');

  afterEach(() => {
    process.exitCode = undefined;
  });

  it('when a requirement is generated, should exit 0 with a passing score and evidence', async () => {
    // given: a requirement file inside the project
    // when: generate runs
    // then: the verdict is pass, the score is at least 85 and evidence was written
    const root = ws().path;
    writeFileSync(join(root, 'req.md'), REQUIREMENT, 'utf8');
    const { exitCode, parsed } = await runJson(root, [
      'quality',
      'testcases',
      'generate',
      '--input',
      'req.md'
    ]);
    expect(exitCode).toBe(0);
    expect(parsed.ok).toBe(true);
    expect(parsed.data?.verdict).toBe('pass');
    expect(parsed.data?.total).toBeGreaterThanOrEqual(85);
    expect(parsed.data?.evidencePath).toBeTruthy();
    expect(parsed.data?.coverage?.strategies.length).toBeGreaterThanOrEqual(7);
  });

  it('when a weak set is revised, should exit 2 with the supplement verdict', async () => {
    // given: a weak case set inside the project
    // when: revise runs
    // then: the envelope is a failure, supplements were added and the exit is 2
    const root = ws().path;
    writeFileSync(join(root, 'weak.md'), WEAK, 'utf8');
    const { exitCode, parsed } = await runJson(root, [
      'quality',
      'testcases',
      'revise',
      '--input',
      'weak.md'
    ]);
    expect(exitCode).toBe(2);
    expect(parsed.ok).toBe(false);
    expect(['QUALITY_TESTCASES_REJECT', 'QUALITY_TESTCASES_NEEDS_SUPPLEMENT']).toContain(
      parsed.code
    );
    expect(parsed.data?.supplements).toBeGreaterThan(0);
  });

  it('when the input path escapes the project, should exit 2 and refuse it', async () => {
    // given: an input path outside the project
    // when: generate runs
    // then: the path is refused with a named code
    const root = ws().path;
    const { exitCode, parsed } = await runJson(root, [
      'quality',
      'testcases',
      'generate',
      '--input',
      '../outside.md'
    ]);
    expect(exitCode).toBe(2);
    expect(parsed.ok).toBe(false);
    expect(parsed.code).toBe('QUALITY_TESTCASE_PATH_UNSAFE');
  });
});
