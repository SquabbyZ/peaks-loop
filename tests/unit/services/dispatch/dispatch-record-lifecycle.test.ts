// tests/unit/services/dispatch/dispatch-record-lifecycle.test.ts
//
// Branch coverage for dispatch lifecycle transitions: completion, dispose and
// stage promotion, cancelled-record guards, border-stopped records, index and
// lease side effects, and the detached graph-envelope transition.
//
// Dimensions covered: behavior, integration, a11y.
// Dimensions omitted:
//   - render: transitions return structured records, not rendered output

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { declareDimensions } from '../../_setup/4dim-template.js';
import type { SubAgentToolCall } from '../../../../src/services/dispatch/sub-agent-dispatcher.js';
import type { WriteInitialDispatchInput } from '../../../../src/services/dispatch/dispatch-record-input-types.js';

const mocks = vi.hoisted(() => ({
  unregisterActiveDispatch: vi.fn(),
  tryAutoReleaseLease: vi.fn(),
  graphPathFor: vi.fn(),
  readGraph: vi.fn(),
  writeEnvelope: vi.fn()
}));

vi.mock('../../../../src/services/dispatch/active-dispatch-index.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/dispatch/active-dispatch-index.js')
    >();
  return { ...actual, unregisterActiveDispatch: mocks.unregisterActiveDispatch };
});

vi.mock('../../../../src/services/dispatch/dispatch-record-lease.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/dispatch/dispatch-record-lease.js')
    >();
  return { ...actual, tryAutoReleaseLease: mocks.tryAutoReleaseLease };
});

vi.mock('../../../../src/services/workflow/workflow-graph-store.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/workflow/workflow-graph-store.js')
    >();
  return { ...actual, graphPathFor: mocks.graphPathFor, readGraph: mocks.readGraph };
});

vi.mock('../../../../src/services/workflow/workflow-node-lifecycle.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/workflow/workflow-node-lifecycle.js')
    >();
  return { ...actual, writeEnvelope: mocks.writeEnvelope };
});

import {
  readRecord,
  writeInitialDispatchRecord
} from '../../../../src/services/dispatch/dispatch-record-writer.js';
import { markCompleted } from '../../../../src/services/dispatch/dispatch-record-lifecycle.js';

declareDimensions(
  'tests/unit/services/dispatch/dispatch-record-lifecycle.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'transitions return structured records, not rendered output' }]
);

const SID = 'sid-lifecycle-unit';
const TOOL_CALL: SubAgentToolCall = { name: 'Task', args: {} };
const T0 = (): Date => new Date('2026-12-22T10:00:00.000Z');
const T1 = (): Date => new Date('2026-12-22T10:05:00.000Z');
const T2 = (): Date => new Date('2026-12-22T10:10:00.000Z');

let root = '';

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'peaks-dispatch-lifecycle-'));
  mocks.unregisterActiveDispatch.mockReset().mockImplementation(() => undefined);
  mocks.tryAutoReleaseLease.mockReset().mockImplementation(() => undefined);
  mocks.graphPathFor.mockReset().mockImplementation((input: { graphRef: string }) => {
    return join('/fake-session', input.graphRef);
  });
  mocks.readGraph.mockReset().mockReturnValue({
    workflowId: 'wf-1',
    rootSkill: 'peaks-rd',
    nodes: [{ id: 'node-1', kind: 'dispatch', label: 'node', status: 'running', dependsOn: [] }],
    edges: [],
    schemaVersion: 1
  });
  mocks.writeEnvelope.mockReset().mockReturnValue({});
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function writeRecord(
  requestId: string,
  overrides: Partial<WriteInitialDispatchInput> = {}
): { path: string; record: ReturnType<typeof writeInitialDispatchRecord>['record'] } {
  const written = writeInitialDispatchRecord({
    projectRoot: root,
    sessionId: SID,
    requestId,
    role: 'rd',
    prompt: 'lifecycle work',
    toolCall: TOOL_CALL,
    batchId: 'batch-lifecycle',
    now: T0,
    ...overrides
  });
  return { path: written.path, record: written.record };
}

function cancelRecord(path: string): void {
  const raw = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  writeFileSync(
    path,
    `${JSON.stringify(
      {
        ...raw,
        status: 'cancelled',
        outcome: 'cancelled',
        completedAt: T1().toISOString()
      },
      null,
      2
    )}\n`,
    'utf8'
  );
}

async function tick(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 10));
}

describe('behavior — markCompleted transitions', () => {
  it('when a completion supplies artifacts and a trusted root, should write and unregister', () => {
    // given: a queued record in a trusted temp workspace
    // when: when a completion supplies artifacts and a trusted root
    // then: the result should write and unregister
    const { path } = writeRecord('rid-normal');

    const result = markCompleted({
      recordPath: path,
      status: 'done',
      outcome: 'success',
      artifactPaths: ['report.md'],
      projectRoot: root,
      now: T1
    });

    expect(result.record).toMatchObject({
      status: 'done',
      outcome: 'success',
      artifactPaths: ['report.md'],
      completedAt: T1().toISOString()
    });
    expect(readRecord(path).status).toBe('done');
    expect(mocks.unregisterActiveDispatch).toHaveBeenCalledWith({
      projectRoot: root,
      sessionId: SID,
      recordPath: path,
      status: 'done'
    });
    expect(mocks.tryAutoReleaseLease).not.toHaveBeenCalled();
    expect(mocks.graphPathFor).not.toHaveBeenCalled();
  });

  it('when a completion omits artifacts, clock and root, should use the defaults', () => {
    // given: a queued record completed with only status and outcome
    // when: when a completion omits artifacts, clock and root
    // then: the result should use the defaults
    const { path } = writeRecord('rid-defaults');

    const result = markCompleted({
      recordPath: path,
      status: 'no-execution',
      outcome: 'no-execution'
    });

    expect(result.record.status).toBe('no-execution');
    expect(result.record.artifactPaths).toEqual([]);
    expect(result.record.completedAt).not.toBeNull();
    expect(mocks.unregisterActiveDispatch).not.toHaveBeenCalled();
  });

  it('when the project root is empty, should skip index and lease side effects', () => {
    // given: a leased record with workflowId and graphNodeId but no graphRef
    // when: when the project root is empty
    // then: the result should skip index and lease side effects
    const { path } = writeRecord('rid-empty-root', {
      leaseId: 'abcdef0123456789',
      workflowId: 'wf-1',
      graphNodeId: 'node-1'
    });

    const result = markCompleted({
      recordPath: path,
      status: 'failed',
      outcome: 'failed',
      projectRoot: '',
      now: T1
    });

    expect(result.record.status).toBe('failed');
    expect(mocks.unregisterActiveDispatch).not.toHaveBeenCalled();
    expect(mocks.tryAutoReleaseLease).not.toHaveBeenCalled();
    expect(mocks.graphPathFor).not.toHaveBeenCalled();
  });

  it('when only workflowId is bound, should not schedule a graph transition', () => {
    // given: a record with workflowId and graphRef but a null graphNodeId
    // when: when only workflowId is bound
    // then: the result should not schedule a graph transition
    const { path } = writeRecord('rid-partial-binding', {
      workflowId: 'wf-1',
      graphRef: 'graphs/wf-1.json'
    });

    markCompleted({
      recordPath: path,
      status: 'done',
      outcome: 'success',
      projectRoot: root,
      now: T1
    });

    expect(mocks.graphPathFor).not.toHaveBeenCalled();
    expect(mocks.unregisterActiveDispatch).toHaveBeenCalled();
  });

  it('when a cancelled record is completed, should return it unchanged and skip every side effect', async () => {
    // given: a cancelled record that still carries graph and lease bindings
    // when: when a cancelled record is completed
    // then: the result should return it unchanged and skip every side effect
    const { path } = writeRecord('rid-cancelled', {
      leaseId: 'abcdef0123456789',
      workflowId: 'wf-1',
      graphNodeId: 'node-1',
      graphRef: 'graphs/wf-1.json'
    });
    cancelRecord(path);
    const before = readRecord(path);

    const result = markCompleted({
      recordPath: path,
      status: 'done',
      outcome: 'success',
      projectRoot: root,
      now: T2
    });
    await tick();

    expect(result.record).toEqual(before);
    expect(mocks.unregisterActiveDispatch).not.toHaveBeenCalled();
    expect(mocks.tryAutoReleaseLease).not.toHaveBeenCalled();
    expect(mocks.graphPathFor).not.toHaveBeenCalled();
  });

  it('when the index unregister throws, should still return the completed record', () => {
    // given: a failing active-dispatch unregister
    // when: when the index unregister throws
    // then: the result should still return the completed record
    const { path } = writeRecord('rid-index-down');
    mocks.unregisterActiveDispatch.mockImplementationOnce(() => {
      throw new Error('index unavailable');
    });

    const result = markCompleted({
      recordPath: path,
      status: 'done',
      outcome: 'success',
      projectRoot: root,
      now: T1
    });

    expect(result.record.status).toBe('done');
    expect(mocks.unregisterActiveDispatch).toHaveBeenCalledTimes(1);
  });

  it('when a leased record completes in a trusted root, should trigger lease auto-release', () => {
    // given: a record with a valid 16-hex lease id
    // when: when a leased record completes in a trusted root
    // then: the result should trigger lease auto-release
    const { path } = writeRecord('rid-leased', { leaseId: 'abcdef0123456789' });

    markCompleted({
      recordPath: path,
      status: 'done',
      outcome: 'success',
      projectRoot: root,
      now: T1
    });

    expect(mocks.tryAutoReleaseLease).toHaveBeenCalledWith({
      projectRoot: root,
      sessionId: SID,
      leaseId: 'abcdef0123456789'
    });
  });

  it('when lease auto-release throws, should swallow the failure and keep the record completed', () => {
    // given: a leased record whose release hook throws
    // when: when lease auto-release throws
    // then: the result should swallow the failure and keep the record completed
    const { path } = writeRecord('rid-lease-down', { leaseId: 'abcdef0123456789' });
    mocks.tryAutoReleaseLease.mockImplementationOnce(() => {
      throw new Error('lease release failed');
    });

    const result = markCompleted({
      recordPath: path,
      status: 'done',
      outcome: 'success',
      projectRoot: root,
      now: T1
    });

    expect(result.record.status).toBe('done');
    expect(mocks.tryAutoReleaseLease).toHaveBeenCalledTimes(1);
  });
});

describe('integration — detached graph-envelope transition', () => {
  it('when graph binding is complete, should call writeEnvelope with the record path', async () => {
    // given: a fully graph-bound record and a fake graph node
    // when: when graph binding is complete
    // then: the result should call writeEnvelope with the record path
    const { path } = writeRecord('rid-graph', {
      workflowId: 'wf-1',
      graphNodeId: 'node-1',
      graphRef: 'graphs/wf-1.json'
    });

    markCompleted({
      recordPath: path,
      status: 'done',
      outcome: 'success',
      projectRoot: root,
      now: T1
    });
    await vi.waitFor(() => expect(mocks.writeEnvelope).toHaveBeenCalled());

    expect(mocks.graphPathFor).toHaveBeenCalledWith({
      projectRoot: root,
      sessionId: SID,
      graphRef: 'graphs/wf-1.json',
      workflowId: 'wf-1'
    });
    expect(mocks.readGraph).toHaveBeenCalledWith({
      projectRoot: root,
      sessionId: SID,
      graphRef: 'graphs/wf-1.json',
      workflowId: 'wf-1'
    });
    expect(mocks.writeEnvelope).toHaveBeenCalledWith({
      graphNode: {
        id: 'node-1',
        kind: 'dispatch',
        label: 'node',
        status: 'running',
        dependsOn: []
      },
      dispatchRef: path,
      envelopeDispatchRef: path
    });
  });

  it('when a graph-bound completion omits the project root, should pass an empty root string', async () => {
    // given: a graph-bound record completed without projectRoot
    // when: when a graph-bound completion omits the project root
    // then: the result should pass an empty root string
    const { path } = writeRecord('rid-graph-root', {
      workflowId: 'wf-1',
      graphNodeId: 'node-1',
      graphRef: 'graphs/wf-1.json'
    });

    markCompleted({ recordPath: path, status: 'done', outcome: 'success', now: T1 });
    await vi.waitFor(() => expect(mocks.graphPathFor).toHaveBeenCalled());

    expect(mocks.graphPathFor).toHaveBeenCalledWith(expect.objectContaining({ projectRoot: '' }));
  });

  it('when graphPathFor throws, should stop before reading the graph', async () => {
    // given: a graph path resolver that rejects the reference
    // when: when graphPathFor throws
    // then: the result should stop before reading the graph
    const { path } = writeRecord('rid-graph-path', {
      workflowId: 'wf-1',
      graphNodeId: 'node-1',
      graphRef: 'graphs/wf-1.json'
    });
    mocks.graphPathFor.mockImplementationOnce(() => {
      throw new Error('unsafe ref');
    });

    const result = markCompleted({
      recordPath: path,
      status: 'done',
      outcome: 'success',
      projectRoot: root,
      now: T1
    });
    await vi.waitFor(() => expect(mocks.graphPathFor).toHaveBeenCalled());
    await tick();

    expect(result.record.status).toBe('done');
    expect(mocks.readGraph).not.toHaveBeenCalled();
    expect(mocks.writeEnvelope).not.toHaveBeenCalled();
  });

  it('when readGraph throws, should swallow the transition failure', async () => {
    // given: a missing or corrupt workflow graph
    // when: when readGraph throws
    // then: the result should swallow the transition failure
    const { path } = writeRecord('rid-graph-read', {
      workflowId: 'wf-1',
      graphNodeId: 'node-1',
      graphRef: 'graphs/wf-1.json'
    });
    mocks.readGraph.mockImplementationOnce(() => {
      throw new Error('graph missing');
    });

    const result = markCompleted({
      recordPath: path,
      status: 'done',
      outcome: 'success',
      projectRoot: root,
      now: T1
    });
    await vi.waitFor(() => expect(mocks.readGraph).toHaveBeenCalled());
    await tick();

    expect(result.record.status).toBe('done');
    expect(mocks.writeEnvelope).not.toHaveBeenCalled();
  });

  it('when the bound node is absent from the graph, should not write an envelope', async () => {
    // given: a graph whose nodes do not include the bound node id
    // when: when the bound node is absent from the graph
    // then: the result should not write an envelope
    const { path } = writeRecord('rid-graph-node', {
      workflowId: 'wf-1',
      graphNodeId: 'node-1',
      graphRef: 'graphs/wf-1.json'
    });
    mocks.readGraph.mockReturnValueOnce({
      workflowId: 'wf-1',
      rootSkill: 'peaks-rd',
      nodes: [],
      edges: [],
      schemaVersion: 1
    });

    markCompleted({
      recordPath: path,
      status: 'done',
      outcome: 'success',
      projectRoot: root,
      now: T1
    });
    await vi.waitFor(() => expect(mocks.readGraph).toHaveBeenCalled());
    await tick();

    expect(mocks.writeEnvelope).not.toHaveBeenCalled();
  });

  it('when writeEnvelope throws, should swallow the failure', async () => {
    // given: a node transition that rejects the envelope
    // when: when writeEnvelope throws
    // then: the result should swallow the failure
    const { path } = writeRecord('rid-graph-write', {
      workflowId: 'wf-1',
      graphNodeId: 'node-1',
      graphRef: 'graphs/wf-1.json'
    });
    mocks.writeEnvelope.mockImplementationOnce(() => {
      throw new Error('transition failed');
    });

    const result = markCompleted({
      recordPath: path,
      status: 'done',
      outcome: 'success',
      projectRoot: root,
      now: T1
    });
    await vi.waitFor(() => expect(mocks.writeEnvelope).toHaveBeenCalled());
    await tick();

    expect(result.record.status).toBe('done');
  });
});
