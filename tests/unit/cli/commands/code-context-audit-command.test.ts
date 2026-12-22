// tests/unit/cli/commands/code-context-audit-command.test.ts
//
// `peaks code context-audit` through Commander: session-id fallback chain,
// optional topN / transcript plumbing, a real transcript scan, the fail-soft
// unavailable envelope, the catch branch and JSON / human render modes.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { Command } from 'commander';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, withEnv } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';

declareDimensions('tests/unit/cli/commands/code-context-audit-command.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const sessionControl = vi.hoisted(() => ({ activeSid: null as string | null }));

vi.mock('../../../../src/cli/commands/code-runtime-session.js', () => ({
  readActiveSid: () => sessionControl.activeSid
}));

const auditControl = vi.hoisted(() => ({
  impl: null as null | ((input: Record<string, unknown>) => unknown),
  calls: [] as Array<Record<string, unknown>>
}));

vi.mock('../../../../src/services/context/context-audit.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/context/context-audit.js')>();
  return {
    ...actual,
    auditContext: (input: Parameters<typeof actual.auditContext>[0] = {}): unknown => {
      auditControl.calls.push({ ...input });
      if (auditControl.impl !== null) return auditControl.impl({ ...input });
      return actual.auditContext(input);
    }
  };
});

const bindingControl = vi.hoisted(() => ({
  calls: [] as Array<{ projectRoot: string; sessionId: string }>
}));

vi.mock('../../../../src/services/session/binding-status-service.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/session/binding-status-service.js')
    >();
  return {
    ...actual,
    resolveOuterSessionId: (
      projectRoot: string,
      sessionId: string,
      env: NodeJS.ProcessEnv = process.env
    ): string | undefined => {
      bindingControl.calls.push({ projectRoot, sessionId });
      return actual.resolveOuterSessionId(projectRoot, sessionId, env);
    }
  };
});

import { registerCodeContextAuditCommand } from '../../../../src/cli/commands/code-context-audit-command.js';

type Envelope = {
  ok: boolean;
  command: string;
  data: {
    available: boolean;
    reason?: string | null;
    transcriptPath?: string | null;
    totalBytes?: number;
    entryCount?: number;
    groupCount?: number;
    topN?: number;
    entries?: Array<{ tool: string; key: string; bytes: number; count: number }>;
  };
  nextActions: string[];
};

function unavailableResult(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    available: false,
    reason: 'transcript-not-found',
    transcriptPath: null,
    totalBytes: 0,
    entryCount: 0,
    groupCount: 0,
    topN: 15,
    entries: [],
    ...overrides
  };
}

function writeTranscript(root: string): string {
  const dir = join(root, 'transcripts');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'session.jsonl');
  const lines = [
    JSON.stringify({
      type: 'assistant',
      message: {
        role: 'assistant',
        content: [{ type: 'tool_use', id: 'a', name: 'Bash', input: { command: 'echo hi' } }]
      }
    }),
    JSON.stringify({
      type: 'user',
      message: {
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: 'a', content: 'hello' }]
      }
    })
  ];
  writeFileSync(file, `${lines.join('\n')}\n`, 'utf8');
  return file;
}

async function runAudit(args: string[]): Promise<{
  stdout: string;
  stderr: string;
  exitCode: number | undefined;
}> {
  const { io, captured } = makeCapturedIo();
  const code = new Command('code');
  code.exitOverride();
  code.configureOutput({
    writeOut: (text) => io.stdout(text),
    writeErr: (text) => io.stderr(text)
  });
  registerCodeContextAuditCommand(code, io);
  await code.parseAsync(['context-audit', ...args], { from: 'user' });
  return {
    stdout: captured.text(),
    stderr: captured.stderrText(),
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : undefined
  };
}

describe('peaks code context-audit command', () => {
  const ws = withTmpWorkspacePerTest('peaks-context-audit-cmd-');

  afterEach(() => {
    process.exitCode = undefined;
    sessionControl.activeSid = null;
    auditControl.impl = null;
    auditControl.calls.length = 0;
    bindingControl.calls.length = 0;
  });

  it('when a transcript and --session-id are given, should audit it and report the top entries', async () => {
    // given: a valid transcript file, an explicit session id, a top bound and no env signal
    // when: code context-audit runs with --json
    // then: the real scan returns one entry and the next action summarizes it
    const root = ws().path;
    const transcript = writeTranscript(root);
    withEnv('PEAKS_OUTER_SESSION_ID', undefined);
    withEnv('CLAUDE_CODE_SESSION_ID', undefined);
    const result = await runAudit([
      '--project',
      root,
      '--session-id',
      'sid-explicit',
      '--top',
      '2',
      '--transcript',
      transcript,
      '--json'
    ]);
    const envelope = JSON.parse(result.stdout) as Envelope;
    expect(result.exitCode).toBeUndefined();
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('code.context-audit');
    expect(envelope.data.available).toBe(true);
    expect(envelope.data.entryCount).toBe(1);
    expect(envelope.data.groupCount).toBe(1);
    expect(envelope.data.topN).toBe(2);
    expect(envelope.data.entries?.[0]).toMatchObject({ tool: 'Bash', key: 'echo hi', count: 1 });
    expect(envelope.nextActions[0]).toBe('1 tool result(s) across 1 group(s); showing top 1.');
    expect(bindingControl.calls[0]).toEqual({ projectRoot: root, sessionId: 'sid-explicit' });
    expect(auditControl.calls[0]).toMatchObject({
      outerSessionId: null,
      topN: 2,
      transcriptPath: transcript
    });
  });

  it('when no session flag is given and a presence exists, should use it and omit undefined options', async () => {
    // given: an active presence session id and the PEAKS outer env var set
    // when: code context-audit runs with an injected unavailable result
    // then: the session id and outer env are resolved and no topN/transcript keys are sent
    const root = ws().path;
    sessionControl.activeSid = 'sid-presence';
    withEnv('PEAKS_OUTER_SESSION_ID', 'outer-env');
    withEnv('CLAUDE_CODE_SESSION_ID', undefined);
    auditControl.impl = () => unavailableResult();
    const result = await runAudit(['--project', root, '--json']);
    const envelope = JSON.parse(result.stdout) as Envelope;
    expect(envelope.ok).toBe(true);
    expect(envelope.data.available).toBe(false);
    expect(envelope.nextActions[0]).toContain('context-audit unavailable: transcript-not-found');
    expect(bindingControl.calls[0]).toEqual({ projectRoot: root, sessionId: 'sid-presence' });
    expect(auditControl.calls[0]).toEqual({ outerSessionId: 'outer-env' });
    expect(Object.hasOwn(auditControl.calls[0] ?? {}, 'topN')).toBe(false);
    expect(Object.hasOwn(auditControl.calls[0] ?? {}, 'transcriptPath')).toBe(false);
  });

  it('when no session exists and no env is set, should fall back to unknown and render human output', async () => {
    // given: no active presence, cleared env vars and an unavailable result with no reason
    // when: code context-audit runs without --json
    // then: the session id and reason both fall back to unknown in stdout
    const root = ws().path;
    sessionControl.activeSid = null;
    withEnv('PEAKS_OUTER_SESSION_ID', undefined);
    withEnv('CLAUDE_CODE_SESSION_ID', undefined);
    auditControl.impl = () => unavailableResult({ available: false, reason: null });
    const result = await runAudit(['--project', root]);
    expect(result.exitCode).toBeUndefined();
    expect(result.stdout).toContain('"available": false');
    expect(result.stdout).toContain('next: context-audit unavailable: unknown');
    expect(bindingControl.calls[0]).toEqual({ projectRoot: root, sessionId: 'unknown' });
    expect(auditControl.calls[0]).toMatchObject({ outerSessionId: null });
  });

  it('when the audit throws, should still return a soft unavailable envelope with exit code untouched', async () => {
    // given: an audit service that throws an Error
    // when: code context-audit runs with --json
    // then: the catch branch returns available=false with the audit-failed reason and exit stays unset
    const root = ws().path;
    withEnv('PEAKS_OUTER_SESSION_ID', undefined);
    withEnv('CLAUDE_CODE_SESSION_ID', undefined);
    auditControl.impl = () => {
      throw new Error('boom');
    };
    const result = await runAudit(['--project', root, '--json']);
    const envelope = JSON.parse(result.stdout) as Envelope;
    expect(result.exitCode).toBeUndefined();
    expect(envelope.ok).toBe(true);
    expect(envelope.data).toEqual({
      available: false,
      reason: 'audit-failed: boom',
      transcriptPath: null,
      totalBytes: 0,
      entryCount: 0,
      groupCount: 0,
      topN: 0,
      entries: []
    });
    expect(envelope.nextActions).toEqual([
      'context-audit is a read-only probe; continue without it.'
    ]);
  });
});
