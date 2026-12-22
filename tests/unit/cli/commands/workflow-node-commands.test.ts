// tests/unit/cli/commands/workflow-node-commands.test.ts
//
// `peaks workflow node prepare` through the registered Commander tree. Graphs
// are seeded with the real workflow graph store in temp project roots; every
// error path asserts the envelope code and exit code.
//
// Dimensions covered: behavior, integration, render, a11y.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Command } from 'commander';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';

import { registerWorkflowNodeCommands } from '../../../../src/cli/commands/workflow-node-commands.js';
import { emptyGraph, writeGraph } from '../../../../src/services/workflow/workflow-graph-store.js';
import type {
  WorkflowGraph,
  WorkflowGraphNode
} from '../../../../src/services/workflow/workflow-graph-types.js';

declareDimensions('tests/unit/cli/commands/workflow-node-commands.test.ts', [
  'behavior',
  'integration',
  'render',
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

const SID = '2026-12-22-session-nodeprep';
const WF = 'wf-node-test';

const roots: string[] = [];

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-wf-node-'));
  roots.push(root);
  return root;
}

function baseGraph(): WorkflowGraph {
  return emptyGraph({ workflowId: WF, rootSkill: 'peaks-code' });
}

function graphWithStage(): WorkflowGraph {
  const base = baseGraph();
  const stage: WorkflowGraphNode = {
    id: 'stage',
    kind: 'step',
    label: 'Stage One',
    status: 'prepared',
    dependsOn: []
  };
  return { ...base, nodes: [stage, ...base.nodes] };
}

function seedGraph(root: string, graph: WorkflowGraph): void {
  writeGraph({
    projectRoot: root,
    sessionId: SID,
    graphRef: `graphs/${graph.workflowId}.json`,
    workflowId: graph.workflowId,
    graph
  });
}

async function runNode(args: readonly string[]): Promise<{
  stdout: string;
  stderr: string;
  exitCode: number;
  envelope: Envelope;
}> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  const workflow = program.command('workflow');
  registerWorkflowNodeCommands(workflow, io);
  const previousExitCode = process.exitCode;
  process.exitCode = 0;
  await program.parseAsync(['workflow', 'node', ...args], { from: 'user' });
  const exitCode = typeof process.exitCode === 'number' ? process.exitCode : 0;
  process.exitCode = previousExitCode;
  const stdout = captured.text();
  let envelope: Envelope = {
    ok: false,
    command: '',
    data: {},
    warnings: [],
    nextActions: []
  };
  try {
    envelope = JSON.parse(stdout) as Envelope;
  } catch {
    envelope = { ok: false, command: '', data: {}, warnings: [], nextActions: [] };
  }
  return { stdout, stderr: captured.stderrText(), exitCode, envelope };
}

function baseArgs(root: string): string[] {
  return ['--project', root, '--session-id', SID];
}

afterEach(() => {
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

describe('(behavior) workflow node prepare', () => {
  it('when prepare names a new node with options, should build a prepared node with parsed dependsOn', async () => {
    // given: an empty workflow graph in a temp project
    // when: prepare runs with node id, kind, label and a padded depends-on list
    // then: the envelope carries a prepared dispatch node whose deps are trimmed
    const root = makeRoot();
    seedGraph(root, baseGraph());
    const result = await runNode([
      'prepare',
      '--workflow',
      WF,
      '--node',
      'step-1',
      '--kind',
      'dispatch',
      '--label',
      'My Step',
      '--depends-on',
      ' terminal , , ',
      ...baseArgs(root),
      '--json'
    ]);
    expect(result.exitCode).toBe(0);
    expect(result.envelope).toMatchObject({
      ok: true,
      command: 'workflow.node.prepare',
      data: { envelopeVersion: '4.0.8' }
    });
    expect(result.envelope.data['graph']).toMatchObject({
      id: 'step-1',
      kind: 'dispatch',
      label: 'My Step',
      status: 'prepared',
      dependsOn: ['terminal']
    });
  });

  it('when prepare omits node id and kind, should generate an id and default to a step', async () => {
    // given: an empty workflow graph
    // when: prepare runs without --node, --kind, --label or --depends-on
    // then: a generated node id becomes the default label and kind is step
    const root = makeRoot();
    seedGraph(root, baseGraph());
    const result = await runNode(['prepare', '--workflow', WF, ...baseArgs(root), '--json']);
    expect(result.exitCode).toBe(0);
    const node = result.envelope.data['graph'] as Record<string, unknown>;
    expect(String(node['id'])).toMatch(/^node-[a-z0-9]+$/);
    expect(node['kind']).toBe('step');
    expect(node['label']).toBe(node['id']);
    expect(node['dependsOn']).toEqual([]);
  });

  it('when prepare targets an existing node id, should reuse its kind and label', async () => {
    // given: a graph that already contains the stage node
    // when: prepare targets stage
    // then: the existing node kind and label are reused
    const root = makeRoot();
    seedGraph(root, graphWithStage());
    const result = await runNode([
      'prepare',
      '--workflow',
      WF,
      '--node',
      'stage',
      ...baseArgs(root),
      '--json'
    ]);
    expect(result.exitCode).toBe(0);
    expect(result.envelope.data['graph']).toMatchObject({
      id: 'stage',
      kind: 'step',
      label: 'Stage One',
      status: 'prepared'
    });
  });

  it('when workflow id is missing or malformed, should fail with PEAKS_GRAPH_CORRUPTED', async () => {
    // given: an empty workflow graph and no/invalid --workflow values
    // when: prepare runs without a workflow id and then with a slash id
    // then: both fail with the default PEAKS_GRAPH_CORRUPTED code and exit 1
    const root = makeRoot();
    seedGraph(root, baseGraph());
    const missing = await runNode(['prepare', '--node', 'n1', ...baseArgs(root), '--json']);
    expect(missing.exitCode).toBe(1);
    expect(missing.envelope).toMatchObject({
      ok: false,
      command: 'workflow.node.prepare',
      code: 'PEAKS_GRAPH_CORRUPTED',
      message: 'workflowId is required'
    });
    const bad = await runNode(['prepare', '--workflow', 'bad/id', ...baseArgs(root), '--json']);
    expect(bad.exitCode).toBe(1);
    expect(bad.envelope.code).toBe('PEAKS_GRAPH_CORRUPTED');
  });

  it('when the graph file is missing, should surface PEAKS_GRAPH_NOT_FOUND', async () => {
    // given: a temp project with no seeded graph
    // when: prepare runs for a valid workflow id
    // then: the store error code rides the envelope and exit is 1
    const root = makeRoot();
    const result = await runNode([
      'prepare',
      '--workflow',
      WF,
      '--node',
      'n1',
      ...baseArgs(root),
      '--json'
    ]);
    expect(result.exitCode).toBe(1);
    expect(result.envelope).toMatchObject({
      ok: false,
      command: 'workflow.node.prepare',
      code: 'PEAKS_GRAPH_NOT_FOUND'
    });
  });

  it('when prepare requests an invalid kind, should fail with PEAKS_GRAPH_NODE_KIND_INVALID', async () => {
    // given: an empty graph
    // when: prepare runs with --kind bogus
    // then: the lifecycle error code is surfaced and exit is 1
    const root = makeRoot();
    seedGraph(root, baseGraph());
    const result = await runNode([
      'prepare',
      '--workflow',
      WF,
      '--node',
      'n1',
      '--kind',
      'bogus',
      ...baseArgs(root),
      '--json'
    ]);
    expect(result.exitCode).toBe(1);
    expect(result.envelope.code).toBe('PEAKS_GRAPH_NODE_KIND_INVALID');
  });

  it('when prepare names a missing dependency, should fail with PEAKS_DEPENDENCY_NOT_CONSUMED', async () => {
    // given: an empty graph
    // when: prepare runs with --depends-on missing
    // then: the dependency error code is surfaced and exit is 1
    const root = makeRoot();
    seedGraph(root, baseGraph());
    const result = await runNode([
      'prepare',
      '--workflow',
      WF,
      '--node',
      'n2',
      '--depends-on',
      'missing',
      ...baseArgs(root),
      '--json'
    ]);
    expect(result.exitCode).toBe(1);
    expect(result.envelope.code).toBe('PEAKS_DEPENDENCY_NOT_CONSUMED');
  });
});

describe('(integration) graph store read path', () => {
  it('when the graph lives in the session dir, should read it for an existing node', async () => {
    // given: a graph written through the real store for another session id
    // when: prepare runs with that explicit session id
    // then: the existing node is resolved from the session-scoped graph file
    const root = makeRoot();
    writeGraph({
      projectRoot: root,
      sessionId: '2026-12-22-session-other',
      graphRef: `graphs/${WF}.json`,
      workflowId: WF,
      graph: graphWithStage()
    });
    const result = await runNode([
      'prepare',
      '--workflow',
      WF,
      '--node',
      'stage',
      '--project',
      root,
      '--session-id',
      '2026-12-22-session-other',
      '--json'
    ]);
    expect(result.exitCode).toBe(0);
    expect(result.envelope.data['graph']).toMatchObject({ id: 'stage', label: 'Stage One' });
  });
});

describe('(render) non-JSON payload output', () => {
  it('when prepare succeeds without --json, should print the prepared node payload', async () => {
    // given: an empty workflow graph
    // when: prepare runs without --json
    // then: stdout is a JSON payload carrying the prepared node
    const root = makeRoot();
    seedGraph(root, baseGraph());
    const result = await runNode([
      'prepare',
      '--workflow',
      WF,
      '--node',
      'solo',
      ...baseArgs(root)
    ]);
    expect(result.exitCode).toBe(0);
    const payload = JSON.parse(result.stdout) as {
      envelopeVersion: string;
      graph: { id: string; status: string };
    };
    expect(payload.envelopeVersion).toBe('4.0.8');
    expect(payload.graph).toMatchObject({ id: 'solo', status: 'prepared' });
  });
});

describe('(a11y) human-facing failure output', () => {
  it('when prepare fails without --json, should print code and message on stderr', async () => {
    // given: a prepare invocation without --workflow and without --json
    // when: the command runs
    // then: stderr carries the failure code and message and exit is 1
    const result = await runNode(['prepare', '--node', 'n1']);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('PEAKS_GRAPH_CORRUPTED: workflowId is required');
  });
});
