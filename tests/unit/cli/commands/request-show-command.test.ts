// tests/unit/cli/commands/request-show-command.test.ts
//
// `peaks request show`: option forwarding, per-artifact default format,
// pretty/compact overrides, type-provenance warnings, not-found and thrown
// failures through the registered Commander subcommand.
//
// Dimensions covered: behavior, render, integration, a11y.

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';

const control = vi.hoisted(() => ({
  result: null as unknown,
  error: null as Error | null,
  calls: [] as Array<Record<string, unknown>>
}));

vi.mock(
  '../../../../src/services/artifacts/request-artifact-service.js',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('../../../../src/services/artifacts/request-artifact-service.js')
      >();
    return {
      ...actual,
      showRequestArtifact: async (options: Record<string, unknown>) => {
        control.calls.push(options);
        if (control.error !== null) throw control.error;
        return control.result;
      }
    };
  }
);

import {
  registerRequestShowCommand,
  typeProvenanceWarning
} from '../../../../src/cli/commands/request-show-command.js';
import type { ShowRequestArtifactResult } from '../../../../src/services/artifacts/request-artifact-service.js';

declareDimensions('tests/unit/cli/commands/request-show-command.test.ts', [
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
  data?: Record<string, unknown>;
  warnings: string[];
  nextActions: string[];
};

let savedExitCode: typeof process.exitCode;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.result = null;
  control.error = null;
  control.calls = [];
});

afterEach(() => {
  process.exitCode = savedExitCode;
});

function makeShown(overrides: Partial<ShowRequestArtifactResult> = {}): ShowRequestArtifactResult {
  return {
    role: 'rd',
    sessionId: 'sid-1',
    requestId: '2026-01-01-demo',
    path: '.peaks/_runtime/sid-1/rd/requests/001-2026-01-01-demo.md',
    state: 'draft',
    requestType: 'feature',
    requestTypeSource: 'declared',
    content: '# Request\n',
    ...overrides
  };
}

async function runShow(args: readonly string[]): Promise<{
  captured: CapturedIo;
  envelope: Envelope | null;
  exitCode: number;
}> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  const request = program.command('request');
  registerRequestShowCommand(request, io);
  await program.parseAsync(['request', 'show', ...args], { from: 'user' });
  const text = captured.text();
  let envelope: Envelope | null = null;
  try {
    envelope = JSON.parse(text) as Envelope;
  } catch {
    envelope = null;
  }
  return {
    captured,
    envelope,
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

const BASE_ARGS = ['2026-01-01-demo', '--role', 'rd', '--project', '/proj'] as const;

describe('(behavior) option forwarding and format selection', () => {
  it('when a session id is supplied, should forward it and use the pretty default for a tech-doc', async () => {
    // given: a tech-doc artifact and an explicit session id
    // when: request show runs with --session-id
    // then: the service receives the session id and the payload reports pretty
    control.result = makeShown({ path: '.peaks/_runtime/sid-1/rd/requests/tech-doc.md' });
    const { envelope } = await runShow([...BASE_ARGS, '--session-id', 'sid-9', '--json']);
    expect(control.calls[0]).toEqual({
      projectRoot: '/proj',
      role: 'rd',
      requestId: '2026-01-01-demo',
      sessionId: 'sid-9'
    });
    expect(envelope?.ok).toBe(true);
    expect(envelope?.command).toBe('request.show');
    expect(envelope?.data?.format).toBe('pretty');
  });

  it('when no session id is supplied, should omit sessionId and default a code-review to compact', async () => {
    // given: a numbered code-review artifact and no --session-id
    // when: request show runs
    // then: the service options carry no sessionId and the payload is compact
    control.result = makeShown({
      path: '.peaks/_runtime/sid-1/rd/requests/code-review-002.md',
      content: 'review\n'
    });
    const { envelope } = await runShow([...BASE_ARGS, '--json']);
    expect(control.calls[0]).not.toHaveProperty('sessionId');
    expect(envelope?.ok).toBe(true);
    expect(envelope?.data?.format).toBe('compact');
  });

  it('when both --compact and --pretty are passed, should let compact win and return the transformed body', async () => {
    // given: an artifact result carrying a body string
    // when: request show runs with both format flags
    // then: the transformed envelope names compact and carries the compacted body
    control.result = {
      ...makeShown(),
      body: '# Title\n\n\n\nparagraph\n'
    };
    const { envelope } = await runShow([...BASE_ARGS, '--compact', '--pretty', '--json']);
    expect(envelope?.ok).toBe(true);
    expect(envelope?.data?.format).toBe('compact');
    expect(typeof envelope?.data?.body).toBe('string');
  });

  it('when --pretty is passed on a compact artifact, should keep the body unchanged', async () => {
    // given: an artifact result carrying a body string and a compact path
    // when: request show runs with --pretty
    // then: the transformed envelope names pretty and preserves the body verbatim
    control.result = {
      ...makeShown({ path: '.peaks/_runtime/sid-1/rd/requests/code-review-002.md' }),
      body: '# Title\n\n\n\nparagraph\n'
    };
    const { envelope } = await runShow([...BASE_ARGS, '--pretty', '--json']);
    expect(envelope?.ok).toBe(true);
    expect(envelope?.data?.format).toBe('pretty');
    expect(envelope?.data?.body).toBe('# Title\n\n\n\nparagraph\n');
  });

  it('when the artifact type is defaulted, should add a provenance warning to the envelope', async () => {
    // given: a read result whose type came from the default table
    // when: request show runs with --json
    // then: the envelope carries the provenance warning sentence
    control.result = makeShown({ requestType: 'feature', requestTypeSource: 'default' });
    const { envelope } = await runShow([...BASE_ARGS, '--json']);
    expect(envelope?.ok).toBe(true);
    expect(envelope?.warnings).toHaveLength(1);
    expect(envelope?.warnings[0]).toContain('DEFAULT');
    expect(envelope?.warnings[0]).toContain('peaks request retag');
  });

  it('when the artifact type is declared, should emit no provenance warning', async () => {
    // given: a read result whose type was declared in the body
    // when: request show runs with --json
    // then: the envelope warnings list is empty
    control.result = makeShown({ requestType: 'chore', requestTypeSource: 'declared' });
    const { envelope } = await runShow([...BASE_ARGS, '--json']);
    expect(envelope?.ok).toBe(true);
    expect(envelope?.warnings).toEqual([]);
  });
});

describe('(render) text output', () => {
  it('when --json is omitted, should print the data and provenance warning as lines', async () => {
    // given: a defaulted-type result and no --json flag
    // when: request show runs
    // then: stdout holds the data object and stderr holds the warning sentence
    control.result = makeShown({ requestTypeSource: 'default' });
    const { captured } = await runShow([...BASE_ARGS]);
    const data = JSON.parse(captured.stdout[0] ?? '{}') as Record<string, unknown>;
    expect(data['requestId']).toBe('2026-01-01-demo');
    expect(data['format']).toBe('compact');
    expect(captured.stderrText()).toContain('warning: request type');
    expect(captured.stderrText()).toContain('DEFAULT');
  });

  it('when a result has no body string, should surface the format on the spread payload', async () => {
    // given: a result without the optional body field
    // when: request show runs with --json
    // then: the data keeps the original content and records the chosen format
    control.result = makeShown({ content: 'plain content\n' });
    const { envelope } = await runShow([...BASE_ARGS, '--json']);
    expect(envelope?.data?.content).toBe('plain content\n');
    expect(envelope?.data?.format).toBe('compact');
  });
});

describe('(integration) registered command seams', () => {
  it('when the show command is registered, should require role and project options', () => {
    // given: a fresh Commander program
    // when: registerRequestShowCommand attaches the request show subcommand
    // then: the command exposes the documented options
    const program = new Command();
    const { io } = makeCapturedIo();
    const request = program.command('request');
    registerRequestShowCommand(request, io);
    const show = request.commands.find((command) => command.name() === 'show');
    expect(show).toBeDefined();
    expect(show?.registeredArguments.map((argument) => argument.name())).toEqual(['request-id']);
    expect(show?.options.map((option) => option.long)).toEqual([
      '--role',
      '--project',
      '--session-id',
      '--pretty',
      '--compact',
      '--json'
    ]);
  });
});

describe('(a11y) failure reporting and exit codes', () => {
  it('when no artifact matches, should report REQUEST_NOT_FOUND and exit 1 in both render modes', async () => {
    // given: the service returning null for the requested artifact
    // when: request show runs once as JSON and once as text
    // then: both render REQUEST_NOT_FOUND, keep stdout empty on text, and exit 1
    control.result = null;
    const jsonRun = await runShow([...BASE_ARGS, '--json']);
    expect(jsonRun.exitCode).toBe(1);
    expect(jsonRun.envelope).toMatchObject({
      ok: false,
      command: 'request.show',
      code: 'REQUEST_NOT_FOUND'
    });
    expect(jsonRun.envelope?.message).toContain('role=rd');
    expect(jsonRun.envelope?.message).toContain('requestId=2026-01-01-demo');
    expect(jsonRun.envelope?.nextActions).toEqual(['Verify the request id, role, and session id']);

    process.exitCode = 0;
    const textRun = await runShow([...BASE_ARGS]);
    expect(textRun.exitCode).toBe(1);
    expect(textRun.captured.text()).toBe('');
    expect(textRun.captured.stderrText()).toContain('REQUEST_NOT_FOUND:');
    expect(textRun.captured.stderrText()).toContain(
      '- Verify the request id, role, and session id'
    );
  });

  it('when the service throws, should report REQUEST_SHOW_FAILED and exit 1', async () => {
    // given: showRequestArtifact throwing an error
    // when: request show runs with --json
    // then: the failure envelope carries the message and exit code 1
    control.error = new Error('read exploded');
    const { envelope, exitCode } = await runShow([...BASE_ARGS, '--json']);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'request.show',
      code: 'REQUEST_SHOW_FAILED',
      message: 'read exploded'
    });
    expect(envelope?.data).toEqual({ role: 'rd', requestId: '2026-01-01-demo' });
    expect(envelope?.nextActions).toEqual([
      'Check role, request id, and project path before retrying'
    ]);
  });

  it('when typeProvenanceWarning is called directly, should only warn for a defaulted type', () => {
    // given: one defaulted result and one declared result
    // when: typeProvenanceWarning formats each
    // then: only the defaulted result produces the retag hint
    const defaulted = typeProvenanceWarning(makeShown({ requestTypeSource: 'default' }));
    const declared = typeProvenanceWarning(makeShown({ requestTypeSource: 'declared' }));
    expect(defaulted).toHaveLength(1);
    expect(defaulted[0]).toContain('request type');
    expect(declared).toEqual([]);
  });
});
