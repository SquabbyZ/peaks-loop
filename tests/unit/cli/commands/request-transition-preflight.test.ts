// tests/unit/cli/commands/request-transition-preflight.test.ts
//
// Pre-transition refusals for `peaks request transition`: session-id safety,
// artifact session lookup, the --allow-incomplete reason rule, and the
// assisted/strict confirmation + per-session bypass limit gate.
//
// Dimensions covered: behavior, render, integration, a11y.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import { MAX_BYPASSES_PER_SESSION } from '../../../../src/services/mode/bypass-tracker.js';
import { getSessionDir } from '../../../../src/services/session/getSessionDir.js';
import type { RequestTransitionOptions } from '../../../../src/cli/commands/request-command-options.js';

declareDimensions('tests/unit/cli/commands/request-transition-preflight.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const control = vi.hoisted(() => ({
  presence: undefined as undefined | null | { mode?: string; skill?: string },
  calls: [] as Array<string | undefined>
}));

vi.mock('../../../../src/services/skills/skill-presence-service.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/skills/skill-presence-service.js')
    >();
  return {
    ...actual,
    getSkillPresence: (projectRoot?: string) => {
      control.calls.push(projectRoot);
      if (control.presence !== undefined) return control.presence;
      return actual.getSkillPresence(projectRoot);
    }
  };
});

import { runTransitionPreflight } from '../../../../src/cli/commands/request-transition-preflight.js';

const roots: string[] = [];
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.presence = undefined;
  control.calls.length = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  control.presence = undefined;
  control.calls.length = 0;
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-request-preflight-'));
  roots.push(root);
  return root;
}

function baseOptions(projectRoot: string): RequestTransitionOptions {
  return { role: 'rd', project: projectRoot, state: 'implemented' };
}

function jsonEnvelope(captured: CapturedIo): Record<string, unknown> {
  return JSON.parse(captured.text()) as Record<string, unknown>;
}

function seedRequestArtifact(root: string, sessionId: string, requestId: string): void {
  const dir = join(root, '.peaks', '_runtime', sessionId, 'rd', 'requests');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, `${requestId}.md`),
    `# ${requestId}\n\n## Status\n\n- state: draft\n- session: ${sessionId}\n`,
    'utf8'
  );
}

function seedBypassCount(root: string, sessionId: string, count: number): string {
  const sessionRoot = getSessionDir(root, sessionId);
  mkdirSync(sessionRoot, { recursive: true });
  const file = join(sessionRoot, '.bypass-count.json');
  writeFileSync(file, JSON.stringify({ count }), 'utf8');
  return file;
}

function bypassCount(file: string): number {
  return (JSON.parse(readFileSync(file, 'utf8')) as { count: number }).count;
}

describe('(behavior) session-id resolution and safety', () => {
  it('when --session-id climbs out of the tree with JSON mode, should refuse INVALID_SESSION_ID', async () => {
    // given: a traversal-shaped session id and JSON output
    // when: runTransitionPreflight runs
    // then: the JSON failure names INVALID_SESSION_ID, exits 1 and does not proceed
    const root = makeRoot();
    const { io, captured } = makeCapturedIo();
    const options = baseOptions(root);
    options.sessionId = '../escape';
    options.json = true;
    const result = await runTransitionPreflight(io, 'req-1', 'rd', options);
    expect(result).toEqual({ proceed: false });
    expect(process.exitCode).toBe(1);
    const envelope = jsonEnvelope(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'request.transition',
      code: 'INVALID_SESSION_ID',
      data: { provided: '../escape' }
    });
    expect((envelope['nextActions'] as string[]).length).toBe(1);
  });

  it('when --session-id is an absolute path without JSON mode, should print the refusal to stderr', async () => {
    // given: an absolute session id and text output
    // when: runTransitionPreflight runs
    // then: stderr names INVALID_SESSION_ID and exit code is 1
    const root = makeRoot();
    const { io, captured } = makeCapturedIo();
    const options = baseOptions(root);
    options.sessionId = '/etc/passwd';
    const result = await runTransitionPreflight(io, 'req-1', 'rd', options);
    expect(result).toEqual({ proceed: false });
    expect(process.exitCode).toBe(1);
    expect(captured.stdout).toEqual([]);
    expect(captured.stderrText()).toContain('INVALID_SESSION_ID:');
    expect(captured.stderrText()).toContain('/etc/passwd');
  });

  it('when --session-id is a safe explicit segment, should proceed with it without lookup', async () => {
    // given: a safe explicit session id and no artifact on disk
    // when: runTransitionPreflight runs
    // then: it proceeds and returns the explicit id with no output
    const root = makeRoot();
    const { io, captured } = makeCapturedIo();
    const options = baseOptions(root);
    options.sessionId = 'sid-explicit';
    const result = await runTransitionPreflight(io, 'req-1', 'rd', options);
    expect(result).toEqual({ proceed: true, resolvedSessionId: 'sid-explicit' });
    expect(captured.stdout).toEqual([]);
    expect(captured.stderr).toEqual([]);
    expect(process.exitCode).toBe(0);
  });
});

describe('(integration) artifact lookup and bypass persistence', () => {
  it('when --session-id is omitted and the artifact exists, should resolve the owning session', async () => {
    // given: a request artifact stored under a session tree
    // when: runTransitionPreflight runs without --session-id
    // then: it proceeds with the session discovered from the artifact
    const root = makeRoot();
    seedRequestArtifact(root, 'sid-located', 'req-1');
    const { io, captured } = makeCapturedIo();
    const result = await runTransitionPreflight(io, 'req-1', 'rd', baseOptions(root));
    expect(result).toEqual({ proceed: true, resolvedSessionId: 'sid-located' });
    expect(captured.stdout).toEqual([]);
  });

  it('when --session-id is omitted and no artifact exists, should proceed with no session resolved', async () => {
    // given: an empty project with no request artifact
    // when: runTransitionPreflight runs without --session-id
    // then: it proceeds and resolvedSessionId stays undefined
    const root = makeRoot();
    const { io } = makeCapturedIo();
    const result = await runTransitionPreflight(io, 'req-missing', 'rd', baseOptions(root));
    expect(result).toEqual({ proceed: true, resolvedSessionId: undefined });
  });

  it('when a confirmed bypass is under the limit, should record it in the session directory', async () => {
    // given: assisted presence, a safe session, reason and confirm
    // when: runTransitionPreflight runs
    // then: it proceeds and writes bypass count 1 under the session root
    const root = makeRoot();
    control.presence = { mode: 'assisted', skill: 'peaks-code' };
    const { io } = makeCapturedIo();
    const options = baseOptions(root);
    options.sessionId = 'sid-record';
    options.allowIncomplete = true;
    options.reason = 'prerequisites not produced yet';
    options.confirm = true;
    const result = await runTransitionPreflight(io, 'req-1', 'rd', options);
    expect(result).toEqual({ proceed: true, resolvedSessionId: 'sid-record' });
    expect(control.calls).toEqual([root]);
    const file = join(getSessionDir(root, 'sid-record'), '.bypass-count.json');
    expect(existsSync(file)).toBe(true);
    expect(bypassCount(file)).toBe(1);
  });

  it('when no session is resolved, should record the bypass under the default session', async () => {
    // given: assisted presence, no session id/artifact and a confirmed bypass
    // when: runTransitionPreflight runs
    // then: it proceeds and writes the bypass counter under the default session root
    const root = makeRoot();
    control.presence = { mode: 'assisted', skill: 'peaks-code' };
    const { io } = makeCapturedIo();
    const options = baseOptions(root);
    options.allowIncomplete = true;
    options.reason = 'bypassing for the test';
    options.confirm = true;
    const result = await runTransitionPreflight(io, 'req-1', 'rd', options);
    expect(result).toEqual({ proceed: true, resolvedSessionId: undefined });
    const file = join(getSessionDir(root, 'default'), '.bypass-count.json');
    expect(existsSync(file)).toBe(true);
    expect(bypassCount(file)).toBe(1);
  });
});

describe('(render) refusal envelopes and reason rule', () => {
  it('when --allow-incomplete has no reason, should refuse BYPASS_REASON_REQUIRED', async () => {
    // given: allow-incomplete with an absent reason in JSON mode
    // when: runTransitionPreflight runs
    // then: the envelope names BYPASS_REASON_REQUIRED with role and request id
    const root = makeRoot();
    const { io, captured } = makeCapturedIo();
    const options = baseOptions(root);
    options.sessionId = 'sid-x';
    options.allowIncomplete = true;
    options.json = true;
    const result = await runTransitionPreflight(io, 'req-1', 'rd', options);
    expect(result).toEqual({ proceed: false });
    expect(process.exitCode).toBe(1);
    const envelope = jsonEnvelope(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'request.transition',
      code: 'BYPASS_REASON_REQUIRED',
      data: { role: 'rd', requestId: 'req-1' }
    });
  });

  it('when --allow-incomplete has a whitespace-only reason, should also refuse in text mode', async () => {
    // given: allow-incomplete with a blank reason and no JSON option
    // when: runTransitionPreflight runs
    // then: stderr carries BYPASS_REASON_REQUIRED and exit is 1
    const root = makeRoot();
    const { io, captured } = makeCapturedIo();
    const options = baseOptions(root);
    options.sessionId = 'sid-x';
    options.allowIncomplete = true;
    options.reason = '   ';
    const result = await runTransitionPreflight(io, 'req-1', 'rd', options);
    expect(result).toEqual({ proceed: false });
    expect(process.exitCode).toBe(1);
    expect(captured.stderrText()).toContain('BYPASS_REASON_REQUIRED:');
  });

  it('when assisted mode lacks --confirm, should refuse ALLOW_INCOMPLETE_RESTRICTED', async () => {
    // given: assisted presence, allow-incomplete with reason but no confirm
    // when: runTransitionPreflight runs in JSON mode
    // then: the envelope names the assisted mode and exits 1
    const root = makeRoot();
    control.presence = { mode: 'assisted', skill: 'peaks-code' };
    const { io, captured } = makeCapturedIo();
    const options = baseOptions(root);
    options.sessionId = 'sid-a';
    options.allowIncomplete = true;
    options.reason = 'skip';
    options.json = true;
    const result = await runTransitionPreflight(io, 'req-1', 'rd', options);
    expect(result).toEqual({ proceed: false });
    expect(process.exitCode).toBe(1);
    const envelope = jsonEnvelope(captured);
    expect(envelope).toMatchObject({
      ok: false,
      code: 'ALLOW_INCOMPLETE_RESTRICTED',
      data: { role: 'rd', requestId: 'req-1', mode: 'assisted' }
    });
    expect(String(envelope['message'])).toContain('requires --confirm in assisted mode');
  });

  it('when strict mode has reached the bypass limit, should refuse BYPASS_LIMIT_REACHED', async () => {
    // given: strict presence and a session already at MAX_BYPASSES_PER_SESSION
    // when: runTransitionPreflight runs with confirm and reason
    // then: the envelope names the limit, exits 1 and leaves the counter unchanged
    const root = makeRoot();
    control.presence = { mode: 'strict', skill: 'peaks-code' };
    const file = seedBypassCount(root, 'sid-limited', MAX_BYPASSES_PER_SESSION);
    const { io, captured } = makeCapturedIo();
    const options = baseOptions(root);
    options.sessionId = 'sid-limited';
    options.allowIncomplete = true;
    options.reason = 'skip';
    options.confirm = true;
    options.json = true;
    const result = await runTransitionPreflight(io, 'req-1', 'rd', options);
    expect(result).toEqual({ proceed: false });
    expect(process.exitCode).toBe(1);
    const envelope = jsonEnvelope(captured);
    expect(envelope).toMatchObject({
      ok: false,
      code: 'BYPASS_LIMIT_REACHED',
      data: { role: 'rd', requestId: 'req-1', limit: MAX_BYPASSES_PER_SESSION }
    });
    expect(bypassCount(file)).toBe(MAX_BYPASSES_PER_SESSION);
  });
});

describe('(a11y) gate bypassing and human-readable guidance', () => {
  it('when --force-confirm is passed, should skip the presence-mode gate entirely', async () => {
    // given: strict presence and allow-incomplete with both reason and force-confirm
    // when: runTransitionPreflight runs
    // then: it proceeds without reading presence or writing a bypass counter
    const root = makeRoot();
    control.presence = { mode: 'strict', skill: 'peaks-code' };
    const { io } = makeCapturedIo();
    const options = baseOptions(root);
    options.sessionId = 'sid-force';
    options.allowIncomplete = true;
    options.reason = 'approved';
    options.forceConfirm = true;
    const result = await runTransitionPreflight(io, 'req-1', 'rd', options);
    expect(result).toEqual({ proceed: true, resolvedSessionId: 'sid-force' });
    expect(control.calls).toEqual([]);
    expect(existsSync(join(getSessionDir(root, 'sid-force'), '.bypass-count.json'))).toBe(false);
  });

  it('when no presence is active, should allow the bypass without requiring confirmation', async () => {
    // given: no active presence record and allow-incomplete with reason
    // when: runTransitionPreflight runs
    // then: the gate treats the mode as unrestricted and proceeds without a bypass file
    const root = makeRoot();
    control.presence = null;
    const { io } = makeCapturedIo();
    const options = baseOptions(root);
    options.sessionId = 'sid-no-presence';
    options.allowIncomplete = true;
    options.reason = 'reason';
    const result = await runTransitionPreflight(io, 'req-1', 'rd', options);
    expect(result).toEqual({ proceed: true, resolvedSessionId: 'sid-no-presence' });
    expect(control.calls).toEqual([root]);
    expect(existsSync(join(getSessionDir(root, 'sid-no-presence'), '.bypass-count.json'))).toBe(
      false
    );
  });

  it('when presence is 24h mode, should not apply the assisted/strict bypass gate', async () => {
    // given: an active 24h presence and allow-incomplete with reason
    // when: runTransitionPreflight runs
    // then: it proceeds and writes no bypass counter
    const root = makeRoot();
    control.presence = { mode: '24h', skill: 'peaks-code' };
    const { io } = makeCapturedIo();
    const options = baseOptions(root);
    options.sessionId = 'sid-24h';
    options.allowIncomplete = true;
    options.reason = 'reason';
    const result = await runTransitionPreflight(io, 'req-1', 'rd', options);
    expect(result).toEqual({ proceed: true, resolvedSessionId: 'sid-24h' });
    expect(existsSync(join(getSessionDir(root, 'sid-24h'), '.bypass-count.json'))).toBe(false);
  });

  it('when a refusal is printed in text mode, should list the next action on stderr', async () => {
    // given: strict presence without confirm and no JSON option
    // when: runTransitionPreflight runs
    // then: stderr carries the refusal code and its guidance line
    const root = makeRoot();
    control.presence = { mode: 'strict', skill: 'peaks-code' };
    const { io, captured } = makeCapturedIo();
    const options = baseOptions(root);
    options.sessionId = 'sid-text-refusal';
    options.allowIncomplete = true;
    options.reason = 'skip';
    const result = await runTransitionPreflight(io, 'req-1', 'rd', options);
    expect(result).toEqual({ proceed: false });
    expect(captured.stdout).toEqual([]);
    expect(captured.stderrText()).toContain('ALLOW_INCOMPLETE_RESTRICTED:');
    expect(captured.stderrText()).toContain('- Ask the user via AskUserQuestion');
  });
});
