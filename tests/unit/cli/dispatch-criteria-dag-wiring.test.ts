// tests/unit/cli/dispatch-criteria-dag-wiring.test.ts
//
// The `--from-dag` path loads the project's criteria for the lane the DAG runs
// in and injects them into every first-level dispatch prompt. The loader maps
// `fast` to the `peaks-race-code` store lane and every other dispatch to
// `peaks-code`; the store is the only reader, so an absent lane yields an empty
// list rather than an error.
//
// These arms drive the REAL commander tree, the REAL `runLevels` and the REAL
// criterion store, so the lane mapping, the prompt injection, the envelope
// bookkeeping and the preflight refusals are observed together.
//
// Dimensions covered:
//   - behavior:    the lane-to-store mapping and the applied-ids bookkeeping.
//   - render:      the success envelope's criteria and lane fields.
//   - integration: a real temp project, a real DAG file and a real store.
//   - a11y:        the refusal codes, messages and exit codes.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { parseCliEnvelope } from '~/src/cli/cli-envelope';
import { runDispatchFromDag } from '~/src/cli/commands/dispatch-from-dag.js';
import { registerSubAgentCommands } from '~/src/cli/commands/sub-agent-commands.js';
import type { DispatchOptions } from '~/src/cli/commands/sub-agent-shared.js';
import type { ProgramIO } from '~/src/cli/cli-helpers';
import type { Criterion } from '~/src/services/control/criterion.js';
import { writeCriterion } from '~/src/services/control/criterion-store.js';

import { makeCapturedIo } from '../_setup/io.js';
import { declareDimensions } from '../_setup/4dim-template.js';

declareDimensions('tests/unit/cli/dispatch-criteria-dag-wiring.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const SESSION_ID = '2026-11-29-session-5c8e65';

let project: string;

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), 'dispatch-criteria-dag-'));
  process.exitCode = undefined;
});

afterEach(() => {
  process.exitCode = undefined;
  try {
    rmSync(project, { recursive: true, force: true });
  } catch {
    // Windows open-handle race on the tmp dir; reapable either way.
  }
});

/** The `peaks sub-agent …` group mounted on a bare program, as the CLI does. */
function makeProgram(io: ProgramIO): Command {
  const program = new Command();
  registerSubAgentCommands(program, io);
  program.exitOverride();
  return program;
}

/** A DAG fixture with the given nodes and edges. */
function writeDagFile(
  name: string,
  nodes: readonly { id: string; role: string; prompt?: string; files?: readonly string[] }[],
  edges: readonly { from: string; to: string }[] = []
): string {
  const file = join(project, name);
  writeFileSync(file, JSON.stringify({ nodes, edges }), 'utf8');
  return file;
}

/** A one-node DAG fixture. */
function writeDag(): string {
  return writeDagFile('dag.json', [{ id: 's1', role: 'rd', prompt: 'p' }]);
}

/** A one-node DAG that satisfies the fast lane's non-empty files[] rule. */
function writeFastDag(): string {
  return writeDagFile('dag.json', [{ id: 's1', role: 'rd', prompt: 'p', files: ['src/a.ts'] }]);
}

/** A valid active criterion. */
function criterion(id: string): Criterion {
  return {
    id,
    statement: `statement ${id}`,
    layer: 'method',
    status: 'active',
    predicate: { kind: 'gate-fail-at-least', gateId: 'verify-pipeline', count: 2 },
    supportingTickets: ['rid-1'],
    promotedAt: null,
    signature: null
  };
}

/** The argv a `--from-dag` dispatch is parsed from. */
function dispatchArgv(dag: string, lane?: string): string[] {
  return [
    'node',
    'peaks',
    'sub-agent',
    'dispatch',
    '--from-dag',
    dag,
    ...(lane === undefined ? [] : ['--lane', lane]),
    '--project',
    project,
    '--session-id',
    SESSION_ID,
    '--json'
  ];
}

describe('Scenario: behavior — a DAG dispatch injects the criteria in force', () => {
  it('when the peaks-code lane holds a criterion, should inject it into a plain DAG dispatch', async () => {
    // given: one active criterion in the peaks-code store lane and a one-node DAG
    // when: the real dispatch command runs --from-dag with no lane
    // then: the criterion reaches the prompt and is reported applied
    writeCriterion(project, 'peaks-code', criterion('c-code'));
    const { io, captured } = makeCapturedIo();

    await makeProgram(io).parseAsync(dispatchArgv(writeDag()));

    const envelope = parseCliEnvelope(captured.text());
    expect(envelope.ok).toBe(true);
    expect(envelope.data.appliedCriteria).toEqual({ s1: ['c-code'] });
    const toolCalls = envelope.data.toolCalls as readonly { args: { prompt: string } }[];
    expect(toolCalls[0]?.args.prompt ?? '').toContain('statement c-code');
  });

  it('when each store lane holds a criterion, should inject only the fast lane for --lane fast', async () => {
    // given: a criterion in each store lane and a DAG whose node declares files
    // when: the real dispatch command runs --lane fast
    // then: only the peaks-race-code criterion reaches the prompt
    writeCriterion(project, 'peaks-code', criterion('c-code'));
    writeCriterion(project, 'peaks-race-code', criterion('c-fast'));
    const { io, captured } = makeCapturedIo();

    await makeProgram(io).parseAsync(dispatchArgv(writeFastDag(), 'fast'));

    const envelope = parseCliEnvelope(captured.text());
    expect(envelope.ok).toBe(true);
    expect(envelope.data.appliedCriteria).toEqual({ s1: ['c-fast'] });
    const toolCalls = envelope.data.toolCalls as readonly { args: { prompt: string } }[];
    const prompt = toolCalls[0]?.args.prompt ?? '';
    expect(prompt).toContain('statement c-fast');
    expect(prompt).not.toContain('statement c-code');
  });
});

describe('Scenario: render — the success envelope carries the applied criteria', () => {
  it('when a plain dispatch runs, should report one tool call and no lane key', async () => {
    // given: one criterion in the peaks-code lane and a plain DAG
    // when: the real dispatch command parses the argv
    // then: the envelope holds one tool call, the applied record and no lane
    writeCriterion(project, 'peaks-code', criterion('c-code'));
    const { io, captured } = makeCapturedIo();

    await makeProgram(io).parseAsync(dispatchArgv(writeDag()));

    const envelope = parseCliEnvelope(captured.text());
    expect(envelope.data.toolCalls).toHaveLength(1);
    expect('lane' in envelope.data).toBe(false);
  });

  it('when --lane fast runs, should stamp the fast lane in the envelope', async () => {
    // given: a fast-lane DAG and the fast lane
    // when: the real dispatch command parses the argv
    // then: the envelope names the lane it ran on
    const { io, captured } = makeCapturedIo();

    await makeProgram(io).parseAsync(dispatchArgv(writeFastDag(), 'fast'));

    const envelope = parseCliEnvelope(captured.text());
    expect(envelope.data.lane).toBe('fast');
  });
});

describe('Scenario: integration — the branch reads real files and stops on a bad DAG', () => {
  it('when runDispatchFromDag is called without a DAG on options, should return silently', async () => {
    // given: a valid role and options that carry no --from-dag file
    // when: the branch body runs directly
    // then: it returns before resolving any DAG and writes nothing
    const { io, captured } = makeCapturedIo();
    const options: DispatchOptions = { project };

    await runDispatchFromDag('rd', options, true, io);

    expect(captured.text()).toBe('');
    expect(process.exitCode ?? 0).toBe(0);
  });

  it('when the DAG is a two-node cycle, should refuse INVALID_DAG from the topological stage', async () => {
    // given: a cycle a→b→a that passes validateDag but has no topological order
    // when: the real dispatch command parses the argv
    // then: the topological failure is emitted rather than dispatched
    const dag = writeDagFile(
      'cycle.json',
      [
        { id: 'a', role: 'rd', prompt: 'p' },
        { id: 'b', role: 'rd', prompt: 'p' }
      ],
      [
        { from: 'a', to: 'b' },
        { from: 'b', to: 'a' }
      ]
    );
    const { io, captured } = makeCapturedIo();

    await makeProgram(io).parseAsync(dispatchArgv(dag));

    const envelope = parseCliEnvelope(captured.text());
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('INVALID_DAG');
    expect(String(envelope.message)).toContain('topologicalLevels failed');
  });

  it('when the project selects the z-code IDE, should refuse IDE_NOT_SUPPORTED', async () => {
    // given: a project whose .zcode directory selects the null sub-agent dispatcher
    // when: the real dispatch command parses the argv with a valid DAG
    // then: the role is refused as unsupported instead of being dispatched
    mkdirSync(join(project, '.zcode'), { recursive: true });
    const { io, captured } = makeCapturedIo();

    await makeProgram(io).parseAsync(dispatchArgv(writeDag()));

    const envelope = parseCliEnvelope(captured.text());
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('IDE_NOT_SUPPORTED');
    expect(String(envelope.message)).toContain('does not support role');
    const nextActions = envelope.nextActions as readonly string[];
    expect(nextActions.join(' ')).toContain('Switch to a registered IDE');
  });
});

describe('Scenario: a11y — every refusal names its cause and fails the process', () => {
  it('when --lane fast runs a DAG whose node declares no files, should refuse FAST_LANE_FILES_REQUIRED', async () => {
    // given: a DAG node with no files[] and the fast lane
    // when: the real dispatch command parses the argv
    // then: the fast-lane precondition is refused before any dispatch
    const { io, captured } = makeCapturedIo();

    await makeProgram(io).parseAsync(dispatchArgv(writeDag(), 'fast'));

    const envelope = parseCliEnvelope(captured.text());
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('FAST_LANE_FILES_REQUIRED');
    expect(process.exitCode).toBe(1);
  });

  it('when --lane is misspelled, should name the accepted lane in the message', async () => {
    // given: a valid DAG and a misspelled lane
    // when: the real dispatch command parses the argv
    // then: the refusal names the only accepted lane
    const { io, captured } = makeCapturedIo();

    await makeProgram(io).parseAsync(dispatchArgv(writeDag(), 'Fast'));

    const envelope = parseCliEnvelope(captured.text());
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('INVALID_LANE');
    expect(String(envelope.message)).toContain('unknown lane "Fast"');
    expect(process.exitCode).toBe(1);
  });
});
