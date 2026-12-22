// tests/unit/services/progress/progress-service.test.ts
//
// Sub-agent progress file persistence: binding resolution, bootstrap,
// heartbeat vs transition history, malformed-file recovery and project-root
// resolution.
//
// Dimensions: behavior, integration (real temp project roots and files),
// render (persisted JSON shape), a11y (structured failure reasons).

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  readSubAgentProgress,
  resolveProgressProjectRoot,
  subAgentProgressPath,
  writeSubAgentProgress
} from '../../../../src/services/progress/progress-service.js';

declareDimensions('tests/unit/services/progress/progress-service.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const T1 = '2026-12-20T00:00:01.000Z';
const T2 = '2026-12-20T00:00:02.000Z';
const T3 = '2026-12-20T00:00:03.000Z';

const roots: string[] = [];

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-progress-'));
  roots.push(root);
  return root;
}

function bindSession(root: string, sessionId: string): void {
  const runtime = join(root, '.peaks', '_runtime');
  mkdirSync(runtime, { recursive: true });
  writeFileSync(join(runtime, 'session.json'), JSON.stringify({ sessionId, projectRoot: root }));
}

function progressFile(root: string, sessionDir: string): string {
  return join(root, '.peaks', '_sub_agents', sessionDir, 'subagent-progress.json');
}

function setNow(iso: string): void {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(iso));
}

afterEach(() => {
  vi.useRealTimers();
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

describe('(behavior) readSubAgentProgress failure modes', () => {
  it('when no session binding exists, should report no-binding and expose the unbound path', () => {
    // given: a fresh project root with no session binding
    // when: progress is read and the progress path is computed
    // then: the read fails with no-binding and the path points at the unbound dir
    const root = makeRoot();
    const result = readSubAgentProgress({ projectRoot: root });
    expect(result).toEqual({ ok: false, reason: 'no-binding' });
    expect(subAgentProgressPath(root)).toBe(progressFile(root, 'unbound'));
  });

  it('when a session is bound but progress was never written, should report no-progress-file', () => {
    // given: a project root bound to session sid-1
    // when: progress is read before any write
    // then: the failure distinguishes a missing progress file from no binding
    const root = makeRoot();
    bindSession(root, 'sid-1');
    const result = readSubAgentProgress({ projectRoot: root });
    expect(result).toEqual({ ok: false, reason: 'no-progress-file' });
    expect(subAgentProgressPath(root)).toBe(progressFile(root, 'sid-1'));
  });

  it('when the progress file is malformed or the wrong shape, should report invalid-json', () => {
    // given: a bound root whose progress path holds malformed and wrong-shape payloads
    // when: each malformed payload is read, then the path is replaced by a directory
    // then: every failure mode maps to invalid-json
    const root = makeRoot();
    bindSession(root, 'sid-x');
    const file = progressFile(root, 'sid-x');
    mkdirSync(join(root, '.peaks', '_sub_agents', 'sid-x'), { recursive: true });
    writeFileSync(file, '{not json');
    expect(readSubAgentProgress({ projectRoot: root })).toEqual({
      ok: false,
      reason: 'invalid-json'
    });
    writeFileSync(file, JSON.stringify({ version: 2, sessionId: 'sid-x' }));
    expect(readSubAgentProgress({ projectRoot: root })).toEqual({
      ok: false,
      reason: 'invalid-json'
    });
    writeFileSync(file, JSON.stringify({ version: 1, sessionId: 42 }));
    expect(readSubAgentProgress({ projectRoot: root })).toEqual({
      ok: false,
      reason: 'invalid-json'
    });
    rmSync(file, { recursive: true, force: true });
    mkdirSync(file, { recursive: true });
    expect(readSubAgentProgress({ projectRoot: root })).toEqual({
      ok: false,
      reason: 'invalid-json'
    });
  });
});

describe('(behavior) writeSubAgentProgress bootstrap, heartbeat and transition', () => {
  it('when writing without a binding, should bootstrap an unbound progress document', () => {
    // given: a fresh root and a fixed clock
    // when: the first progress step is written with no optional fields
    // then: the bootstrap doc uses the unbound session id and omits optional keys
    const root = makeRoot();
    setNow(T1);
    const result = writeSubAgentProgress({
      projectRoot: root,
      requestId: 'req-1',
      role: 'rd',
      step: 'start',
      phase: 'starting'
    });
    expect(result).toEqual({
      version: 1,
      sessionId: 'unbound',
      role: 'rd',
      requestId: 'req-1',
      startedAt: T1,
      updatedAt: T1,
      current: {
        startedAt: T1,
        updatedAt: T1,
        step: 'start',
        phase: 'starting'
      },
      history: []
    });
    expect('verdict' in result.current).toBe(false);
    expect('counts' in result.current).toBe(false);
    expect('outerSessionId' in result).toBe(false);
    const file = progressFile(root, 'unbound');
    expect(existsSync(file)).toBe(true);
    expect(readFileSync(file, 'utf8')).toBe(`${JSON.stringify(result, null, 2)}\n`);
    expect(readSubAgentProgress({ projectRoot: root })).toEqual({
      ok: false,
      reason: 'no-binding'
    });
  });

  it('when writing bound progress with optional fields, should persist and read them back', () => {
    // given: a root bound to sid-2 and a fixed clock
    // when: the first step carries outerSessionId, verdict and counts
    // then: every optional field is stored and read back from the bound path
    const root = makeRoot();
    bindSession(root, 'sid-2');
    setNow(T1);
    const result = writeSubAgentProgress({
      projectRoot: root,
      requestId: 'req-2',
      role: 'qa',
      step: 'verify',
      phase: 'verifying',
      verdict: 'pass',
      counts: { testsRun: 4 },
      outerSessionId: 'outer-9'
    });
    expect(result.sessionId).toBe('sid-2');
    expect(result.outerSessionId).toBe('outer-9');
    expect(result.current.verdict).toBe('pass');
    expect(result.current.counts).toEqual({ testsRun: 4 });
    const read = readSubAgentProgress({ projectRoot: root });
    expect(read).toEqual({
      ok: true,
      data: result,
      path: progressFile(root, 'sid-2')
    });
    if (read.ok) {
      expect(read.path).toBe(subAgentProgressPath(root));
    }
  });

  it('when the same step and phase are written again, should heartbeat without history growth', () => {
    // given: a bound root with an initial running step at T1
    // when: the same step/phase writes at T2 then again without optional fields at T3
    // then: history stays empty, startedAt is preserved, updatedAt advances and fields persist
    const root = makeRoot();
    bindSession(root, 'sid-3');
    setNow(T1);
    writeSubAgentProgress({
      projectRoot: root,
      requestId: 'req-3',
      role: 'rd',
      step: 'run',
      phase: 'running',
      counts: { filesTouched: 1 }
    });
    vi.setSystemTime(new Date(T2));
    const heartbeat = writeSubAgentProgress({
      projectRoot: root,
      requestId: 'req-3',
      role: 'rd',
      step: 'run',
      phase: 'running',
      verdict: 'pass',
      counts: { filesTouched: 2, testsRun: 3 }
    });
    expect(heartbeat.history).toEqual([]);
    expect(heartbeat.startedAt).toBe(T1);
    expect(heartbeat.updatedAt).toBe(T2);
    expect(heartbeat.current).toEqual({
      startedAt: T1,
      updatedAt: T2,
      step: 'run',
      phase: 'running',
      verdict: 'pass',
      counts: { filesTouched: 2, testsRun: 3 }
    });
    vi.setSystemTime(new Date(T3));
    const repeat = writeSubAgentProgress({
      projectRoot: root,
      requestId: 'req-3',
      role: 'rd',
      step: 'run',
      phase: 'running'
    });
    expect(repeat.history).toEqual([]);
    expect(repeat.updatedAt).toBe(T3);
    expect(repeat.current.verdict).toBe('pass');
    expect(repeat.current.counts).toEqual({ filesTouched: 2, testsRun: 3 });
  });

  it('when the step or phase changes, should archive the prior current step in history', () => {
    // given: a bound root with a starting step at T1
    // when: a new step writes at T2 without optional fields, then the same step changes phase at T3
    // then: each transition archives the prior current and installs the new one
    const root = makeRoot();
    bindSession(root, 'sid-4');
    setNow(T1);
    writeSubAgentProgress({
      projectRoot: root,
      requestId: 'req-4',
      role: 'qa',
      step: 'start',
      phase: 'starting'
    });
    vi.setSystemTime(new Date(T2));
    const first = writeSubAgentProgress({
      projectRoot: root,
      requestId: 'req-4',
      role: 'qa',
      step: 'verify',
      phase: 'running'
    });
    expect(first.startedAt).toBe(T1);
    expect(first.updatedAt).toBe(T2);
    expect(first.history).toEqual([
      { startedAt: T1, updatedAt: T2, step: 'start', phase: 'starting' }
    ]);
    expect(first.current).toEqual({
      startedAt: T2,
      updatedAt: T2,
      step: 'verify',
      phase: 'running'
    });
    expect('verdict' in first.current).toBe(false);
    expect('counts' in first.current).toBe(false);
    vi.setSystemTime(new Date(T3));
    const second = writeSubAgentProgress({
      projectRoot: root,
      requestId: 'req-4',
      role: 'qa',
      step: 'verify',
      phase: 'failed',
      verdict: 'blocked',
      counts: { filesTouched: 0 }
    });
    expect(second.history).toHaveLength(2);
    expect(second.history[1]).toEqual({
      startedAt: T2,
      updatedAt: T3,
      step: 'verify',
      phase: 'running'
    });
    expect(second.current).toEqual({
      startedAt: T3,
      updatedAt: T3,
      step: 'verify',
      phase: 'failed',
      verdict: 'blocked',
      counts: { filesTouched: 0 }
    });
  });

  it('when the existing progress file is malformed, should overwrite it with a fresh bootstrap', () => {
    // given: a bound root whose progress file contains broken JSON
    // when: a write runs against the malformed file
    // then: the malformed file is replaced by a valid bootstrap for the bound session
    const root = makeRoot();
    bindSession(root, 'sid-5');
    const file = progressFile(root, 'sid-5');
    mkdirSync(join(root, '.peaks', '_sub_agents', 'sid-5'), { recursive: true });
    writeFileSync(file, '{broken');
    setNow(T1);
    const result = writeSubAgentProgress({
      projectRoot: root,
      requestId: 'req-5',
      role: 'rd',
      step: 'start',
      phase: 'idle'
    });
    expect(result.sessionId).toBe('sid-5');
    expect(result.history).toEqual([]);
    const read = readSubAgentProgress({ projectRoot: root });
    expect(read.ok).toBe(true);
    if (read.ok) {
      expect(read.data).toEqual(result);
    }
  });
});

describe('(integration) resolveProgressProjectRoot', () => {
  it('when an override is supplied, should return it verbatim without probing the filesystem', () => {
    // given: explicit override strings including an empty string
    // when: resolveProgressProjectRoot resolves each
    // then: the override value wins unchanged
    expect(resolveProgressProjectRoot('custom-root', '/any/cwd')).toBe('custom-root');
    expect(resolveProgressProjectRoot('', '/any/cwd')).toBe('');
  });

  it('when no override is supplied, should promote the cwd to the git project root', () => {
    // given: a temp project root with a .git marker and a nested cwd
    // when: the project root is resolved from the nested cwd
    // then: the git root is returned
    const root = makeRoot();
    mkdirSync(join(root, '.git'), { recursive: true });
    const nested = join(root, 'sub', 'deep');
    mkdirSync(nested, { recursive: true });
    const resolved = resolveProgressProjectRoot(undefined, nested);
    expect(resolved).toBe(root);
  });

  it('when no project marker exists, should fall back to the cwd itself', () => {
    // given: an empty temp directory with no git or peaks markers
    // when: the project root is resolved from that cwd
    // then: the unresolved cwd is returned as the fallback
    const root = makeRoot();
    const resolved = resolveProgressProjectRoot(undefined, root);
    expect(resolved).toBe(root);
  });
});
