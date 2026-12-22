// tests/unit/services/workflow/workflow-presence-lifecycle.test.ts
//
// Workflow presence lifecycle: init defaults and explicit fields, graph/lease
// persistence, graphRef validation, terminalize success/lost/reason paths,
// pending-envelope checks, graph repair/corruption and read-only projections.
//
// Dimensions covered: behavior, integration, render, a11y.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  graphFileExists,
  initWorkflow,
  readGraphFile,
  readWorkflowLease,
  terminalizeWorkflow
} from '../../../../src/services/workflow/workflow-presence-lifecycle.js';
import {
  graphPathFor,
  writeGraph
} from '../../../../src/services/workflow/workflow-graph-store.js';
import type {
  TerminalReason,
  WorkflowGraph
} from '../../../../src/services/workflow/workflow-graph-types.js';

declareDimensions('tests/unit/services/workflow/workflow-presence-lifecycle.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-wf-lifecycle-'));
  roots.push(root);
  return root;
}

const SESSION = 'session-wf';
const CALLER = 'caller-wf';

async function init(
  root: string,
  workflowId = 'wf-1',
  extra: { now?: string; parentWorkflowId?: string; depth?: number; skill?: string } = {}
): Promise<void> {
  await initWorkflow({
    projectRoot: root,
    sessionId: SESSION,
    callerId: CALLER,
    skill: extra.skill ?? 'peaks-code',
    workflowId,
    graphRef: `graphs/${workflowId}.json`,
    ...(extra.now ? { now: extra.now } : {}),
    ...(extra.parentWorkflowId ? { parentWorkflowId: extra.parentWorkflowId } : {}),
    ...(extra.depth !== undefined ? { depth: extra.depth } : {})
  });
}

function setNodeStatus(root: string, workflowId: string, status: string, addStep = false): void {
  const graph = JSON.parse(readGraphFile(root, SESSION, workflowId)) as WorkflowGraph;
  const nodes = graph.nodes.map((node) =>
    node.kind === 'terminal'
      ? { ...node, status: status as WorkflowGraph['nodes'][number]['status'] }
      : node
  );
  const withStep = addStep
    ? [
        ...nodes,
        {
          id: 'step-1',
          kind: 'step' as const,
          label: 'step',
          status: 'prepared' as const,
          dependsOn: []
        }
      ]
    : nodes;
  writeGraph({
    projectRoot: root,
    sessionId: SESSION,
    graphRef: `graphs/${workflowId}.json`,
    workflowId,
    graph: { ...graph, nodes: withStep },
    holder: 'test-seed'
  });
}

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

describe('integration — init persistence', () => {
  it('when all init fields are supplied, should write graph, lease and index with one event', async () => {
    // given: a temp project and init input with parent, depth and fixed clock
    // when: initWorkflow creates the workflow presence
    // then: graph, lease, index and event reflect every supplied field
    const root = tempRoot();
    const now = '2026-12-22T10:00:00.000Z';
    const result = await initWorkflow({
      projectRoot: root,
      sessionId: SESSION,
      callerId: CALLER,
      skill: 'peaks-code',
      workflowId: 'wf-1',
      graphRef: 'graphs/wf-1.json',
      parentWorkflowId: 'wf-parent',
      depth: 2,
      now
    });

    expect(result.workflowId).toBe('wf-1');
    expect(result.graphRef).toBe('graphs/wf-1.json');
    expect(result.graph).toMatchObject({
      workflowId: 'wf-1',
      rootSkill: 'peaks-code',
      parentWorkflowId: 'wf-parent',
      schemaVersion: 1
    });
    expect(result.graph.nodes).toHaveLength(1);
    expect(result.graph.nodes[0]).toMatchObject({
      id: 'terminal',
      kind: 'terminal',
      status: 'prepared'
    });
    expect(result.lease).toMatchObject({
      callerId: CALLER,
      workflowId: 'wf-1',
      graphRef: 'graphs/wf-1.json',
      skill: 'peaks-code',
      parentWorkflowId: 'wf-parent',
      depth: 2,
      status: 'preparing',
      startedAt: now,
      lastHeartbeat: now,
      schemaVersion: 1
    });
    expect(result.index).toMatchObject({
      callerId: CALLER,
      sessionId: SESSION,
      workflowId: 'wf-1',
      graphRef: 'graphs/wf-1.json',
      updatedAt: now,
      schemaVersion: 1
    });
    expect(result.events).toHaveLength(1);
    expect(result.events[0]).toMatchObject({
      kind: 'workflow-initialized',
      schemaVersion: 1,
      sessionId: SESSION,
      callerId: CALLER,
      workflowId: 'wf-1',
      graphRef: 'graphs/wf-1.json'
    });
    expect(typeof result.events[0]?.ts).toBe('string');
    expect(graphFileExists(root, SESSION, 'wf-1')).toBe(true);
    expect(JSON.parse(readGraphFile(root, SESSION, 'wf-1'))).toEqual(result.graph);
    const lease = readWorkflowLease(root, SESSION, CALLER, 'wf-1');
    expect(lease).toMatchObject({
      workflowId: 'wf-1',
      skill: 'peaks-code',
      status: 'running',
      lease: { status: 'preparing' }
    });
  });

  it('when optional init fields are omitted, should derive workflowId, graphRef, depth and time', async () => {
    // given: a temp project with only the required init fields
    // when: initWorkflow runs
    // then: the workflow id and graphRef are derived and defaults are applied
    const root = tempRoot();
    const result = await initWorkflow({
      projectRoot: root,
      sessionId: SESSION,
      callerId: CALLER,
      skill: 'peaks-rd'
    });

    expect(result.workflowId).toMatch(/^wf-[0-9a-z]+$/);
    expect(result.graphRef).toBe(`graphs/${result.workflowId}.json`);
    expect(result.graph.parentWorkflowId).toBeUndefined();
    expect(result.lease.depth).toBe(0);
    expect(result.lease.parentWorkflowId).toBeUndefined();
    expect(Number.isNaN(Date.parse(result.lease.startedAt))).toBe(false);
    expect(Number.isNaN(Date.parse(String(result.events[0]?.ts)))).toBe(false);
    expect(graphFileExists(root, SESSION, result.workflowId)).toBe(true);
  });
});

describe('a11y — init and read-only projection errors', () => {
  it('when graphRef does not match workflowId, should reject before writing any graph', async () => {
    // given: an init input whose graphRef names another workflow
    // when: initWorkflow validates the normalized graphRef
    // then: it throws PEAKS_GRAPH_NOT_FOUND with the expected-ref message
    const root = tempRoot();
    await expect(
      initWorkflow({
        projectRoot: root,
        sessionId: SESSION,
        callerId: CALLER,
        skill: 'peaks-code',
        workflowId: 'wf-1',
        graphRef: 'graphs/other.json'
      })
    ).rejects.toMatchObject({
      code: 'PEAKS_GRAPH_NOT_FOUND',
      message: 'graphRef must normalize to graphs/wf-1.json; got graphs/other.json'
    });
    expect(graphFileExists(root, SESSION, 'wf-1')).toBe(false);
  });

  it('when graph or lease files are absent, should report a missing graph and lease', () => {
    // given: a fresh temp project with no workflow files
    // when: the read-only lifecycle projections run
    // then: graph existence is false and missing files throw readable errors
    const root = tempRoot();
    expect(graphFileExists(root, SESSION, 'wf-none')).toBe(false);
    expect(() => readGraphFile(root, SESSION, 'wf-none')).toThrow(/graph not found:/);
    let leaseCode = '';
    try {
      readWorkflowLease(root, SESSION, CALLER, 'wf-none');
    } catch (error: unknown) {
      leaseCode = (error as { code?: string }).code ?? '';
    }
    expect(leaseCode).toBe('PEAKS_LEASE_NOT_FOUND');
  });
});

describe('behavior — terminalize transitions', () => {
  it('when reason is success, should terminalize the graph and lease with one event', async () => {
    // given: an initialized workflow and a fixed terminalize clock
    // when: terminalizeWorkflow runs with reason success and default requireConsumed
    // then: lease, graph and event become terminalized and the caller index is cleared
    const root = tempRoot();
    await init(root, 'wf-success', { now: '2026-12-22T10:00:00.000Z' });
    const result = await terminalizeWorkflow({
      projectRoot: root,
      sessionId: SESSION,
      callerId: CALLER,
      workflowId: 'wf-success',
      graphRef: 'graphs/wf-success.json',
      reason: 'success',
      now: '2026-12-22T11:00:00.000Z'
    });

    expect(result.lease).toMatchObject({
      status: 'terminalized',
      terminalReason: 'success',
      terminalAt: '2026-12-22T11:00:00.000Z',
      lastHeartbeat: '2026-12-22T11:00:00.000Z'
    });
    expect(result.graph.nodes[0]).toMatchObject({ id: 'terminal', status: 'terminalized' });
    expect(result.events).toHaveLength(1);
    expect(result.events[0]).toMatchObject({
      kind: 'workflow-terminalized',
      schemaVersion: 1,
      sessionId: SESSION,
      callerId: CALLER,
      workflowId: 'wf-success',
      graphRef: 'graphs/wf-success.json',
      terminalReason: 'success'
    });
    expect(typeof result.events[0]?.ts).toBe('string');
    expect(result.indexCleared).toBe(true);
    const diskGraph = JSON.parse(readGraphFile(root, SESSION, 'wf-success')) as WorkflowGraph;
    expect(diskGraph.nodes[0]?.status).toBe('terminalized');
    expect(readWorkflowLease(root, SESSION, CALLER, 'wf-success')).toMatchObject({
      status: 'terminalized',
      lease: { status: 'terminalized', terminalReason: 'success' }
    });
  });

  it('when reason is neither success nor aborted, should mark the lease and graph lost', async () => {
    // given: an initialized workflow and no explicit terminalize clock
    // when: terminalizeWorkflow runs with reason sub-agent-crashed
    // then: the lease and graph become lost and the caller index stays present
    const root = tempRoot();
    await init(root, 'wf-lost');
    const result = await terminalizeWorkflow({
      projectRoot: root,
      sessionId: SESSION,
      callerId: CALLER,
      workflowId: 'wf-lost',
      graphRef: 'graphs/wf-lost.json',
      reason: 'sub-agent-crashed'
    });

    expect(result.lease).toMatchObject({
      status: 'lost',
      terminalReason: 'sub-agent-crashed'
    });
    expect(Number.isNaN(Date.parse(result.lease.terminalAt ?? ''))).toBe(false);
    expect(result.graph.nodes[0]?.status).toBe('lost');
    expect(readWorkflowLease(root, SESSION, CALLER, 'wf-lost').index?.workflowId).toBe('wf-lost');
  });

  it('when reason is no known terminal reason, should reject before reading files', async () => {
    // given: a fresh project and an unsupported reason value
    // when: terminalizeWorkflow validates the reason first
    // then: it rejects with PEAKS_TERMINAL_REASON_INVALID naming the value
    const root = tempRoot();
    await expect(
      terminalizeWorkflow({
        projectRoot: root,
        sessionId: SESSION,
        callerId: CALLER,
        workflowId: 'wf-invalid',
        graphRef: 'graphs/wf-invalid.json',
        reason: 'bogus' as TerminalReason
      })
    ).rejects.toMatchObject({
      code: 'PEAKS_TERMINAL_REASON_INVALID',
      message: 'invalid reason: bogus'
    });
  });

  it('when requireConsumed is true and an envelope is pending, should fail atomically with zero events', async () => {
    // given: an initialized workflow whose terminal node is envelope-received
    // when: terminalizeWorkflow runs with requireConsumed true
    // then: it rejects with the atomicity error and leaves graph and lease unchanged
    const root = tempRoot();
    await init(root, 'wf-pending');
    setNodeStatus(root, 'wf-pending', 'envelope-received');
    await expect(
      terminalizeWorkflow({
        projectRoot: root,
        sessionId: SESSION,
        callerId: CALLER,
        workflowId: 'wf-pending',
        graphRef: 'graphs/wf-pending.json',
        reason: 'success',
        requireConsumed: true
      })
    ).rejects.toMatchObject({
      code: 'PEAKS_TERMINALIZE_ATOMICITY_FAILED',
      message: 'graph has 1 unconsumed envelope(s)',
      successEventCount: 0,
      consistent: true
    });
    const graph = JSON.parse(readGraphFile(root, SESSION, 'wf-pending')) as WorkflowGraph;
    expect(graph.nodes[0]?.status).toBe('envelope-received');
    expect(readWorkflowLease(root, SESSION, CALLER, 'wf-pending').lease?.status).toBe('preparing');
  });

  it('when requireConsumed is false, should terminalize even with a pending envelope and step node', async () => {
    // given: an initialized workflow with an envelope-received terminal node and a step node
    // when: terminalizeWorkflow runs with requireConsumed false
    // then: the terminal node becomes terminalized while the step node is untouched
    const root = tempRoot();
    await init(root, 'wf-unchecked');
    setNodeStatus(root, 'wf-unchecked', 'envelope-received', true);
    const result = await terminalizeWorkflow({
      projectRoot: root,
      sessionId: SESSION,
      callerId: CALLER,
      workflowId: 'wf-unchecked',
      graphRef: 'graphs/wf-unchecked.json',
      reason: 'success',
      requireConsumed: false
    });

    expect(result.lease.status).toBe('terminalized');
    const terminal = result.graph.nodes.find((node) => node.kind === 'terminal');
    const step = result.graph.nodes.find((node) => node.id === 'step-1');
    expect(terminal?.status).toBe('terminalized');
    expect(step?.status).toBe('prepared');
  });
});

describe('integration — terminalize recovery and failure boundaries', () => {
  it('when the lease is missing, should wrap the not-found failure as an atomicity error', async () => {
    // given: a fresh project with no initialized workflow lease
    // when: terminalizeWorkflow tries to read the lease and graph
    // then: the missing lease surfaces as PEAKS_TERMINALIZE_ATOMICITY_FAILED with zero events
    const root = tempRoot();
    await expect(
      terminalizeWorkflow({
        projectRoot: root,
        sessionId: SESSION,
        callerId: CALLER,
        workflowId: 'wf-missing',
        graphRef: 'graphs/wf-missing.json',
        reason: 'success'
      })
    ).rejects.toMatchObject({
      code: 'PEAKS_TERMINALIZE_ATOMICITY_FAILED',
      successEventCount: 0,
      consistent: true
    });
  });

  it('when the graph is missing but the lease exists, should repair the graph and terminalize', async () => {
    // given: an initialized workflow whose graph file was deleted
    // when: terminalizeWorkflow reads the lease and repairs the never-written graph
    // then: a fresh graph is written with the lease skill and terminalized
    const root = tempRoot();
    await init(root, 'wf-repair', { skill: 'peaks-prd' });
    const path = graphPathFor({
      projectRoot: root,
      sessionId: SESSION,
      graphRef: 'graphs/wf-repair.json',
      workflowId: 'wf-repair'
    });
    rmSync(path, { force: true });
    expect(graphFileExists(root, SESSION, 'wf-repair')).toBe(false);

    const result = await terminalizeWorkflow({
      projectRoot: root,
      sessionId: SESSION,
      callerId: CALLER,
      workflowId: 'wf-repair',
      graphRef: 'graphs/wf-repair.json',
      reason: 'success'
    });

    expect(result.graph.rootSkill).toBe('peaks-prd');
    expect(result.graph.nodes[0]?.status).toBe('terminalized');
    expect(graphFileExists(root, SESSION, 'wf-repair')).toBe(true);
    expect(result.lease.status).toBe('terminalized');
  });

  it('when the graph JSON is corrupt, should fail closed without rewriting the graph', async () => {
    // given: an initialized workflow whose graph file is replaced with invalid JSON
    // when: terminalizeWorkflow reads the corrupted graph
    // then: the corruption propagates as an atomicity error and the file stays corrupt
    const root = tempRoot();
    await init(root, 'wf-corrupt');
    const path = graphPathFor({
      projectRoot: root,
      sessionId: SESSION,
      graphRef: 'graphs/wf-corrupt.json',
      workflowId: 'wf-corrupt'
    });
    writeFileSync(path, '{bad json', 'utf8');

    await expect(
      terminalizeWorkflow({
        projectRoot: root,
        sessionId: SESSION,
        callerId: CALLER,
        workflowId: 'wf-corrupt',
        graphRef: 'graphs/wf-corrupt.json',
        reason: 'success'
      })
    ).rejects.toMatchObject({
      code: 'PEAKS_TERMINALIZE_ATOMICITY_FAILED',
      successEventCount: 0,
      consistent: true
    });
    expect(readGraphFile(root, SESSION, 'wf-corrupt')).toBe('{bad json');
  });

  it('when reason is aborted, should terminalize the graph and lease consistently', async () => {
    // given: an initialized workflow
    // when: terminalizeWorkflow runs with reason aborted
    // then: the graph node and lease both become terminalized and one event is emitted
    const root = tempRoot();
    await init(root, 'wf-aborted');
    const result = await terminalizeWorkflow({
      projectRoot: root,
      sessionId: SESSION,
      callerId: CALLER,
      workflowId: 'wf-aborted',
      graphRef: 'graphs/wf-aborted.json',
      reason: 'aborted'
    });

    expect(result.lease).toMatchObject({
      status: 'terminalized',
      terminalReason: 'aborted'
    });
    expect(result.graph.nodes[0]).toMatchObject({ id: 'terminal', status: 'terminalized' });
    expect(result.events).toHaveLength(1);
    expect(result.events[0]).toMatchObject({ terminalReason: 'aborted' });
    expect(result.indexCleared).toBe(true);
    const diskGraph = JSON.parse(readGraphFile(root, SESSION, 'wf-aborted')) as WorkflowGraph;
    expect(diskGraph.nodes[0]?.status).toBe('terminalized');
    expect(readWorkflowLease(root, SESSION, CALLER, 'wf-aborted').lease?.status).toBe(
      'terminalized'
    );
  });
});
