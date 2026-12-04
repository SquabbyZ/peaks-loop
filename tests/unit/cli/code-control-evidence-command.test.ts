// tests/unit/cli/code-control-evidence-command.test.ts
//
// The observable surface of `peaks code control evidence`: the command tree it
// mounts, the JSON envelope and human lines it prints, the session it resolves,
// and the refusal when no session is available. The fixtures write real dispatch
// records and observability events on a temp root, so the command's read path is
// exercised end to end rather than mocked.
//
// Dimensions covered: render, behavior, a11y, integration.

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Command } from 'commander';
import { describe, expect, it, vi } from 'vitest';

import type { ProgramIO } from '~/src/cli/cli-helpers.js';
import { registerCodeControlEvidenceCommand } from '~/src/cli/commands/code-control-evidence-command.js';
import { resolveCanonicalProjectRoot } from '~/src/services/config/config-safety.js';
import { readControlEvidence } from '~/src/services/control/evidence-reader.js';
import { writeInitialDispatchRecord } from '~/src/services/dispatch/dispatch-record-writer.js';
import { emitObservabilityEvent } from '~/src/services/observability/observability-service.js';
import { declareDimensions } from '../_setup/4dim-template.js';
import { makeCapturedIo } from '../_setup/io.js';

declareDimensions('tests/unit/cli/code-control-evidence-command.test.ts', [
  'render',
  'behavior',
  'a11y',
  'integration'
]);

const SESSION_A = '2026-11-29-session-a';
const SESSION_B = '2026-11-29-session-b';
const DISPATCH_AT = '2026-11-29T00:00:00.000Z';
const PASS_AT = '2026-11-29T00:30:00.000Z';
const FAIL_AT = '2026-11-29T01:00:00.000Z';

function tempRoot(): string {
  return mkdtempSync(join(tmpdir(), 'peaks-control-evidence-command-'));
}

/** A dispatch record on the temp root for the given rid. */
function writeDispatch(input: {
  projectRoot: string;
  sessionId: string;
  requestId: string;
  at?: string;
}): void {
  writeInitialDispatchRecord({
    projectRoot: input.projectRoot,
    sessionId: input.sessionId,
    requestId: input.requestId,
    role: 'rd',
    prompt: 'evidence fixture',
    toolCall: {
      name: 'Task',
      args: { subagent_type: 'general-purpose', description: 'fixture', prompt: 'evidence fixture' }
    },
    batchId: 'batch-1',
    now: () => new Date(input.at ?? DISPATCH_AT),
    sliceRid: input.requestId
  });
}

/** A gate event on the temp root for the given rid. */
function emitGate(input: {
  projectRoot: string;
  sessionId: string;
  rid: string;
  outcome: 'pass' | 'fail';
  at: string;
}): void {
  const result = emitObservabilityEvent(
    {
      schemaVersion: 1,
      ts: input.at,
      sessionId: input.sessionId,
      category: 'gate',
      sliceRid: input.rid,
      detail: { gateId: `g-${input.outcome}`, outcome: input.outcome }
    },
    { projectRoot: input.projectRoot }
  );
  expect(result.written).toBe(true);
}

/** The evidence command mounted under `peaks code control`. */
function makeProgram(io: ProgramIO = {} as never): Command {
  const program = new Command();
  const code = program.command('code', { hidden: true });
  const control = code.command('control', { hidden: true });
  registerCodeControlEvidenceCommand(control, io);
  program.exitOverride();
  return program;
}

function evidenceCommand(program: Command): Command {
  const code = program.commands.find((command) => command.name() === 'code');
  const control = code?.commands.find((command) => command.name() === 'control');
  const evidence = control?.commands.find((command) => command.name() === 'evidence');
  if (evidence === undefined) throw new Error('evidence command is not mounted');
  return evidence;
}

function evidenceArgs(
  root: string,
  options: { rid?: string; sessionId?: string; json?: boolean } = {}
): string[] {
  const argv = ['node', 'peaks', 'code', 'control', 'evidence', '--project', root];
  if (options.rid !== undefined) argv.push('--rid', options.rid);
  if (options.sessionId !== undefined) argv.push('--session-id', options.sessionId);
  if (options.json === true) argv.push('--json');
  return argv;
}

/** A program whose command module was loaded with a fixed active session. */
async function makeProgramWithActiveSid(io: ProgramIO, activeSid: string): Promise<Command> {
  vi.doMock('~/src/cli/commands/code-runtime-session.js', () => ({
    readActiveSid: () => activeSid
  }));
  vi.resetModules();
  const fresh = await import('~/src/cli/commands/code-control-evidence-command.js');
  vi.doUnmock('~/src/cli/commands/code-runtime-session.js');
  const program = new Command();
  const code = program.command('code', { hidden: true });
  const control = code.command('control', { hidden: true });
  fresh.registerCodeControlEvidenceCommand(control, io);
  program.exitOverride();
  return program;
}

describe('Scenario: render — the evidence command documents its contract', () => {
  it('when the command tree is built, should document every option', () => {
    // given: the evidence command mounted under peaks code control
    // when: its name, description and options are read
    // then: every documented phrase survives unchanged
    const evidence = evidenceCommand(makeProgram());

    expect(evidence.name()).toBe('evidence');
    expect(evidence.description()).toBe(
      'Print the read-only evidence rows and escape lengths for a session'
    );
    expect(evidence.options.map((option) => [option.flags, option.description])).toEqual([
      ['--project <path>', 'project root'],
      ['--rid <rid>', 'only report this slice rid'],
      ['--session-id <sid>', 'override session id (default: read from active presence)'],
      ['--json', 'print machine-readable JSON envelope']
    ]);
  });
});

describe('Scenario: render — the evidence command prints one line per rid', () => {
  it('when two rids exist, should print dispatch, pass, fail and escape counts', async () => {
    // given: a rid with a pass then a fail, and a rid with a dispatch only
    // when: evidence runs without --json
    // then: one line per rid reports the counts and the escape or none
    const root = tempRoot();
    writeDispatch({ projectRoot: root, sessionId: SESSION_A, requestId: 'rid-1' });
    emitGate({
      projectRoot: root,
      sessionId: SESSION_A,
      rid: 'rid-1',
      outcome: 'pass',
      at: PASS_AT
    });
    emitGate({
      projectRoot: root,
      sessionId: SESSION_A,
      rid: 'rid-1',
      outcome: 'fail',
      at: FAIL_AT
    });
    writeDispatch({ projectRoot: root, sessionId: SESSION_A, requestId: 'rid-2' });
    const { io, captured } = makeCapturedIo();

    await makeProgram(io).parseAsync(evidenceArgs(root, { sessionId: SESSION_A }));

    expect(captured.stdout).toEqual([
      'rid=rid-1 dispatch=1 pass=1 fail=1 escape=1 setpoint=unset\nrid=rid-2 dispatch=1 pass=0 fail=0 escape=none setpoint=unset\n'
    ]);
  });
});

describe('Scenario: behavior — the evidence command reports or stays silent', () => {
  it('when --json is passed, should print the ok envelope with the report', async () => {
    // given: a rid with a dispatch and a failing gate
    // when: evidence runs with --json
    // then: the envelope carries the same report the reader returns
    const root = tempRoot();
    writeDispatch({ projectRoot: root, sessionId: SESSION_A, requestId: 'rid-1' });
    emitGate({
      projectRoot: root,
      sessionId: SESSION_A,
      rid: 'rid-1',
      outcome: 'fail',
      at: FAIL_AT
    });
    const { io, captured } = makeCapturedIo();
    const expectedRoot = resolveCanonicalProjectRoot(root);
    const expected = {
      ok: true,
      command: 'code.control.evidence',
      data: readControlEvidence({ projectRoot: expectedRoot, sessionId: SESSION_A }),
      warnings: [],
      nextActions: []
    };

    await makeProgram(io).parseAsync(evidenceArgs(root, { sessionId: SESSION_A, json: true }));

    expect(JSON.parse(captured.text())).toEqual(expected);
  });

  it('when there is no evidence, should print nothing rather than an empty line', async () => {
    // given: a temp root with no dispatch record and no gate event
    // when: evidence runs without --json
    // then: no line is printed
    const root = tempRoot();
    const { io, captured } = makeCapturedIo();

    await makeProgram(io).parseAsync(evidenceArgs(root, { sessionId: SESSION_A }));

    expect(captured.stdout).toEqual([]);
  });

  it('when a rid is requested, should print only that rid', async () => {
    // given: two rids that each dispatched and failed
    // when: evidence runs with --rid rid-1
    // then: only rid-1 is printed
    const root = tempRoot();
    for (const rid of ['rid-1', 'rid-2']) {
      writeDispatch({ projectRoot: root, sessionId: SESSION_A, requestId: rid });
      emitGate({ projectRoot: root, sessionId: SESSION_A, rid, outcome: 'fail', at: FAIL_AT });
    }
    const { io, captured } = makeCapturedIo();

    await makeProgram(io).parseAsync(evidenceArgs(root, { sessionId: SESSION_A, rid: 'rid-1' }));

    expect(captured.stdout).toEqual([
      'rid=rid-1 dispatch=1 pass=0 fail=1 escape=0 setpoint=unset\n'
    ]);
  });
});

describe('Scenario: a11y — an unresolvable session is refused', () => {
  it('when no session is given and none is active, should refuse with its code', async () => {
    // given: a temp root with no active presence lease
    // when: evidence runs without --session-id
    // then: the parse rejects with exit code 1 and the missing-session code
    const root = tempRoot();
    const program = makeProgram();

    await expect(program.parseAsync(evidenceArgs(root))).rejects.toMatchObject({
      exitCode: 1,
      code: 'CONTROL_EVIDENCE_SESSION_MISSING',
      message: 'no active session; pass --session-id <sid>'
    });
  });
});

describe('Scenario: integration — the session is chosen by override or active presence', () => {
  it('when --session-id overrides the active session, should read the override', async () => {
    // given: rid-a recorded in session a, rid-b in session b, and b active
    // when: evidence runs with --session-id session a
    // then: only rid-a is printed
    const root = tempRoot();
    writeDispatch({ projectRoot: root, sessionId: SESSION_A, requestId: 'rid-a' });
    emitGate({
      projectRoot: root,
      sessionId: SESSION_A,
      rid: 'rid-a',
      outcome: 'fail',
      at: FAIL_AT
    });
    writeDispatch({ projectRoot: root, sessionId: SESSION_B, requestId: 'rid-b' });
    emitGate({
      projectRoot: root,
      sessionId: SESSION_B,
      rid: 'rid-b',
      outcome: 'fail',
      at: FAIL_AT
    });
    const { io, captured } = makeCapturedIo();
    const program = await makeProgramWithActiveSid(io, SESSION_B);

    await program.parseAsync(evidenceArgs(root, { sessionId: SESSION_A }));

    expect(captured.stdout).toEqual([
      'rid=rid-a dispatch=1 pass=0 fail=1 escape=0 setpoint=unset\n'
    ]);
  });

  it('when --session-id is absent, should read the active presence session', async () => {
    // given: rid-a recorded in session a, rid-b in session b, and b active
    // when: evidence runs without --session-id
    // then: only rid-b is printed
    const root = tempRoot();
    writeDispatch({ projectRoot: root, sessionId: SESSION_A, requestId: 'rid-a' });
    emitGate({
      projectRoot: root,
      sessionId: SESSION_A,
      rid: 'rid-a',
      outcome: 'fail',
      at: FAIL_AT
    });
    writeDispatch({ projectRoot: root, sessionId: SESSION_B, requestId: 'rid-b' });
    emitGate({
      projectRoot: root,
      sessionId: SESSION_B,
      rid: 'rid-b',
      outcome: 'fail',
      at: FAIL_AT
    });
    const { io, captured } = makeCapturedIo();
    const program = await makeProgramWithActiveSid(io, SESSION_B);

    await program.parseAsync(evidenceArgs(root));

    expect(captured.stdout).toEqual([
      'rid=rid-b dispatch=1 pass=0 fail=1 escape=0 setpoint=unset\n'
    ]);
  });
});
