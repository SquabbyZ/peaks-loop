// tests/unit/cli/commands/loop-eval-workflow-commands.test.ts
//
// `peaks workflow run|graph|lint`: missing/invalid/valid workflow envelopes,
// graph parent reuse and lint exit-code signalling. The three catch reporters
// and project-root resolution live in the sibling
// `loop-eval-workflow-commands-catch.test.ts`.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';

declareDimensions('tests/unit/cli/commands/loop-eval-workflow-commands.test.ts', [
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
  const root = makeDir('peaks-wf-cmd-root-');
  const home = makeDir('peaks-wf-cmd-home-');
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

function invalidYaml(id: string): string {
  return validYaml(id).replace('  cycles: 2', '  cycles: 0');
}

async function runWorkflow(args: readonly string[]): Promise<CapturedIo> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerWorkflowEvalWorkflowCommands(program, io);
  await program.parseAsync(['workflow', ...args], { from: 'user' });
  return captured;
}

async function runWorkflowWithExistingGraph(args: readonly string[]): Promise<{
  captured: CapturedIo;
  program: Command;
}> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.command('workflow').command('graph').description('existing graph parent');
  registerWorkflowEvalWorkflowCommands(program, io);
  await program.parseAsync(['workflow', ...args], { from: 'user' });
  return { captured, program };
}

function parseEnvelope(captured: CapturedIo): {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  warnings: string[];
  nextActions: string[];
  data: Record<string, unknown>;
} {
  return JSON.parse(captured.stdout.join('\n')) as {
    ok: boolean;
    command: string;
    code?: string;
    message?: string;
    warnings: string[];
    nextActions: string[];
    data: Record<string, unknown>;
  };
}

describe('(behavior) workflow run envelope', () => {
  it('when the workflow is missing, should return WORKFLOW_NOT_FOUND', async () => {
    // given: a project with no workflow files
    // when: workflow run demo runs with --json
    // then: the refusal names WORKFLOW_NOT_FOUND and points at lint
    const { root } = makeWorkspace();

    const captured = await runWorkflow([
      'run',
      'demo',
      '--session',
      'sid-1',
      '--project',
      root,
      '--json'
    ]);

    const envelope = parseEnvelope(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.command).toBe('workflow.run');
    expect(envelope.code).toBe('WORKFLOW_NOT_FOUND');
    expect(envelope.message).toContain('workflow "demo" not found');
    expect(envelope.nextActions[0]).toContain('peaks workflow lint demo');
    expect(process.exitCode).toBe(1);
  });

  it('when the workflow has lint errors, should return WORKFLOW_LINT_FAILED', async () => {
    // given: a workflow whose budget cycles are zero
    // when: workflow run demo runs with --json
    // then: the refusal carries the lint errors and exit code 1
    const { root } = makeWorkspace();
    writeWorkflow(root, 'demo', invalidYaml('demo'));

    const captured = await runWorkflow([
      'run',
      'demo',
      '--session',
      'sid-1',
      '--project',
      root,
      '--json'
    ]);

    const envelope = parseEnvelope(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('WORKFLOW_LINT_FAILED');
    expect(envelope.message).toContain('lint error(s)');
    expect(envelope.message).toContain('budget.cycles');
    expect(process.exitCode).toBe(1);
  });

  it('when the workflow is valid, should return the run plan envelope', async () => {
    // given: a valid workflow yaml in the temp project
    // when: workflow run demo runs with --json
    // then: the envelope carries the workflow summary, run plan and preview action
    const { root } = makeWorkspace();
    const path = writeWorkflow(root, 'demo', validYaml('demo'));

    const captured = await runWorkflow([
      'run',
      'demo',
      '--session',
      'sid-1',
      '--project',
      root,
      '--json'
    ]);

    const envelope = parseEnvelope(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('workflow.run');
    expect(envelope.data.sessionId).toBe('sid-1');
    expect(envelope.data.workflow).toEqual({
      id: 'demo',
      label: 'demo label',
      source: { kind: 'project', path }
    });
    expect(envelope.data.lintWarnings).toEqual([]);
    const runPlan = envelope.data.runPlan as { order: string[] };
    expect(runPlan.order).toEqual(['plan']);
    expect(envelope.nextActions[0]).toContain('peaks workflow plan demo');
    expect(process.exitCode).toBe(0);
  });

  it('when run renders on the human surface, should print data and the next action', async () => {
    // given: a valid workflow and no --json flag
    // when: workflow run demo runs
    // then: stdout carries the pretty data JSON and a next: action line
    const { root } = makeWorkspace();
    writeWorkflow(root, 'demo', validYaml('demo'));

    const captured = await runWorkflow(['run', 'demo', '--session', 'sid-1', '--project', root]);

    expect(captured.stdout.join('\n')).toContain('"sessionId": "sid-1"');
    expect(captured.stdout.join('\n')).toContain('next: Run `peaks workflow plan demo');
    expect(process.exitCode).toBe(0);
  });

  it('when a missing workflow renders on the human surface, should print the refusal to stderr', async () => {
    // given: a project with no workflow files and no --json flag
    // when: workflow run demo runs
    // then: stderr carries the failure code and message
    const { root } = makeWorkspace();

    const captured = await runWorkflow(['run', 'demo', '--session', 'sid-1', '--project', root]);

    expect(captured.stderrText()).toContain('WORKFLOW_NOT_FOUND: workflow "demo" not found');
    expect(process.exitCode).toBe(1);
  });
});

describe('(behavior) workflow graph envelope', () => {
  it('when the workflow is missing, should return WORKFLOW_NOT_FOUND with create hint', async () => {
    // given: a project with no workflow files
    // when: workflow graph demo runs with --json
    // then: the refusal suggests creating the yaml file
    const { root } = makeWorkspace();

    const captured = await runWorkflow([
      'graph',
      'demo',
      '--session',
      'sid-1',
      '--project',
      root,
      '--json'
    ]);

    const envelope = parseEnvelope(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.command).toBe('workflow.graph');
    expect(envelope.code).toBe('WORKFLOW_NOT_FOUND');
    expect(envelope.nextActions[0]).toContain('Create .peaks/workflows/demo.yaml');
    expect(process.exitCode).toBe(1);
  });

  it('when the workflow has lint errors, should return WORKFLOW_LINT_FAILED for graph', async () => {
    // given: a workflow whose budget cycles are zero
    // when: workflow graph demo runs with --json
    // then: the refusal uses the graph command family and exit code 1
    const { root } = makeWorkspace();
    writeWorkflow(root, 'demo', invalidYaml('demo'));

    const captured = await runWorkflow([
      'graph',
      'demo',
      '--session',
      'sid-1',
      '--project',
      root,
      '--json'
    ]);

    const envelope = parseEnvelope(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.command).toBe('workflow.graph');
    expect(envelope.code).toBe('WORKFLOW_LINT_FAILED');
    expect(process.exitCode).toBe(1);
  });

  it('when the workflow is valid, should return the graph envelope', async () => {
    // given: a valid workflow yaml in the temp project
    // when: workflow graph demo runs with --json
    // then: the envelope carries the rendered graph and run next action
    const { root } = makeWorkspace();
    writeWorkflow(root, 'demo', validYaml('demo'));

    const captured = await runWorkflow([
      'graph',
      'demo',
      '--session',
      'sid-1',
      '--project',
      root,
      '--json'
    ]);

    const envelope = parseEnvelope(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('workflow.graph');
    expect(envelope.data.sessionId).toBe('sid-1');
    const graph = envelope.data.graph as { id: string; phases: Array<{ id: string }> };
    expect(graph.id).toBe('demo');
    expect(graph.phases.map((p) => p.id)).toEqual(['plan']);
    expect(envelope.nextActions[0]).toContain('peaks workflow run demo');
    expect(process.exitCode).toBe(0);
  });

  it('when the workflow command already has a graph parent, should reuse it', async () => {
    // given: a program that already defines `workflow graph`
    // when: the workflow commands are registered and graph demo runs
    // then: only one graph command exists and the run succeeds
    const { root } = makeWorkspace();
    writeWorkflow(root, 'demo', validYaml('demo'));

    const { captured, program } = await runWorkflowWithExistingGraph([
      'graph',
      'demo',
      '--session',
      'sid-1',
      '--project',
      root,
      '--json'
    ]);

    const workflow = program.commands.find((c) => c.name() === 'workflow');
    const graphCommands = workflow?.commands.filter((c) => c.name() === 'graph') ?? [];
    expect(graphCommands).toHaveLength(1);
    expect(parseEnvelope(captured).ok).toBe(true);
  });
});

describe('(behavior) workflow lint envelope', () => {
  it('when the workflow is missing, should return WORKFLOW_NOT_FOUND for lint', async () => {
    // given: a project with no workflow files
    // when: workflow lint demo runs with --json
    // then: the refusal names WORKFLOW_NOT_FOUND and suggests creating the yaml
    const { root } = makeWorkspace();

    const captured = await runWorkflow([
      'lint',
      'demo',
      '--session',
      'sid-1',
      '--project',
      root,
      '--json'
    ]);

    const envelope = parseEnvelope(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.command).toBe('workflow.lint');
    expect(envelope.code).toBe('WORKFLOW_NOT_FOUND');
    expect(envelope.nextActions[0]).toContain('Create .peaks/workflows/demo.yaml');
    expect(process.exitCode).toBe(1);
  });

  it('when the workflow is valid, should return source and lint report with exit 0', async () => {
    // given: a valid workflow yaml in the temp project
    // when: workflow lint demo runs with --json
    // then: the envelope reports lint ok and leaves exit code 0
    const { root } = makeWorkspace();
    const path = writeWorkflow(root, 'demo', validYaml('demo'));

    const captured = await runWorkflow([
      'lint',
      'demo',
      '--session',
      'sid-1',
      '--project',
      root,
      '--json'
    ]);

    const envelope = parseEnvelope(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('workflow.lint');
    expect(envelope.data.sessionId).toBe('sid-1');
    expect(envelope.data.source).toEqual({ kind: 'project', path });
    const lint = envelope.data.lint as { ok: boolean; errors: string[] };
    expect(lint.ok).toBe(true);
    expect(lint.errors).toEqual([]);
    expect(process.exitCode).toBe(0);
  });

  it('when the workflow has lint errors, should still emit ok envelope but set exit 1', async () => {
    // given: a workflow whose budget cycles are zero
    // when: workflow lint demo runs with --json
    // then: the lint report is returned with ok false and the process exits 1
    const { root } = makeWorkspace();
    writeWorkflow(root, 'demo', invalidYaml('demo'));

    const captured = await runWorkflow([
      'lint',
      'demo',
      '--session',
      'sid-1',
      '--project',
      root,
      '--json'
    ]);

    const envelope = parseEnvelope(captured);
    expect(envelope.ok).toBe(true);
    const lint = envelope.data.lint as { ok: boolean; errors: string[] };
    expect(lint.ok).toBe(false);
    expect(lint.errors.join('; ')).toContain('budget.cycles');
    expect(process.exitCode).toBe(1);
  });
});
