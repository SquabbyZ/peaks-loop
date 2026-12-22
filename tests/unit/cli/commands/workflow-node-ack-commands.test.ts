// tests/unit/cli/commands/workflow-node-ack-commands.test.ts
//
// `peaks workflow node ack|mark-lost` through the registered Commander tree.
// Ack graphs are seeded with the real workflow graph store in temp project
// roots; every error path asserts the envelope code and exit code.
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
  GraphNodeStatus,
  WorkflowGraph,
  WorkflowGraphNode
} from '../../../../src/services/workflow/workflow-graph-types.js';

declareDimensions('tests/unit/cli/commands/workflow-node-ack-commands.test.ts', [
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

const SID = '2026-12-22-session-nodeack';
const WF = 'wf-node-test';

const roots: string[] = [];

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-wf-ack-'));
  roots.push(root);
  return root;
}

function baseGraph(): WorkflowGraph {
  return emptyGraph({ workflowId: WF, rootSkill: 'peaks-code' });
}

function graphWithStage(status: GraphNodeStatus): WorkflowGraph {
  const base = baseGraph();
  const stage: WorkflowGraphNode = {
    id: 'stage',
    kind: 'step',
    label: 'Stage One',
    status,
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

describe('(behavior) workflow node ack', () => {
  it('when the node is envelope-received, should acknowledge it as consumed-by-parent', async () => {
    // given: a graph whose stage node is envelope-received
    // when: ack runs for stage with --json
    // then: the node transitions to consumed-by-parent with ackStatus acknowledged
    const root = makeRoot();
    seedGraph(root, graphWithStage('envelope-received'));
    const result = await runNode([
      'ack',
      '--workflow',
      WF,
      '--node',
      'stage',
      ...baseArgs(root),
      '--json'
    ]);
    expect(result.exitCode).toBe(0);
    expect(result.envelope).toMatchObject({
      ok: true,
      command: 'workflow.node.ack',
      data: { envelopeVersion: '4.0.8' }
    });
    expect(result.envelope.data['node']).toMatchObject({
      status: 'consumed-by-parent',
      ackStatus: 'acknowledged',
      graphNode: { id: 'stage' }
    });
  });

  it('when the node is not envelope-received, should fail with PEAKS_ENVELOPE_NOT_RECEIVED', async () => {
    // given: a graph whose stage node is still prepared
    // when: ack runs for stage
    // then: the default PEAKS_ENVELOPE_NOT_RECEIVED code is used and exit is 1
    const root = makeRoot();
    seedGraph(root, graphWithStage('prepared'));
    const result = await runNode([
      'ack',
      '--workflow',
      WF,
      '--node',
      'stage',
      ...baseArgs(root),
      '--json'
    ]);
    expect(result.exitCode).toBe(1);
    expect(result.envelope).toMatchObject({
      ok: false,
      command: 'workflow.node.ack',
      code: 'PEAKS_ENVELOPE_NOT_RECEIVED'
    });
    expect(result.envelope.message).toContain('node is not envelope-received');
  });

  it('when the named node is absent, should fail with a node-not-found message', async () => {
    // given: a graph containing only the terminal node
    // when: ack runs for a ghost node and then with no node id
    // then: both fail with the node-not-found message and exit 1
    const root = makeRoot();
    seedGraph(root, baseGraph());
    const ghost = await runNode([
      'ack',
      '--workflow',
      WF,
      '--node',
      'ghost',
      ...baseArgs(root),
      '--json'
    ]);
    expect(ghost.exitCode).toBe(1);
    expect(ghost.envelope).toMatchObject({
      code: 'PEAKS_ENVELOPE_NOT_RECEIVED',
      message: 'node ghost not found'
    });
    const blank = await runNode(['ack', '--workflow', WF, ...baseArgs(root), '--json']);
    expect(blank.exitCode).toBe(1);
    expect(blank.envelope.message).toBe('node  not found');
  });

  it('when workflow id is missing on ack, should fail with workflowId is required', async () => {
    // given: no --workflow option
    // when: ack runs with a node id
    // then: the envelope reports the missing workflowId and exit is 1
    const root = makeRoot();
    const result = await runNode(['ack', '--node', 'stage', ...baseArgs(root), '--json']);
    expect(result.exitCode).toBe(1);
    expect(result.envelope).toMatchObject({
      ok: false,
      code: 'PEAKS_ENVELOPE_NOT_RECEIVED',
      message: 'workflowId is required'
    });
  });

  it('when ack finds no graph, should surface PEAKS_GRAPH_NOT_FOUND', async () => {
    // given: a temp project with no seeded graph
    // when: ack runs for an existing workflow id
    // then: the store error code rides the envelope and exit is 1
    const root = makeRoot();
    const result = await runNode([
      'ack',
      '--workflow',
      WF,
      '--node',
      'stage',
      ...baseArgs(root),
      '--json'
    ]);
    expect(result.exitCode).toBe(1);
    expect(result.envelope).toMatchObject({
      command: 'workflow.node.ack',
      code: 'PEAKS_GRAPH_NOT_FOUND'
    });
  });
});

describe('(behavior) workflow node mark-lost', () => {
  it('when a valid reason is provided, should report the node lost with that reason', async () => {
    // given: a workflow id and node id with --reason success
    // when: mark-lost runs with --json
    // then: the envelope reports status lost and terminalReason success
    const result = await runNode([
      'mark-lost',
      '--workflow',
      WF,
      '--node',
      'n1',
      '--reason',
      'success',
      '--json'
    ]);
    expect(result.exitCode).toBe(0);
    expect(result.envelope).toMatchObject({
      ok: true,
      command: 'workflow.node.mark-lost',
      data: {
        envelopeVersion: '4.0.8',
        workflowId: WF,
        nodeId: 'n1',
        status: 'lost',
        terminalReason: 'success'
      }
    });
  });

  it('when reason is omitted, should default terminalReason to unknown', async () => {
    // given: a workflow id and node id with no --reason
    // when: mark-lost runs with --json
    // then: the terminalReason defaults to unknown
    const result = await runNode(['mark-lost', '--workflow', WF, '--node', 'n1', '--json']);
    expect(result.exitCode).toBe(0);
    expect(result.envelope.data['terminalReason']).toBe('unknown');
  });

  it('when workflow or node id is missing, should fail with PEAKS_TERMINAL_REASON_INVALID', async () => {
    // given: invocations missing --workflow and missing --node
    // when: mark-lost runs for each
    // then: both use the default failure code and exit 1
    const noWorkflow = await runNode(['mark-lost', '--node', 'n1', '--json']);
    expect(noWorkflow.exitCode).toBe(1);
    expect(noWorkflow.envelope).toMatchObject({
      code: 'PEAKS_TERMINAL_REASON_INVALID',
      message: 'workflowId is required'
    });
    const noNode = await runNode(['mark-lost', '--workflow', WF, '--json']);
    expect(noNode.exitCode).toBe(1);
    expect(noNode.envelope).toMatchObject({
      code: 'PEAKS_TERMINAL_REASON_INVALID',
      message: 'nodeId is required'
    });
  });

  it('when reason is not a terminal reason, should fail with the invalid-reason message', async () => {
    // given: an unsupported --reason value
    // when: mark-lost runs with --json
    // then: the envelope names PEAKS_TERMINAL_REASON_INVALID and exit is 1
    const result = await runNode([
      'mark-lost',
      '--workflow',
      WF,
      '--node',
      'n1',
      '--reason',
      'bogus',
      '--json'
    ]);
    expect(result.exitCode).toBe(1);
    expect(result.envelope).toMatchObject({
      ok: false,
      command: 'workflow.node.mark-lost',
      code: 'PEAKS_TERMINAL_REASON_INVALID'
    });
    expect(result.envelope.message).toContain('PEAKS_TERMINAL_REASON_INVALID: bogus');
  });
});

describe('(integration) ack graph store boundary', () => {
  it('when the graph carries a terminal node only, should still fail node-not-found on ack', async () => {
    // given: a graph persisted through the real store with its default terminal node
    // when: ack runs for a missing node id
    // then: the read succeeds and the missing-node path is reported
    const root = makeRoot();
    seedGraph(root, baseGraph());
    const result = await runNode([
      'ack',
      '--workflow',
      WF,
      '--node',
      'missing',
      ...baseArgs(root),
      '--json'
    ]);
    expect(result.exitCode).toBe(1);
    expect(result.envelope.message).toBe('node missing not found');
  });
});

describe('(render) non-JSON payload output', () => {
  it('when ack runs without --json, should print the node payload directly', async () => {
    // given: a graph whose stage node is envelope-received
    // when: ack runs without --json
    // then: stdout is the data payload with the transitioned node
    const root = makeRoot();
    seedGraph(root, graphWithStage('envelope-received'));
    const result = await runNode(['ack', '--workflow', WF, '--node', 'stage', ...baseArgs(root)]);
    expect(result.exitCode).toBe(0);
    const payload = JSON.parse(result.stdout) as {
      envelopeVersion: string;
      node: { status: string };
    };
    expect(payload.envelopeVersion).toBe('4.0.8');
    expect(payload.node.status).toBe('consumed-by-parent');
  });
});

describe('(a11y) human-facing failure output', () => {
  it('when mark-lost rejects a reason without --json, should print the error on stderr', async () => {
    // given: an invalid --reason and no --json
    // when: mark-lost runs
    // then: stderr carries the invalid-reason code and exit is 1
    const result = await runNode([
      'mark-lost',
      '--workflow',
      WF,
      '--node',
      'n1',
      '--reason',
      'bogus'
    ]);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain(
      'PEAKS_TERMINAL_REASON_INVALID: PEAKS_TERMINAL_REASON_INVALID: bogus'
    );
  });
});
