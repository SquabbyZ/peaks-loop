// tests/unit/cli/commands/loop-eval-workflow-commands-catch.test.ts
//
// `peaks workflow run|graph|lint`: the three catch reporters (a workflow path
// that is a directory makes resolution throw) and project-root resolution when
// `--project` is omitted (git-discovered root, cwd fallback).
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';

declareDimensions('tests/unit/cli/commands/loop-eval-workflow-commands-catch.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const fakeHome = vi.hoisted(() => ({ path: '' }));

vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>();
  return { ...actual, homedir: () => fakeHome.path };
});

import { registerWorkflowEvalWorkflowCommands } from '../../../../src/cli/commands/loop-eval-workflow-commands.js';

const roots: string[] = [];

beforeEach(() => {
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = 0;
  fakeHome.path = '';
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

function makeDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  roots.push(dir);
  return dir;
}

function makeWorkspace(): { root: string; home: string } {
  const root = makeDir('peaks-wf-catch-root-');
  const home = makeDir('peaks-wf-catch-home-');
  fakeHome.path = home;
  return { root, home };
}

function writeWorkflow(root: string, id: string, content: string): string {
  const dir = join(root, '.peaks', 'workflows');
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${id}.yaml`);
  writeFileSync(path, content, 'utf8');
  return path;
}

function validYaml(id: string): string {
  return [
    `id: ${id}`,
    'schemaVersion: 1',
    `label: ${id} label`,
    'description: test workflow',
    'phases:',
    '  - id: plan',
    '    role: peaks-rd',
    '    promptTemplate: do the plan',
    '    gates: [Gate A1]',
    '    outputContract: [plan.md]',
    'gates:',
    '  - id: Gate A1',
    '    sopId: sop-1',
    'evaluators:',
    '  - type: karpathy',
    '    gate: Gate A1',
    '    scope: src/',
    'contextSnapshot:',
    '  files:',
    '    - README.md',
    '  memory: []',
    'budget:',
    '  tokens: 100',
    '  wallSeconds: 30',
    '  cycles: 2'
  ].join('\n');
}

async function runWorkflow(args: readonly string[]): Promise<CapturedIo> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerWorkflowEvalWorkflowCommands(program, io);
  await program.parseAsync(['workflow', ...args], { from: 'user' });
  return captured;
}

function parseEnvelope(captured: CapturedIo): {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  nextActions: string[];
  data: Record<string, unknown>;
} {
  return JSON.parse(captured.stdout.join('\n')) as {
    ok: boolean;
    command: string;
    code?: string;
    message?: string;
    nextActions: string[];
    data: Record<string, unknown>;
  };
}

describe('(integration) workflow catch reporters', () => {
  it('when resolving throws for run, should return WORKFLOW_RUN_FAILED', async () => {
    // given: a workflow path that is actually a directory, so reading throws
    // when: workflow run boom runs with --json
    // then: the run failure reporter returns WORKFLOW_RUN_FAILED
    const { root } = makeWorkspace();
    mkdirSync(join(root, '.peaks', 'workflows', 'boom.yaml'), { recursive: true });

    const captured = await runWorkflow([
      'run',
      'boom',
      '--session',
      'sid-1',
      '--project',
      root,
      '--json'
    ]);

    const envelope = parseEnvelope(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.command).toBe('workflow.run');
    expect(envelope.code).toBe('WORKFLOW_RUN_FAILED');
    expect(envelope.nextActions[0]).toBe('Verify the workflow id and session binding.');
    expect(process.exitCode).toBe(1);
  });

  it('when resolving throws for graph, should return WORKFLOW_GRAPH_FAILED', async () => {
    // given: a workflow path that is actually a directory, so reading throws
    // when: workflow graph boom runs with --json
    // then: the graph failure reporter returns WORKFLOW_GRAPH_FAILED
    const { root } = makeWorkspace();
    mkdirSync(join(root, '.peaks', 'workflows', 'boom.yaml'), { recursive: true });

    const captured = await runWorkflow([
      'graph',
      'boom',
      '--session',
      'sid-1',
      '--project',
      root,
      '--json'
    ]);

    const envelope = parseEnvelope(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.command).toBe('workflow.graph');
    expect(envelope.code).toBe('WORKFLOW_GRAPH_FAILED');
    expect(envelope.nextActions[0]).toBe('Verify the workflow id and session binding.');
    expect(process.exitCode).toBe(1);
  });

  it('when resolving throws for lint, should return WORKFLOW_LINT_FAILED', async () => {
    // given: a workflow path that is actually a directory, so reading throws
    // when: workflow lint boom runs with --json
    // then: the lint failure reporter returns WORKFLOW_LINT_FAILED with its syntax hint
    const { root } = makeWorkspace();
    mkdirSync(join(root, '.peaks', 'workflows', 'boom.yaml'), { recursive: true });

    const captured = await runWorkflow([
      'lint',
      'boom',
      '--session',
      'sid-1',
      '--project',
      root,
      '--json'
    ]);

    const envelope = parseEnvelope(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.command).toBe('workflow.lint');
    expect(envelope.code).toBe('WORKFLOW_LINT_FAILED');
    expect(envelope.nextActions[0]).toBe('Verify the workflow file syntax.');
    expect(process.exitCode).toBe(1);
  });
});

describe('(integration) workflow project root resolution', () => {
  it('when --project is omitted and cwd has .git, should discover the project root', async () => {
    // given: a temp root with .git and a valid workflow, used as cwd
    // when: run, graph and lint execute without --project
    // then: all three resolve the workflow from the discovered root
    const { root } = makeWorkspace();
    mkdirSync(join(root, '.git'), { recursive: true });
    writeWorkflow(root, 'demo', validYaml('demo'));
    const previous = process.cwd();
    process.chdir(root);
    try {
      for (const sub of ['run', 'graph', 'lint']) {
        process.exitCode = 0;
        const captured = await runWorkflow([sub, 'demo', '--session', 'sid-1', '--json']);

        const envelope = parseEnvelope(captured);
        expect(envelope.ok).toBe(true);
        expect(envelope.command).toBe(`workflow.${sub}`);
      }
    } finally {
      process.chdir(previous);
    }
  });

  it('when --project is omitted and no project marker exists, should fall back to cwd', async () => {
    // given: a temp root with a workflow but no .git or .peaks markers, used as cwd
    // when: run, graph and lint execute without --project
    // then: the cwd fallback still finds the workflow
    const { root } = makeWorkspace();
    writeWorkflow(root, 'demo', validYaml('demo'));
    const previous = process.cwd();
    process.chdir(root);
    try {
      for (const sub of ['run', 'graph', 'lint']) {
        process.exitCode = 0;
        const captured = await runWorkflow([sub, 'demo', '--session', 'sid-1', '--json']);

        const envelope = parseEnvelope(captured);
        expect(envelope.ok).toBe(true);
        expect(envelope.command).toBe(`workflow.${sub}`);
      }
    } finally {
      process.chdir(previous);
    }
  });
});
