// tests/unit/cli/dispatch-from-dag-role-optional.test.ts
//
// rid-531: `peaks sub-agent dispatch` declared `<role>` as a REQUIRED positional
// even though the `--from-dag` path ignores it — each DAG node carries its own
// role. So `dispatch --from-dag <file>` failed INSIDE commander with
// "missing required argument 'role'" before the action body ever ran, and every
// caller had to pass a throwaway role.
//
// The role is optional now. The warm path still needs one, so omitting it there
// is refused by the action body with MISSING_REQUIRED_ARGUMENT — never defaulted
// silently. Every arm below drives the REAL commander tree and the REAL action
// body, so the argument declaration and the guard are observed together.
//
// Dimensions: behavior (the optional/missing role decision), integration (the
// DAG file read and the nodes' roles), render (the --help surface) and a11y
// (refusal text, codes and exit codes). None omitted.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { parseCliEnvelope } from '~/src/cli/cli-envelope';
import { registerSubAgentCommands } from '~/src/cli/commands/sub-agent-commands.js';
import type { ProgramIO } from '~/src/cli/cli-helpers';

import { makeCapturedIo } from '../_setup/io.js';
import { declareDimensions } from '../_setup/4dim-template.js';

declareDimensions('tests/unit/cli/dispatch-from-dag-role-optional.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const SESSION_ID = '2026-11-29-session-5c8e65';
const RID = 'rid-531';

let project: string;

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), 'dispatch-role-optional-'));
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

/** A one-node DAG fixture; the node names the role the omitted positional lacks. */
function writeDag(): string {
  return writeDagNodes([{ id: 's1', role: 'rd', prompt: 'p' }]);
}

/** A DAG fixture whose nodes declare the given roles, in order. */
function writeDagNodes(nodes: readonly { id: string; role: string; prompt?: string }[]): string {
  const file = join(project, 'dag.json');
  writeFileSync(file, JSON.stringify({ nodes, edges: [] }), 'utf8');
  return file;
}

/** The `peaks sub-agent …` group mounted on a bare program, as the CLI does. */
function makeProgram(io: ProgramIO): Command {
  const program = new Command();
  registerSubAgentCommands(program, io);
  program.exitOverride();
  return program;
}

/** The registered `dispatch` command — the surface `--help` renders. */
function dispatchCommand(io: ProgramIO): Command {
  const program = makeProgram(io);
  const subAgent = program.commands.find((command) => command.name() === 'sub-agent');
  const dispatch = subAgent?.commands.find((command) => command.name() === 'dispatch');
  if (dispatch === undefined) throw new Error('dispatch command was not registered');
  return dispatch;
}

describe('Scenario: behavior — the role positional is optional, but the warm path still needs one', () => {
  it('when --from-dag is given without a role, should dispatch the DAG and exit 0', async () => {
    // given: a valid one-node DAG on disk and no role positional
    // when: the real dispatch command parses the argv
    // then: commander accepts the argv, the DAG runs, and the omitted role is derived from its nodes
    const dag = writeDag();
    const { io, captured } = makeCapturedIo();

    await makeProgram(io).parseAsync([
      'node',
      'peaks',
      'sub-agent',
      'dispatch',
      '--from-dag',
      dag,
      '--project',
      project,
      '--session-id',
      SESSION_ID,
      '--request-id',
      RID,
      '--json'
    ]);

    const envelope = parseCliEnvelope(captured.text());
    expect(envelope.ok).toBe(true);
    expect(envelope.data.dispatchCount).toBe(1);
    expect(envelope.data.role).toBe('rd');
    expect(process.exitCode ?? 0).toBe(0);
  });

  it('when neither a role nor --from-dag is given, should refuse with MISSING_REQUIRED_ARGUMENT', async () => {
    // given: the warm path invoked with --prompt but no role and no --from-dag
    // when: the real dispatch command parses the argv
    // then: the envelope names the missing role, offers both ways to supply one, and fails
    const { io, captured } = makeCapturedIo();

    await makeProgram(io).parseAsync([
      'node',
      'peaks',
      'sub-agent',
      'dispatch',
      '--prompt',
      'x',
      '--project',
      project,
      '--json'
    ]);

    const envelope = parseCliEnvelope(captured.text());
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('MISSING_REQUIRED_ARGUMENT');
    expect(envelope.message).toBe('role is required when --from-dag is not provided');
    expect(envelope.data.role).toBeNull();
    expect(envelope.data.toolCall).toBeNull();
    const nextActions = envelope.nextActions as readonly string[];
    expect(nextActions.join(' ')).toContain('peaks sub-agent dispatch <role> --prompt');
    expect(nextActions.join(' ')).toContain('--from-dag');
    expect(process.exitCode).toBe(1);
  });
});

describe('Scenario: integration — the DAG nodes supply the role when the positional is omitted', () => {
  it('when the DAG declares the same role twice, should stamp it once', async () => {
    // given: a two-node DAG whose nodes both declare rd and no role positional
    // when: the real dispatch command parses the argv
    // then: the derived run role is de-duplicated to rd and both nodes dispatch
    const dag = writeDagNodes([
      { id: 's1', role: 'rd', prompt: 'p' },
      { id: 's2', role: 'rd', prompt: 'p' }
    ]);
    const { io, captured } = makeCapturedIo();

    await makeProgram(io).parseAsync([
      'node',
      'peaks',
      'sub-agent',
      'dispatch',
      '--from-dag',
      dag,
      '--project',
      project,
      '--session-id',
      SESSION_ID,
      '--json'
    ]);

    const envelope = parseCliEnvelope(captured.text());
    expect(envelope.ok).toBe(true);
    expect(envelope.data.role).toBe('rd');
    expect(envelope.data.dispatchCount).toBe(2);
  });

  it('when the DAG declares distinct roles, should join them in node order', async () => {
    // given: a three-node DAG declaring rd, qa and rd again, with no role positional
    // when: the real dispatch command parses the argv
    // then: the derived run role is rd,qa in first-appearance order
    const dag = writeDagNodes([
      { id: 's1', role: 'rd', prompt: 'p' },
      { id: 's2', role: 'qa', prompt: 'p' },
      { id: 's3', role: 'rd', prompt: 'p' }
    ]);
    const { io, captured } = makeCapturedIo();

    await makeProgram(io).parseAsync([
      'node',
      'peaks',
      'sub-agent',
      'dispatch',
      '--from-dag',
      dag,
      '--project',
      project,
      '--session-id',
      SESSION_ID,
      '--json'
    ]);

    const envelope = parseCliEnvelope(captured.text());
    expect(envelope.ok).toBe(true);
    expect(envelope.data.role).toBe('rd,qa');
  });

  it('when a valid role is supplied with --from-dag, should stamp the supplied role over the nodes', async () => {
    // given: a DAG whose node declares qa, and an explicit rd positional
    // when: the real dispatch command parses the argv
    // then: the caller's role wins, so the override is observable
    const dag = writeDagNodes([{ id: 's1', role: 'qa', prompt: 'p' }]);
    const { io, captured } = makeCapturedIo();

    await makeProgram(io).parseAsync([
      'node',
      'peaks',
      'sub-agent',
      'dispatch',
      'rd',
      '--from-dag',
      dag,
      '--project',
      project,
      '--session-id',
      SESSION_ID,
      '--json'
    ]);

    const envelope = parseCliEnvelope(captured.text());
    expect(envelope.ok).toBe(true);
    expect(envelope.data.role).toBe('rd');
  });
});

describe('Scenario: render — the help surface documents the optional role', () => {
  it('when dispatch --help renders, should mark the role optional and name the --from-dag exception', () => {
    // given: the registered dispatch command
    // when: its help surface is rendered
    // then: a reader sees the optional bracket and the one path that may omit it
    const help = dispatchCommand(makeCapturedIo().io).helpInformation().replace(/\s+/g, ' ');
    expect(help).toContain('[role]');
    expect(help).toContain('required unless --from-dag is provided');
  });
});

describe('Scenario: a11y — every refusal names the missing role and how to supply it', () => {
  it('when the detached path omits the role, should refuse with MISSING_REQUIRED_ARGUMENT', async () => {
    // given: --mode detached, which never reads --from-dag, and no role
    // when: the real dispatch command parses the argv
    // then: the omission is refused before the detached runtime is touched
    const { io, captured } = makeCapturedIo();

    await makeProgram(io).parseAsync([
      'node',
      'peaks',
      'sub-agent',
      'dispatch',
      '--mode',
      'detached',
      '--project',
      project,
      '--json'
    ]);

    const envelope = parseCliEnvelope(captured.text());
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('MISSING_REQUIRED_ARGUMENT');
    expect(String(envelope.message)).toContain('role');
    expect(process.exitCode).toBe(1);
  });

  it('when an explicit invalid role accompanies --from-dag, should refuse INVALID_ROLE', async () => {
    // given: a valid DAG and a role carrying whitespace
    // when: the real dispatch command parses the argv
    // then: the invalid role is refused before any DAG work starts
    const dag = writeDag();
    const { io, captured } = makeCapturedIo();

    await makeProgram(io).parseAsync([
      'node',
      'peaks',
      'sub-agent',
      'dispatch',
      'a b',
      '--from-dag',
      dag,
      '--project',
      project,
      '--json'
    ]);

    const envelope = parseCliEnvelope(captured.text());
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('INVALID_ROLE');
    const nextActions = envelope.nextActions as readonly string[];
    expect(nextActions.join(' ')).toContain(
      'Use a non-empty role string with no control characters.'
    );
    expect(nextActions.join(' ')).toContain('Recommended:');
    expect(process.exitCode).toBe(1);
  });

  it('when --from-dag names a missing file and the role is omitted, should refuse INVALID_DAG', async () => {
    // given: no DAG file at the named path and no role positional
    // when: the real dispatch command parses the argv
    // then: the read failure is reported under the empty pre-read role rather than crashing
    const missing = join(project, 'no-such-dag.json');
    const { io, captured } = makeCapturedIo();

    await makeProgram(io).parseAsync([
      'node',
      'peaks',
      'sub-agent',
      'dispatch',
      '--from-dag',
      missing,
      '--project',
      project,
      '--json'
    ]);

    const envelope = parseCliEnvelope(captured.text());
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('INVALID_DAG');
    expect(envelope.data.role).toBe('');
    expect(process.exitCode).toBe(1);
  });

  it('when --from-dag uses an unknown lane and the role is omitted, should refuse INVALID_LANE', async () => {
    // given: a valid DAG, a misspelled lane, and no role positional
    // when: the real dispatch command parses the argv
    // then: the lane typo is refused rather than treated as "no fast lane"
    const dag = writeDag();
    const { io, captured } = makeCapturedIo();

    await makeProgram(io).parseAsync([
      'node',
      'peaks',
      'sub-agent',
      'dispatch',
      '--from-dag',
      dag,
      '--lane',
      'Fast',
      '--project',
      project,
      '--json'
    ]);

    const envelope = parseCliEnvelope(captured.text());
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('INVALID_LANE');
    const nextActions = envelope.nextActions as readonly string[];
    expect(nextActions.join(' ')).toContain('Pass --lane fast');
    expect(process.exitCode).toBe(1);
  });
});
