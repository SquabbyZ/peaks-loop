// tests/unit/cli/commands/workflow-terminalize-command.test.ts
//
// `peaks workflow terminalize` through the registered Commander subcommand:
// successful terminalization with graph/lease/event output, the
// --require-consumed refusal, missing-workflow and invalid-reason validation,
// error-code fallback and JSON/text output modes. Workflow state lives in temp
// project roots; the caller id is supplied through PEAKS_CALLER_ID.

import { Command } from 'commander';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import { registerWorkflowTerminalizeCommand } from '../../../../src/cli/commands/workflow-terminalize-command.js';
import {
  initWorkflow,
  readGraphFile
} from '../../../../src/services/workflow/workflow-presence-lifecycle.js';
import { writeGraph } from '../../../../src/services/workflow/workflow-graph-store.js';
import type { WorkflowGraph } from '../../../../src/services/workflow/workflow-graph-types.js';

declareDimensions('tests/unit/cli/commands/workflow-terminalize-command.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

const CALLER = 'caller-cli';
const SESSION = 'sid-cli';
const roots: string[] = [];
const originalCaller = process.env.PEAKS_CALLER_ID;
let savedExitCode: string | number | null | undefined;

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  warnings: string[];
  nextActions: string[];
};

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  process.env.PEAKS_CALLER_ID = CALLER;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  if (originalCaller === undefined) {
    delete process.env.PEAKS_CALLER_ID;
  } else {
    process.env.PEAKS_CALLER_ID = originalCaller;
  }
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-wf-terminalize-cli-'));
  roots.push(root);
  return root;
}

async function seedWorkflow(root: string, workflowId: string): Promise<void> {
  await initWorkflow({
    projectRoot: root,
    sessionId: SESSION,
    callerId: CALLER,
    skill: 'peaks-code',
    workflowId,
    graphRef: `graphs/${workflowId}.json`
  });
}

function markTerminalPending(root: string, workflowId: string): void {
  const graph = JSON.parse(readGraphFile(root, SESSION, workflowId)) as WorkflowGraph;
  const nodes = graph.nodes.map((node) =>
    node.kind === 'terminal' ? { ...node, status: 'envelope-received' as const } : node
  );
  writeGraph({
    projectRoot: root,
    sessionId: SESSION,
    graphRef: `graphs/${workflowId}.json`,
    workflowId,
    graph: { ...graph, nodes },
    holder: 'test-seed'
  });
}

async function runTerminalize(args: readonly string[]): Promise<{
  captured: CapturedIo;
  exitCode: number;
}> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  const workflow = program.command('workflow');
  registerWorkflowTerminalizeCommand(workflow, io);
  process.exitCode = 0;
  await program.parseAsync(['workflow', 'terminalize', ...args], { from: 'user' });
  return {
    captured,
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

function envelopeOf(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

describe('(render) successful terminalize output', () => {
  it('when terminalize succeeds in json mode, should return lease, graph, event and indexCleared', async () => {
    // given: an initialized workflow in a temp project
    // when: workflow terminalize runs with reason success and --json
    // then: the envelope reports the terminalized lease/graph and one event with exit 0
    const root = makeRoot();
    await seedWorkflow(root, 'wf-cli');

    const { captured, exitCode } = await runTerminalize([
      '--workflow',
      'wf-cli',
      '--reason',
      'success',
      '--project',
      root,
      '--session-id',
      SESSION,
      '--json'
    ]);

    expect(exitCode).toBe(0);
    const envelope = envelopeOf(captured);
    expect(envelope).toMatchObject({
      ok: true,
      command: 'workflow.terminalize',
      nextActions: [],
      data: {
        envelopeVersion: '4.0.8',
        indexCleared: true,
        lease: { status: 'terminalized', terminalReason: 'success' },
        events: [{ kind: 'workflow-terminalized', terminalReason: 'success' }]
      }
    });
    const graph = envelope.data['graph'] as WorkflowGraph;
    expect(graph.nodes.find((node) => node.kind === 'terminal')?.status).toBe('terminalized');
  });

  it('when terminalize succeeds without --json, should print the data payload', async () => {
    // given: an initialized workflow and no JSON flag
    // when: workflow terminalize runs with reason aborted
    // then: stdout carries the data JSON with the terminal graph and lease
    const root = makeRoot();
    await seedWorkflow(root, 'wf-text');

    const { captured, exitCode } = await runTerminalize([
      '--workflow',
      'wf-text',
      '--reason',
      'aborted',
      '--project',
      root,
      '--session-id',
      SESSION
    ]);

    expect(exitCode).toBe(0);
    const data = JSON.parse(captured.text()) as Record<string, unknown>;
    expect(data['envelopeVersion']).toBe('4.0.8');
    expect((data['lease'] as Record<string, unknown>)['status']).toBe('terminalized');
    expect(captured.stderrText()).toBe('');
  });
});

describe('(behavior) require-consumed passthrough', () => {
  it('when --require-consumed meets a pending envelope, should fail with the atomicity code', async () => {
    // given: an initialized workflow whose terminal node is envelope-received
    // when: workflow terminalize runs with --require-consumed and --json
    // then: the failure names the unconsumed envelope and exits 1
    const root = makeRoot();
    await seedWorkflow(root, 'wf-pending');
    markTerminalPending(root, 'wf-pending');

    const { captured, exitCode } = await runTerminalize([
      '--workflow',
      'wf-pending',
      '--reason',
      'success',
      '--require-consumed',
      '--project',
      root,
      '--session-id',
      SESSION,
      '--json'
    ]);

    expect(exitCode).toBe(1);
    expect(envelopeOf(captured)).toMatchObject({
      ok: false,
      command: 'workflow.terminalize',
      code: 'PEAKS_TERMINALIZE_ATOMICITY_FAILED',
      message: 'graph has 1 unconsumed envelope(s)'
    });
  });
});

describe('(a11y) validation failures and text-mode errors', () => {
  it('when --workflow is empty, should fail with the default atomicity code and exit 1', async () => {
    // given: an empty workflow id and a temp project
    // when: workflow terminalize runs with --json
    // then: the required-id error maps to the fallback code with message workflowId is required
    const root = makeRoot();
    const { captured, exitCode } = await runTerminalize([
      '--workflow',
      '',
      '--reason',
      'success',
      '--project',
      root,
      '--session-id',
      SESSION,
      '--json'
    ]);

    expect(exitCode).toBe(1);
    expect(envelopeOf(captured)).toMatchObject({
      ok: false,
      command: 'workflow.terminalize',
      code: 'PEAKS_TERMINALIZE_ATOMICITY_FAILED',
      message: 'workflowId is required'
    });
  });

  it('when the reason is invalid in text mode, should print the failure on stderr and exit 1', async () => {
    // given: an unsupported terminal reason and no JSON flag
    // when: workflow terminalize runs
    // then: stdout stays empty, stderr names the failure and exit code is 1
    const root = makeRoot();
    const { captured, exitCode } = await runTerminalize([
      '--workflow',
      'wf-invalid',
      '--reason',
      'bogus',
      '--project',
      root,
      '--session-id',
      SESSION
    ]);

    expect(exitCode).toBe(1);
    expect(captured.stdout).toEqual([]);
    expect(captured.stderrText()).toContain('PEAKS_TERMINALIZE_ATOMICITY_FAILED:');
    expect(captured.stderrText()).toContain('PEAKS_TERMINAL_REASON_INVALID: bogus');
  });
});
