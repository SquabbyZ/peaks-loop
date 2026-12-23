// tests/unit/cli/commands/impact-commands.test.ts
//
// `peaks impact scan` and `peaks impact must-check` through their registered
// Commander commands: file-list parsing and trimming, empty-input refusal,
// projects passed explicitly or resolved from cwd, JSON and text rendering,
// and the two must-check next-action branches.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import { registerImpactCommands } from '../../../../src/cli/commands/impact-commands.js';

declareDimensions('tests/unit/cli/commands/impact-commands.test.ts', [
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

const roots: string[] = [];
let savedExitCode: typeof process.exitCode;
let previousCwd: string;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  previousCwd = process.cwd();
});

afterEach(() => {
  process.chdir(previousCwd);
  process.exitCode = savedExitCode;
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

function makeDir(prefix = 'peaks-impact-cmd-'): string {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), prefix)));
  roots.push(root);
  return root;
}

async function runImpact(args: readonly string[]): Promise<CapturedIo> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerImpactCommands(program, io);
  await program.parseAsync(['impact', ...args], { from: 'user' });
  return captured;
}

function envelopeOf(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

async function withCwd<T>(dir: string, fn: () => Promise<T>): Promise<T> {
  process.chdir(dir);
  try {
    return await fn();
  } finally {
    process.chdir(previousCwd);
  }
}

describe('(behavior) impact scan parsing and report shape', () => {
  it('when --files has blanks and spaces, should trim, drop blanks and report affected flows', async () => {
    // given: an explicit project and a comma list with blank entries and padding
    // when: impact scan runs in JSON mode
    // then: only trimmed paths reach the report and the matched flows are listed
    const root = makeDir();
    const captured = await runImpact([
      'scan',
      '--files',
      ' src/auth/login.ts , , src/orders/checkout/submit.ts ',
      '--project',
      root,
      '--json'
    ]);
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('impact.scan');
    expect(envelope.data.projectRoot).toBe(root);
    const report = envelope.data.report as {
      changedFiles: string[];
      affectedFlows: Array<{ name: string }>;
      warnings: string[];
    };
    expect(report.changedFiles).toEqual(['src/auth/login.ts', 'src/orders/checkout/submit.ts']);
    expect(report.affectedFlows.map((flow) => flow.name)).toEqual(
      expect.arrayContaining(['权限校验', '登录流程', '订单/交易'])
    );
    expect(report.warnings).toEqual([]);
    expect(envelope.warnings).toEqual([]);
    expect(envelope.nextActions).toEqual([]);
    expect(process.exitCode).toBe(0);
  });

  it('when --files is only blanks, should refuse INVALID_INPUT in JSON and text modes', async () => {
    // given: an explicit project and a comma list that contains no file paths
    // when: impact scan runs in JSON mode and then without --json
    // then: JSON carries the envelope and text mode writes the same refusal to stderr
    const root = makeDir();
    const captured = await runImpact(['scan', '--files', ' , ', '--project', root, '--json']);
    const envelope = envelopeOf(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'impact.scan',
      code: 'INVALID_INPUT',
      message: 'no files provided (--files)',
      data: { projectRoot: root }
    });
    expect(envelope.nextActions).toEqual(['Pass --files with at least one file path.']);
    expect(process.exitCode).toBe(0);

    const textRun = await runImpact(['scan', '--files', ' , ', '--project', root]);
    expect(textRun.stdout).toEqual([]);
    expect(textRun.stderrText()).toContain('INVALID_INPUT: no files provided (--files)');
    expect(textRun.stderrText()).toContain('- Pass --files with at least one file path.');
    expect(process.exitCode).toBe(0);
  });

  it('when impact scan runs without --json, should print the data block to stdout', async () => {
    // given: an explicit project and one changed file
    // when: impact scan runs in text mode
    // then: stdout carries the JSON data block and nothing is written to stderr
    const root = makeDir();
    const captured = await runImpact(['scan', '--files', 'src/auth/login.ts', '--project', root]);
    const data = JSON.parse(captured.text()) as Record<string, unknown>;
    expect(data.projectRoot).toBe(root);
    expect(captured.stderrText()).toBe('');
    expect(process.exitCode).toBe(0);
  });
});

describe('(integration) project-root resolution when --project is omitted', () => {
  it('when cwd is inside a git-marked project, should use that project root', async () => {
    // given: a temp root with a .git directory and a nested cwd
    // when: impact scan runs without --project
    // then: the envelope reports the git-marked root as projectRoot
    const root = makeDir();
    mkdirSync(join(root, '.git'));
    const nested = join(root, 'src', 'nested');
    mkdirSync(nested, { recursive: true });
    const captured = await withCwd(nested, () =>
      runImpact(['scan', '--files', 'src/auth/login.ts', '--json'])
    );
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(String(envelope.data.projectRoot).toLowerCase()).toBe(resolve(root).toLowerCase());
  });

  it('when cwd has no marker, should fall back to the cwd itself', async () => {
    // given: a bare temp directory with no git or peaks marker
    // when: impact scan runs without --project
    // then: the envelope reports the cwd as projectRoot
    const bare = makeDir();
    const captured = await withCwd(bare, () =>
      runImpact(['scan', '--files', 'src/auth/login.ts', '--json'])
    );
    const envelope = envelopeOf(captured);
    expect(String(envelope.data.projectRoot).toLowerCase()).toBe(resolve(bare).toLowerCase());
    expect(process.exitCode).toBe(0);
  });
});

describe('(behavior) impact must-check branches', () => {
  it('when changed files match a flow, should return must-check items and the pipe hint', async () => {
    // given: an explicit project and a file in the auth flow
    // when: impact must-check runs in JSON mode
    // then: items are non-empty and the next action tells how to register them
    const root = makeDir();
    const captured = await runImpact([
      'must-check',
      '--files',
      'src/auth/login.ts',
      '--project',
      root,
      '--json'
    ]);
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('impact.must-check');
    expect(envelope.data.projectRoot).toBe(root);
    expect(Number(envelope.data.count)).toBeGreaterThan(0);
    expect((envelope.data.items as unknown[]).length).toBe(Number(envelope.data.count));
    expect(envelope.nextActions).toEqual([
      'Pipe into `peaks smoke add-path` to register these as regression paths.'
    ]);
  });

  it('when changed files match no flow, should report zero items and the empty hint', async () => {
    // given: an explicit project and a file outside every default flow pattern
    // when: impact must-check runs in text mode
    // then: the data block has count 0 and stdout carries the no-items next action
    const root = makeDir();
    const captured = await runImpact([
      'must-check',
      '--files',
      'docs/readme.md',
      '--project',
      root
    ]);
    const data = JSON.parse(captured.stdout[0] ?? '{}') as {
      projectRoot: string;
      count: number;
      items: unknown[];
    };
    expect(data.projectRoot).toBe(root);
    expect(data.count).toBe(0);
    expect(data.items).toEqual([]);
    expect(captured.text()).toContain('next: No must-check items generated for the given changes.');
    expect(captured.stderrText()).toBe('');
  });

  it('when --files is empty for must-check, should refuse with the must-check command code', async () => {
    // given: an explicit project and an empty comma list
    // when: impact must-check runs in JSON mode
    // then: the failure envelope is scoped to impact.must-check with INVALID_INPUT
    const root = makeDir();
    const captured = await runImpact(['must-check', '--files', ',', '--project', root, '--json']);
    const envelope = envelopeOf(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'impact.must-check',
      code: 'INVALID_INPUT',
      data: { projectRoot: root }
    });
    expect(envelope.nextActions).toEqual(['Pass --files with at least one file path.']);
  });
});
