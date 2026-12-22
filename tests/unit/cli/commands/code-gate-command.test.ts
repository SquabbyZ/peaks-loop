// tests/unit/cli/commands/code-gate-command.test.ts
//
// In-process coverage of `peaks code-gate`: payload spelling normalisation,
// caller-lease driver resolution, dispatch window, undecidable reporting,
// dry-run envelopes and the live exit channel. All process exits are caught
// with a sentinel so the action never terminates the vitest worker.
//
// Dimensions covered: behavior, render, integration, a11y.

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';

declareDimensions('tests/unit/cli/commands/code-gate-command.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const control = vi.hoisted(() => ({
  rawPayload: '',
  hasLease: false,
  skill: null as string | null,
  windowOpen: false,
  canonicalRoot: null as string | null,
  sessionId: null as string | null,
  leaseChecks: [] as string[],
  resolverCalls: [] as string[]
}));

vi.mock('../../../../src/cli/commands/code-gate-payload.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/cli/commands/code-gate-payload.js')>();
  return { ...actual, readPayload: async () => control.rawPayload };
});

vi.mock(
  '../../../../src/services/audit/enforcers/active-skill-resolver.js',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('../../../../src/services/audit/enforcers/active-skill-resolver.js')
      >();
    return {
      ...actual,
      hasLeaseForCaller: (_root: string, callerId: string) => {
        control.leaseChecks.push(callerId);
        return control.hasLease;
      },
      resolveActiveSkillForCaller: (_root: string, opts?: { callerId?: string | null }) => {
        const callerId = opts?.callerId ?? null;
        if (callerId !== null) control.resolverCalls.push(callerId);
        return {
          skill: control.skill,
          callerId,
          sessionId: null,
          mode: null,
          source: 'none' as const
        };
      }
    };
  }
);

vi.mock('../../../../src/services/dispatch/code-gate-dispatch-window.js', () => ({
  isDispatchWindowOpen: () => control.windowOpen
}));

vi.mock('../../../../src/services/config/config-service.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/config/config-service.js')>();
  return {
    ...actual,
    resolveCanonicalProjectRoot: (start: string) => control.canonicalRoot ?? start
  };
});

vi.mock('../../../../src/services/session/session-manager.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/session/session-manager.js')>();
  return { ...actual, getSessionIdCanonical: () => control.sessionId };
});

import { registerCodeGateCommand } from '../../../../src/cli/commands/code-gate-command.js';

class ExitSignal extends Error {
  constructor(readonly code: number) {
    super(`exit ${code}`);
  }
}

type GateEnv = {
  readonly ws: TmpWorkspace;
};

type RunResult = {
  readonly stdout: string;
  readonly stderr: string;
  readonly exits: number[];
};

type Envelope = {
  ok: boolean;
  command?: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  nextActions: string[];
};

let env: GateEnv;
let exits: number[];
let stderrChunks: string[];

beforeEach(() => {
  env = { ws: useTmpWorkspace('peaks-code-gate-cmd-') };
  exits = [];
  stderrChunks = [];
  control.rawPayload = '';
  control.hasLease = false;
  control.skill = null;
  control.windowOpen = false;
  control.canonicalRoot = null;
  control.sessionId = null;
  control.leaseChecks = [];
  control.resolverCalls = [];
  vi.spyOn(process.stderr, 'write').mockImplementation(((chunk: unknown) => {
    stderrChunks.push(String(chunk));
    return true;
  }) as typeof process.stderr.write);
  vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
    exits.push(code ?? 0);
    throw new ExitSignal(code ?? 0);
  }) as unknown as () => never);
});

afterEach(() => {
  vi.restoreAllMocks();
  cleanupTmpWorkspace();
});

async function runGate(args: readonly string[] = []): Promise<RunResult> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerCodeGateCommand(program, io);
  try {
    await program.parseAsync(['code-gate', ...args], { from: 'user' });
  } catch (error) {
    if (!(error instanceof ExitSignal)) throw error;
  }
  return {
    stdout: captured.stdout.join('\n'),
    stderr: stderrChunks.join(''),
    exits: [...exits]
  };
}

function parseEnvelope(run: RunResult): Envelope {
  return JSON.parse(run.stdout) as Envelope;
}

describe('(behavior) payload spellings and driver resolution', () => {
  it('when the legacy spelling targets an allow-listed path, should allow in dry-run JSON', async () => {
    // given: a legacy `{tool, input}` payload naming docs/spec.md
    // when: code-gate runs in dry-run JSON mode
    // then: the allow envelope is printed and no exit is invoked
    control.rawPayload = JSON.stringify({ tool: 'Edit', input: { file_path: 'docs/spec.md' } });

    const run = await runGate(['--dry-run', '--json', '--project', env.ws.path]);

    const envelope = parseEnvelope(run);
    expect(envelope).toMatchObject({
      ok: true,
      command: 'code.gate',
      data: { action: 'allow', tool: 'Edit', filePath: 'docs/spec.md' }
    });
    expect(envelope.nextActions).toEqual([]);
    expect(run.exits).toEqual([]);
    expect(run.stderr).toBe('');
  });

  it('when a hard-blocked path is edited without a driver, should deny in dry-run JSON', async () => {
    // given: a Write payload naming src/services/foo.ts with no caller identity
    // when: code-gate runs in dry-run JSON mode
    // then: the deny envelope carries the prohibition marker and exit is not invoked
    control.rawPayload = JSON.stringify({
      tool: 'Write',
      input: { file_path: 'src/services/foo.ts' }
    });

    const run = await runGate(['--dry-run', '--json', '--project', env.ws.path]);

    const envelope = parseEnvelope(run);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('PEAKS_CODE_PROHIBITED_DIRECT_EDIT');
    expect(envelope.data).toMatchObject({ action: 'deny', tool: 'Write' });
    expect(envelope.data.filePath).toBe('src/services/foo.ts');
    expect(envelope.nextActions).toEqual(['use peaks sub-agent dispatch rd']);
    expect(run.exits).toEqual([]);
  });

  it('when the harness spelling carries a fast-lane lease, should allow the blocked edit', async () => {
    // given: a harness payload with caller_id owning the peaks-race-code lease
    // when: code-gate judges an Edit of src/services/foo.ts
    // then: the lease opens the family and the allow envelope is printed
    control.rawPayload = JSON.stringify({
      tool_name: 'Edit',
      tool_input: { file_path: 'src/services/foo.ts' },
      caller_id: 'caller-a'
    });
    control.hasLease = true;
    control.skill = 'peaks-race-code';

    const run = await runGate(['--dry-run', '--json', '--project', env.ws.path]);

    expect(parseEnvelope(run)).toMatchObject({
      ok: true,
      data: { action: 'allow', tool: 'Edit', filePath: 'src/services/foo.ts' }
    });
    expect(control.leaseChecks).toEqual(['caller-a']);
    expect(control.resolverCalls).toEqual(['caller-a']);
  });

  it('when a session_id caller owns a non-fast lease, should still deny the edit', async () => {
    // given: a session_id caller whose lease resolves to peaks-code
    // when: code-gate judges a blocked Write
    // then: only the fast lane opens the family, so the verdict stays deny
    control.rawPayload = JSON.stringify({
      tool: 'Edit',
      input: { file_path: 'src/x.ts' },
      session_id: 'caller-s'
    });
    control.hasLease = true;
    control.skill = 'peaks-code';

    const run = await runGate(['--dry-run', '--json', '--project', env.ws.path]);

    expect(parseEnvelope(run).data.action).toBe('deny');
    expect(control.leaseChecks).toEqual(['caller-s']);
    expect(control.resolverCalls).toEqual(['caller-s']);
  });

  it('when the caller owns no lease, should deny without resolving the active skill', async () => {
    // given: a session_id caller with no lease in the canonical session
    // when: code-gate judges a blocked Edit
    // then: hasLeaseForCaller is asked and the resolver is never called
    control.rawPayload = JSON.stringify({
      tool: 'Edit',
      input: { file_path: 'src/x.ts' },
      session_id: 'caller-nolease'
    });
    control.hasLease = false;

    const run = await runGate(['--dry-run', '--json', '--project', env.ws.path]);

    expect(parseEnvelope(run).data.action).toBe('deny');
    expect(control.leaseChecks).toEqual(['caller-nolease']);
    expect(control.resolverCalls).toEqual([]);
  });

  it('when caller_id is empty or non-string, should treat the identity as absent', async () => {
    // given: one payload with an empty caller_id and another with a numeric caller_id
    // when: code-gate judges each blocked Edit
    // then: the lease lookup is never called and both verdicts deny
    control.rawPayload = JSON.stringify({
      tool: 'Edit',
      input: { file_path: 'src/x.ts' },
      caller_id: ''
    });
    const emptyRun = await runGate(['--dry-run', '--json', '--project', env.ws.path]);
    expect(parseEnvelope(emptyRun).data.action).toBe('deny');

    control.rawPayload = JSON.stringify({
      tool: 'Edit',
      input: { file_path: 'src/x.ts' },
      caller_id: 7
    });
    const numericRun = await runGate(['--dry-run', '--json', '--project', env.ws.path]);
    expect(parseEnvelope(numericRun).data.action).toBe('deny');
    expect(control.leaseChecks).toEqual([]);
  });

  it('when the lease resolves to an empty skill, should leave the edit denied', async () => {
    // given: a leased caller whose active skill resolves to null
    // when: code-gate judges a blocked Edit
    // then: the driver is null and the verdict stays deny
    control.rawPayload = JSON.stringify({
      tool: 'Edit',
      input: { file_path: 'src/x.ts' },
      caller_id: 'caller-empty'
    });
    control.hasLease = true;
    control.skill = null;

    const run = await runGate(['--dry-run', '--json', '--project', env.ws.path]);

    expect(parseEnvelope(run).data.action).toBe('deny');
    expect(control.resolverCalls).toEqual(['caller-empty']);
  });

  it('when a dispatch window is open, should allow a blocked edit without a driver', async () => {
    // given: an open implementer dispatch window and an unidentified caller
    // when: code-gate judges an Edit of src/x.ts
    // then: the window opens the family and the allow envelope is printed
    control.rawPayload = JSON.stringify({ tool: 'Edit', input: { file_path: 'src/x.ts' } });
    control.windowOpen = true;

    const run = await runGate(['--dry-run', '--json', '--project', env.ws.path]);

    expect(parseEnvelope(run).data.action).toBe('allow');
    expect(control.leaseChecks).toEqual([]);
  });

  it('when the payload has neither tool nor input keys, should allow as an ungated call', async () => {
    // given: an empty JSON object payload
    // when: code-gate runs in dry-run JSON mode
    // then: the tool name is empty, the input defaults to {}, and the verdict allows
    control.rawPayload = '{}';

    const run = await runGate(['--dry-run', '--json', '--project', env.ws.path]);

    expect(parseEnvelope(run)).toMatchObject({
      ok: true,
      data: { action: 'allow', tool: '', filePath: '' }
    });
    expect(run.stderr).toBe('');
  });
});

describe('(a11y) undecidable payloads and dry-run rendering', () => {
  it('when a gated tool has no target path, should allow with the recipe as a warning', async () => {
    // given: an Edit payload whose input carries no file path
    // when: code-gate runs in dry-run JSON mode
    // then: stderr names the undecidable case and the envelope carries the delivery recipe
    control.rawPayload = JSON.stringify({ tool: 'Edit', input: {} });

    const run = await runGate(['--dry-run', '--json', '--project', env.ws.path]);

    const envelope = parseEnvelope(run);
    expect(envelope.data).toMatchObject({ action: 'allow', tool: 'Edit', filePath: '' });
    expect(envelope.nextActions).toHaveLength(1);
    expect(envelope.nextActions[0]).toContain('FILE REDIRECTION');
    expect(run.stderr).toContain('PEAKS_CODE_GATE_UNDECIDABLE');
    expect(run.stderr).toContain('the payload names a gated tool but no target path');
  });

  it('when stdin is empty or malformed, should allow in dry-run with the empty reason', async () => {
    // given: an empty raw payload and a malformed JSON payload
    // when: code-gate runs in dry-run JSON mode for each
    // then: both report empty-or-malformed-payload and mark the undecidable case on stderr
    control.rawPayload = '';
    const emptyRun = await runGate(['--dry-run', '--json', '--project', env.ws.path]);
    control.rawPayload = '{broken';
    const malformedRun = await runGate(['--dry-run', '--json', '--project', env.ws.path]);

    const envelope = parseEnvelope(emptyRun);
    expect(envelope.data).toEqual({ action: 'allow', reason: 'empty-or-malformed-payload' });
    expect(envelope.nextActions[0]).toBe('no stdin payload; allowing');
    expect(parseEnvelope(malformedRun).data.action).toBe('allow');
    expect(emptyRun.stderr).toContain('PEAKS_CODE_GATE_UNDECIDABLE');
    expect(emptyRun.stderr).toContain('no stdin payload');
  });

  it('when no payload arrives live, should report undecidable and exit 0', async () => {
    // given: a whitespace-only raw payload and no dry-run flag
    // when: code-gate runs on the live exit channel
    // then: stderr carries the marker and process.exit(0) is called once
    control.rawPayload = '   ';

    const run = await runGate(['--project', env.ws.path]);

    expect(run.exits).toEqual([0]);
    expect(run.stdout).toBe('');
    expect(run.stderr).toContain('PEAKS_CODE_GATE_UNDECIDABLE');
  });

  it('when --dry-run is used without --json, should print the data JSON as text', async () => {
    // given: an allow-listed Edit payload and a dry-run invocation without JSON
    // when: code-gate runs
    // then: stdout carries the raw data object rather than the envelope
    control.rawPayload = JSON.stringify({ tool: 'Edit', input: { file_path: 'docs/spec.md' } });

    const run = await runGate(['--dry-run', '--project', env.ws.path]);

    expect(run.stdout).toContain('"action": "allow"');
    expect(run.stdout).not.toContain('"ok"');
    expect(run.exits).toEqual([]);
  });
});

describe('(integration) live exit channel and project default', () => {
  it('when a blocked edit is denied live, should write the marker to stderr and exit 2', async () => {
    // given: an Edit payload naming src/x.ts with no driver
    // when: code-gate runs without --dry-run
    // then: stderr carries the denial message and process.exit(2) is called
    control.rawPayload = JSON.stringify({ tool: 'Edit', input: { file_path: 'src/x.ts' } });

    const run = await runGate(['--project', env.ws.path]);

    expect(run.exits).toEqual([2]);
    expect(run.stdout).toBe('');
    expect(run.stderr).toContain('PEAKS_CODE_PROHIBITED_DIRECT_EDIT');
  });

  it('when an allow-listed edit is allowed live, should exit 0 with no output', async () => {
    // given: an Edit payload naming docs/spec.md
    // when: code-gate runs without --dry-run
    // then: process.exit(0) is called and neither channel carries a marker
    control.rawPayload = JSON.stringify({ tool: 'Edit', input: { file_path: 'docs/spec.md' } });

    const run = await runGate(['--project', env.ws.path]);

    expect(run.exits).toEqual([0]);
    expect(run.stdout).toBe('');
    expect(run.stderr).toBe('');
  });

  it('when --project is omitted, should judge the path against the current directory', async () => {
    // given: a dry-run invocation with no --project option
    // when: code-gate runs while cwd is the temp workspace
    // then: the allow envelope still renders for an allow-listed path
    control.rawPayload = JSON.stringify({ tool: 'Edit', input: { file_path: 'docs/spec.md' } });

    const run = await runGate(['--dry-run', '--json']);

    expect(parseEnvelope(run).data).toMatchObject({ action: 'allow', filePath: 'docs/spec.md' });
  });
});
