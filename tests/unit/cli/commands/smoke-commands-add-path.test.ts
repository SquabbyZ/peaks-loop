// tests/unit/cli/commands/smoke-commands-add-path.test.ts
//
// `peaks smoke add-path`: project-root resolution, source normalisation,
// optional category, state persistence and both JSON/human envelopes.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import { registerSmokeAddPath } from '../../../../src/cli/commands/smoke-commands-add-path.js';

declareDimensions('tests/unit/cli/commands/smoke-commands-add-path.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

type Envelope = {
  ok: boolean;
  command: string;
  data: {
    projectRoot: string;
    added: { id: string; name: string; source: string };
    total: number;
  };
  nextActions: string[];
};

type StoredState = {
  version: number;
  paths: Array<{ id: string; name: string; source: string; category?: string; status: string }>;
};

const roots: string[] = [];
let savedExitCode: typeof process.exitCode;
let savedCwd = '';

function makeRoot(): string {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'peaks-smoke-add-path-')));
  roots.push(root);
  return root;
}

function readState(root: string): StoredState {
  return JSON.parse(readFileSync(join(root, '.peaks', 'smoke-paths.json'), 'utf8')) as StoredState;
}

async function runAddPath(
  args: readonly string[],
  options: { cwd?: string; withJson?: boolean } = {}
): Promise<{ captured: CapturedIo; exitCode: number | undefined }> {
  const original = process.cwd();
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  registerSmokeAddPath(program.command('smoke'), io);
  process.exitCode = undefined;
  if (options.cwd !== undefined) process.chdir(options.cwd);
  try {
    const argv = ['smoke', 'add-path', ...args, ...(options.withJson === false ? [] : ['--json'])];
    await program.parseAsync(argv, { from: 'user' });
    return {
      captured,
      exitCode: typeof process.exitCode === 'number' ? process.exitCode : undefined
    };
  } finally {
    process.chdir(original);
  }
}

function parseEnvelope(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

beforeEach(() => {
  savedExitCode = process.exitCode;
  savedCwd = process.cwd();
});

afterEach(() => {
  process.exitCode = savedExitCode;
  if (process.cwd() !== savedCwd) process.chdir(savedCwd);
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

describe('Scenario: behavior — source, category and state persistence', () => {
  it('when a valid source and category are supplied, should store both on the path', async () => {
    // given: a throwaway project root and the boss-stated source
    // when: smoke add-path runs with --category
    // then: the persisted path carries the source and category
    const root = makeRoot();
    const { captured } = await runAddPath([
      '--name',
      'Login Flow',
      '--source',
      'boss-stated',
      '--category',
      'auth',
      '--project',
      root
    ]);
    const envelope = parseEnvelope(captured);
    expect(envelope.data.added).toEqual({
      id: 'login-flow',
      name: 'Login Flow',
      source: 'boss-stated'
    });
    expect(envelope.data.total).toBe(1);
    expect(readState(root).paths[0]).toMatchObject({
      id: 'login-flow',
      source: 'boss-stated',
      category: 'auth',
      status: 'pending'
    });
  });

  it('when the source is unknown, should normalise it to manual', async () => {
    // given: a project root and an unrecognised --source value
    // when: smoke add-path runs
    // then: the stored source falls back to manual and category is omitted
    const root = makeRoot();
    const { captured } = await runAddPath([
      '--name',
      'Checkout',
      '--source',
      'made-up',
      '--project',
      root
    ]);
    const envelope = parseEnvelope(captured);
    expect(envelope.data.added.source).toBe('manual');
    const stored = readState(root).paths[0];
    expect(stored?.category).toBeUndefined();
  });

  it('when the same name is added twice, should replace the previous entry', async () => {
    // given: an existing smoke state with the login-flow id
    // when: smoke add-path adds that name again
    // then: the id is replaced rather than duplicated
    const root = makeRoot();
    mkdirSync(join(root, '.peaks'), { recursive: true });
    writeFileSync(
      join(root, '.peaks', 'smoke-paths.json'),
      JSON.stringify({
        version: 1,
        paths: [{ id: 'login-flow', name: 'Old', source: 'manual', status: 'pass', history: [] }]
      }),
      'utf8'
    );
    const { captured } = await runAddPath(['--name', 'Login Flow', '--project', root]);
    expect(parseEnvelope(captured).data.total).toBe(1);
    expect(readState(root).paths[0]?.name).toBe('Login Flow');
  });
});

describe('Scenario: integration — project root resolution', () => {
  it('when --project is omitted inside a git project, should resolve the enclosing root', async () => {
    // given: a project root with .git and a nested working directory
    // when: smoke add-path runs from the nested directory without --project
    // then: the state is written at the project root
    const root = makeRoot();
    mkdirSync(join(root, '.git'));
    const nested = join(root, 'packages', 'web');
    mkdirSync(nested, { recursive: true });
    const { captured } = await runAddPath(['--name', 'Nested Path'], { cwd: nested });
    expect(parseEnvelope(captured).data.projectRoot).toBe(root);
    expect(readState(root).paths).toHaveLength(1);
  });

  it('when no project marker exists, should fall back to the current directory', async () => {
    // given: a bare temp directory with no .git, package.json or .peaks marker
    // when: smoke add-path runs without --project
    // then: the current directory is used as the project root
    const root = makeRoot();
    const { captured } = await runAddPath(['--name', 'Bare Path'], { cwd: root });
    const envelope = parseEnvelope(captured);
    expect(envelope.data.projectRoot).toBe(root);
    expect(readState(root).paths).toHaveLength(1);
  });
});

describe('Scenario: render and a11y — envelope and follow-up hint', () => {
  it('when --json is set, should print the success envelope with the run hint', async () => {
    // given: a temp project
    // when: smoke add-path runs with --json
    // then: the JSON envelope names the command and the follow-up hint
    const root = makeRoot();
    const { captured, exitCode } = await runAddPath(['--name', 'Home', '--project', root]);
    const envelope = parseEnvelope(captured);
    expect(exitCode).toBeUndefined();
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('smoke.add-path');
    expect(envelope.nextActions[0]).toContain('peaks smoke run --record home:pass');
  });

  it('when --json is omitted, should print the human data block and next line', async () => {
    // given: a temp project and a human-mode invocation
    // when: smoke add-path runs without --json
    // then: stdout holds the data JSON plus the next action line
    const root = makeRoot();
    const { captured } = await runAddPath(['--name', 'Human Path', '--project', root], {
      withJson: false
    });
    expect(captured.text()).toContain('"name": "Human Path"');
    expect(captured.text()).toContain('next: Run `peaks smoke run --record human-path:pass`');
    expect(captured.stderr).toEqual([]);
  });
});
