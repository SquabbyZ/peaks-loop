// tests/unit/cli/commands/workflow-graph-commands.test.ts
//
// `peaks workflow graph show|list`: graph reading through the real store,
// workflow-id validation, session resolution (explicit, env, binding,
// unknown), coded vs default error codes, JSON/text envelopes and exit codes.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, withEnv } from '../../_setup/io.js';

const sessionControl = vi.hoisted(() => ({
  current: null as string | null,
  throwMessage: null as string | null,
  throwCode: null as string | null
}));

vi.mock('../../../../src/services/skills/skill-presence-service.js', () => ({
  getCurrentSessionId: () => {
    if (sessionControl.throwMessage !== null) {
      const error = new Error(sessionControl.throwMessage) as Error & { code?: string };
      if (sessionControl.throwCode !== null) error.code = sessionControl.throwCode;
      throw error;
    }
    return sessionControl.current;
  }
}));

import { registerWorkflowGraphCommands } from '../../../../src/cli/commands/workflow-graph-commands.js';
import { emptyGraph, writeGraph } from '../../../../src/services/workflow/workflow-graph-store.js';

declareDimensions('tests/unit/cli/commands/workflow-graph-commands.test.ts', [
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

const SID = '2026-12-22-session-graph';
const WF = 'wf-graph-test';
const roots: string[] = [];
let savedExitCode: typeof process.exitCode;

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-wf-graph-'));
  roots.push(root);
  return root;
}

function seedGraph(root: string): void {
  writeGraph({
    projectRoot: root,
    sessionId: SID,
    graphRef: `graphs/${WF}.json`,
    workflowId: WF,
    graph: emptyGraph({ workflowId: WF, rootSkill: 'peaks-code' })
  });
}

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  sessionControl.current = null;
  sessionControl.throwMessage = null;
  sessionControl.throwCode = null;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

async function runGraph(args: readonly string[]): Promise<{
  stdout: string;
  stderr: string;
  exitCode: number;
  envelope: Envelope;
}> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  const workflow = program.command('workflow');
  registerWorkflowGraphCommands(workflow, io);
  process.exitCode = 0;
  await program.parseAsync(['workflow', 'graph', ...args], { from: 'user' });
  const stdout = captured.text();
  let envelope: Envelope;
  try {
    envelope = JSON.parse(stdout) as Envelope;
  } catch {
    envelope = { ok: false, command: '', data: {}, warnings: [], nextActions: [] };
  }
  return {
    stdout,
    stderr: captured.stderrText(),
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0,
    envelope
  };
}

describe('(behavior) graph show validation', () => {
  it('when workflow id is missing, should fail with default PEAKS_GRAPH_NOT_FOUND and exit 1', async () => {
    // given: a seeded graph and no --workflow flag
    // when: graph show runs as JSON
    // then: the missing workflow throws an uncoded error mapped to the default code
    const root = makeRoot();
    seedGraph(root);
    const result = await runGraph(['show', '--session-id', SID, '--project', root, '--json']);
    expect(result.exitCode).toBe(1);
    expect(result.envelope).toMatchObject({
      ok: false,
      command: 'workflow.graph.show',
      code: 'PEAKS_GRAPH_NOT_FOUND',
      message: 'workflowId is required',
      data: { graph: null },
      nextActions: []
    });
  });

  it('when workflow id has a slash, should reject it with PEAKS_GRAPH_NOT_FOUND', async () => {
    // given: a seeded graph and an invalid workflow id
    // when: graph show runs with a slash id
    // then: the regex check refuses it and exit is 1
    const root = makeRoot();
    seedGraph(root);
    const result = await runGraph([
      'show',
      '--workflow',
      'bad/id',
      '--session-id',
      SID,
      '--project',
      root,
      '--json'
    ]);
    expect(result.exitCode).toBe(1);
    expect(result.envelope.code).toBe('PEAKS_GRAPH_NOT_FOUND');
    expect(result.envelope.message).toBe('workflowId is required');
  });

  it('when the graph file is missing, should surface the store error code', async () => {
    // given: a temp project with no seeded graph
    // when: graph show runs for a valid workflow id
    // then: the coded store error rides the envelope and exit is 1
    const root = makeRoot();
    const result = await runGraph([
      'show',
      '--workflow',
      WF,
      '--session-id',
      SID,
      '--project',
      root,
      '--json'
    ]);
    expect(result.exitCode).toBe(1);
    expect(result.envelope).toMatchObject({
      ok: false,
      command: 'workflow.graph.show',
      code: 'PEAKS_GRAPH_NOT_FOUND',
      data: { graph: null }
    });
    expect(result.envelope.message).toContain('graph not found');
  });
});

describe('(render) graph output modes', () => {
  it('when the graph exists, should print the ok envelope with the graph as JSON', async () => {
    // given: a graph written through the real store
    // when: graph show runs with --json
    // then: the envelope wraps the graph payload and exits 0
    const root = makeRoot();
    seedGraph(root);
    const result = await runGraph([
      'show',
      '--workflow',
      WF,
      '--session-id',
      SID,
      '--project',
      root,
      '--json'
    ]);
    expect(result.exitCode).toBe(0);
    expect(result.envelope).toMatchObject({
      ok: true,
      command: 'workflow.graph.show',
      data: { envelopeVersion: '4.0.8' }
    });
    const graph = result.envelope.data['graph'] as Record<string, unknown>;
    expect(graph['workflowId']).toBe(WF);
    expect(Array.isArray(graph['nodes'])).toBe(true);
  });

  it('when --json is omitted, should print the show payload directly', async () => {
    // given: a graph written through the real store
    // when: graph show runs without --json
    // then: stdout is the payload JSON carrying envelopeVersion and graph
    const root = makeRoot();
    seedGraph(root);
    const result = await runGraph([
      'show',
      '--workflow',
      WF,
      '--session-id',
      SID,
      '--project',
      root
    ]);
    expect(result.exitCode).toBe(0);
    const payload = JSON.parse(result.stdout) as Record<string, unknown>;
    expect(payload['envelopeVersion']).toBe('4.0.8');
    expect((payload['graph'] as Record<string, unknown>)['workflowId']).toBe(WF);
  });

  it('when graph list succeeds, should return the session id and empty graph list', async () => {
    // given: a temp project and an explicit session id
    // when: graph list runs as JSON and then without JSON
    // then: JSON carries the session id and non-JSON prints the same payload
    const root = makeRoot();
    const jsonResult = await runGraph(['list', '--session-id', SID, '--project', root, '--json']);
    expect(jsonResult.exitCode).toBe(0);
    expect(jsonResult.envelope).toMatchObject({
      ok: true,
      command: 'workflow.graph.list',
      data: { envelopeVersion: '4.0.8', sessionId: SID, graphs: [] }
    });
    const textResult = await runGraph(['list', '--session-id', SID, '--project', root]);
    expect(textResult.exitCode).toBe(0);
    expect(JSON.parse(textResult.stdout)).toEqual({
      envelopeVersion: '4.0.8',
      sessionId: SID,
      graphs: []
    });
  });
});

describe('(integration) session resolution and error codes', () => {
  it('when the session is unknown, should fail with PEAKS_SESSION_NOT_BOUND', async () => {
    // given: no explicit session, no env var and no bound session
    // when: graph list runs as JSON
    // then: the unknown sentinel throws and maps to PEAKS_SESSION_NOT_BOUND
    withEnv('PEAKS_SESSION_ID', undefined);
    const root = makeRoot();
    const result = await runGraph(['list', '--project', root, '--json']);
    expect(result.exitCode).toBe(1);
    expect(result.envelope).toMatchObject({
      ok: false,
      command: 'workflow.graph.list',
      code: 'PEAKS_SESSION_NOT_BOUND',
      data: { graphs: [] },
      nextActions: []
    });
    expect(result.envelope.message).toBe('PEAKS_SESSION_NOT_BOUND: no session id');
  });

  it('when the session comes from the env variable, should report that id', async () => {
    // given: PEAKS_SESSION_ID set to a scripted session id
    // when: graph list runs without --session-id
    // then: the env value wins and is reported in the envelope
    withEnv('PEAKS_SESSION_ID', 'env-session-7');
    const root = makeRoot();
    const result = await runGraph(['list', '--project', root, '--json']);
    expect(result.exitCode).toBe(0);
    expect(result.envelope.data['sessionId']).toBe('env-session-7');
  });

  it('when the session resolver throws a coded error, should surface that code', async () => {
    // given: getCurrentSessionId throwing an error with a code
    // when: graph list runs without an explicit session
    // then: the thrown code is carried on the failure envelope
    withEnv('PEAKS_SESSION_ID', undefined);
    sessionControl.throwMessage = 'session store unreadable';
    sessionControl.throwCode = 'PEAKS_SESSION_CORRUPT';
    const root = makeRoot();
    const result = await runGraph(['list', '--project', root, '--json']);
    expect(result.exitCode).toBe(1);
    expect(result.envelope).toMatchObject({
      ok: false,
      code: 'PEAKS_SESSION_CORRUPT',
      message: 'session store unreadable'
    });
  });
});

describe('(a11y) human-facing graph errors and command surface', () => {
  it('when show fails without --json, should print the failure line to stderr', async () => {
    // given: no graph file and no JSON flag
    // when: graph show runs
    // then: stdout is empty and stderr names the code and message
    const root = makeRoot();
    const result = await runGraph([
      'show',
      '--workflow',
      WF,
      '--session-id',
      SID,
      '--project',
      root
    ]);
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('PEAKS_GRAPH_NOT_FOUND: graph not found');
  });

  it('when list fails without --json, should print the failure line to stderr', async () => {
    // given: an unknown session and no JSON flag
    // when: graph list runs
    // then: stdout is empty and stderr names PEAKS_SESSION_NOT_BOUND
    withEnv('PEAKS_SESSION_ID', undefined);
    const root = makeRoot();
    const result = await runGraph(['list', '--project', root]);
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('PEAKS_SESSION_NOT_BOUND');
  });

  it('when the commands are registered, should expose graph show and list options', () => {
    // given: a fresh commander program
    // when: registerWorkflowGraphCommands installs the workflow graph commands
    // then: show and list exist with their option flags and descriptions
    const program = new Command();
    const { io } = makeCapturedIo();
    const workflow = program.command('workflow');
    registerWorkflowGraphCommands(workflow, io);
    const graph = workflow.commands.find((cmd) => cmd.name() === 'graph');
    expect(graph?.commands.map((cmd) => cmd.name())).toEqual(['show', 'list']);
    const show = graph?.commands.find((cmd) => cmd.name() === 'show');
    const list = graph?.commands.find((cmd) => cmd.name() === 'list');
    expect(show?.helpInformation()).toContain('--workflow <id>');
    expect(show?.helpInformation()).toContain('--session-id <sid>');
    expect(list?.helpInformation()).toContain('--project <path>');
    expect(list?.helpInformation()).toContain('--json');
  });
});
