// tests/unit/cli/commands/quality-acceptance-cli.test.ts
//
// The internal product-acceptance CLI: a proposed verdict needs human
// confirmation, an accept without coverage is refused, a confirmed decision
// exits 0, and every input path must stay inside the project.

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { Command } from 'commander';
import { afterEach, describe, expect, it } from 'vitest';

import { makeCapturedIo } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { registerQualityCommands } from '../../../../src/cli/commands/quality-commands.js';
import { generateTestCases } from '../../../../src/services/quality/quality-testcase-generate.js';

type Envelope = {
  ok: boolean;
  code?: string;
  message?: string;
  data?: {
    proposedVerdict?: string;
    decision?: string | null;
    evidencePath?: string | null;
    productSummary?: string;
  };
};

const NOW = '2026-12-13T00:00:00.000Z';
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
const CRITERIA = '- The user can log in successfully';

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

function writeInputs(root: string): void {
  writeFileSync(join(root, 'req.md'), REQUIREMENT, 'utf8');
  writeFileSync(join(root, 'ac.md'), CRITERIA, 'utf8');
}

function writeCases(root: string): void {
  const generated = generateTestCases({
    projectRoot: root,
    requirementText: REQUIREMENT,
    threshold: 85,
    now: NOW
  });
  writeFileSync(join(root, 'cases.md'), generated.markdown, 'utf8');
}

const BASE = ['quality', 'accept', '--requirement', 'req.md', '--criteria', 'ac.md'];

describe('peaks quality accept CLI', () => {
  const ws = withTmpWorkspacePerTest('peaks-acceptance-cli-');

  afterEach(() => {
    process.exitCode = undefined;
  });

  it('when no decision is confirmed, should propose the verdict and exit 2', async () => {
    // given: a covered criterion and no --confirm
    // when: accept runs
    // then: it exits 2 with the confirmation request, never an acceptance
    const root = ws().path;
    writeInputs(root);
    writeCases(root);
    const { exitCode, parsed } = await runJson(root, [...BASE, '--cases', 'cases.md']);
    expect(exitCode).toBe(2);
    expect(parsed.ok).toBe(false);
    expect(parsed.code).toBe('QUALITY_ACCEPTANCE_CONFIRMATION_REQUIRED');
    expect(parsed.data?.proposedVerdict).toBe('accept');
    expect(parsed.data?.decision).toBeNull();
  });

  it('when a human confirms accept on covered criteria, should record it and exit 0', async () => {
    // given: a covered criterion and --confirm --decision accept
    // when: accept runs
    // then: the decision is recorded and the exit is 0
    const root = ws().path;
    writeInputs(root);
    writeCases(root);
    const { exitCode, parsed } = await runJson(root, [
      ...BASE,
      '--cases',
      'cases.md',
      '--confirm',
      '--decision',
      'accept'
    ]);
    expect(exitCode).toBe(0);
    expect(parsed.ok).toBe(true);
    expect(parsed.data?.decision).toBe('accept');
    expect(parsed.data?.evidencePath).toContain('acceptance-local.json');
  });

  it('when a human confirms accept without coverage, should refuse and exit 2', async () => {
    // given: no case set and no ledger
    // when: accept runs with --confirm --decision accept
    // then: the refusal names the uncovered criteria
    const root = ws().path;
    writeInputs(root);
    const { exitCode, parsed } = await runJson(root, [
      ...BASE,
      '--confirm',
      '--decision',
      'accept'
    ]);
    expect(exitCode).toBe(2);
    expect(parsed.code).toBe('QUALITY_ACCEPTANCE_NOT_COVERED');
  });

  it('when confirm is given without a decision, should exit 2 with the decision code', async () => {
    // given: --confirm and no --decision
    // when: accept runs
    // then: it asks for accept or reject
    const root = ws().path;
    writeInputs(root);
    const { exitCode, parsed } = await runJson(root, [...BASE, '--confirm']);
    expect(exitCode).toBe(2);
    expect(parsed.code).toBe('QUALITY_ACCEPTANCE_DECISION_REQUIRED');
  });

  it('when an input path escapes the project, should refuse it', async () => {
    // given: a requirement path outside the project root
    // when: accept runs
    // then: the path guard refuses before any read
    const root = ws().path;
    writeFileSync(join(root, 'ac.md'), CRITERIA, 'utf8');
    const { exitCode, parsed } = await runJson(root, [
      'quality',
      'accept',
      '--requirement',
      '../req.md',
      '--criteria',
      'ac.md'
    ]);
    expect(exitCode).toBe(2);
    expect(parsed.code).toBe('QUALITY_ACCEPTANCE_PATH_UNSAFE');
  });

  it('when the release id looks like a traversal, should keep the evidence inside the project', async () => {
    // given: a release id with parent segments and a covered case set
    // when: accept records a reject decision
    // then: the evidence path is one safe segment under the project
    const root = ws().path;
    writeInputs(root);
    writeCases(root);
    const { exitCode, parsed } = await runJson(root, [
      ...BASE,
      '--cases',
      'cases.md',
      '--release',
      'a/../../../../qa-accept-escape-check',
      '--confirm',
      '--decision',
      'reject'
    ]);
    expect(exitCode).toBe(0);
    const path = parsed.data?.evidencePath ?? '';
    expect(path.startsWith('.peaks/')).toBe(true);
    expect(path).not.toMatch(/\.\.[/\\]/);
    expect(join(root, path).startsWith(root)).toBe(true);
  });

  it('when a human rejects a gap, should record the reject and exit 0', async () => {
    // given: no coverage and --confirm --decision reject
    // when: accept runs
    // then: the reject decision is recorded
    const root = ws().path;
    writeInputs(root);
    const { exitCode, parsed } = await runJson(root, [
      ...BASE,
      '--confirm',
      '--decision',
      'reject'
    ]);
    expect(exitCode).toBe(0);
    expect(parsed.ok).toBe(true);
    expect(parsed.data?.decision).toBe('reject');
    expect(parsed.data?.productSummary).toContain('未核对');
  });
});
