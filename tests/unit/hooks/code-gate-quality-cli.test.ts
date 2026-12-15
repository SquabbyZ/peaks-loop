// tests/unit/hooks/code-gate-quality-cli.test.ts
//
// `peaks code-gate` is what the PreToolUse hook runs. When the caller's presence
// lease names `peaks-quality` or `peaks-race-quality`, the command must enforce
// the quality-lane directory boundary: a write to `qa/perf.md` is denied and a
// write under `.peaks/_runtime/<session>/quality/` is allowed, in both the
// `--dry-run --json` envelope and the live exit-code channel.
//
// Dimensions covered:
//   - render:      the dry-run JSON envelope's action and message
//   - behavior:    deny outside the boundary, allow inside it
//   - integration: real leases on disk and the real spawned CLI
//   - a11y:        the live deny exits 2 with the marker on stderr

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { setPresenceLease } from '~/src/services/skills/presence-lease-service';
import { declareDimensions } from '../_setup/4dim-template.js';
import { SUBPROCESS_TEST_TIMEOUT_MS } from '../_setup/subprocess-timeouts.js';

declareDimensions('tests/unit/hooks/code-gate-quality-cli.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

const ROOT = resolve(__dirname, '..', '..', '..');
const SESSION = '2026-12-15-session-quality-dir';
const QUALITY_DRIVERS = ['peaks-quality', 'peaks-race-quality'] as const;
const DENIED = 'qa/perf.md';
const ALLOWED = `.peaks/_runtime/${SESSION}/quality/report.md`;

vi.setConfig({ testTimeout: SUBPROCESS_TEST_TIMEOUT_MS });

const tmpRoots: string[] = [];

function makeProject(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-code-gate-quality-'));
  tmpRoots.push(root);
  const runtime = join(root, '.peaks', '_runtime');
  mkdirSync(runtime, { recursive: true });
  writeFileSync(
    join(runtime, 'session.json'),
    JSON.stringify({ sessionId: SESSION, createdAt: new Date().toISOString(), projectRoot: root })
  );
  writeFileSync(join(root, '.peaks', 'config.json'), JSON.stringify({ schemaVersion: 1 }));
  return root;
}

function writeLease(root: string, callerId: string, skill: string): void {
  setPresenceLease({
    projectRoot: root,
    sessionId: SESSION,
    callerId,
    workflowId: callerId,
    graphRef: `graphs/${callerId}.json`,
    skill
  });
}

function payload(filePath: string, callerId: string): string {
  return JSON.stringify({
    tool: 'Edit',
    input: { file_path: filePath },
    session_id: callerId
  });
}

function runCodeGate(root: string, stdin: string): { status: number | null; stdout: string } {
  const run = spawnSync(
    process.execPath,
    [
      '--import',
      'tsx',
      join(ROOT, 'src', 'cli', 'index.ts'),
      'code-gate',
      '--project',
      root,
      '--dry-run',
      '--json'
    ],
    { cwd: ROOT, encoding: 'utf8', windowsHide: true, input: stdin, env: { ...process.env } }
  );
  return { status: run.status, stdout: run.stdout ?? '' };
}

function runCodeGateLive(root: string, stdin: string): { status: number | null; stderr: string } {
  const run = spawnSync(
    process.execPath,
    [
      '--import',
      'tsx',
      join(ROOT, 'src', 'cli', 'index.ts'),
      'code-gate',
      '--project',
      root,
      '--json'
    ],
    { cwd: ROOT, encoding: 'utf8', windowsHide: true, input: stdin, env: { ...process.env } }
  );
  return { status: run.status, stderr: run.stderr ?? '' };
}

afterEach(() => {
  while (tmpRoots.length > 0) {
    const root = tmpRoots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

describe('peaks code-gate — quality-lane directory containment', () => {
  it('when the lease names a quality-lane driver, should deny qa/perf.md in the dry-run envelope', () => {
    // given: a project with a lease naming one of the two quality-lane drivers
    // when: the CLI judges an Edit of qa/perf.md for that caller
    // then: the dry-run envelope denies with the marker and names the boundary
    for (const skill of QUALITY_DRIVERS) {
      const root = makeProject();
      const callerId = `caller-${skill}`;
      writeLease(root, callerId, skill);

      const { status, stdout } = runCodeGate(root, payload(DENIED, callerId));

      expect(status, skill).toBe(0);
      expect(stdout, skill).toContain('"action": "deny"');
      expect(stdout, skill).toContain('PEAKS_CODE_PROHIBITED_DIRECT_EDIT');
      expect(stdout, skill).toContain('quality-lane directory boundary');
      expect(stdout, skill).toContain(skill);
    }
  });

  it('when the lease names a quality-lane driver, should allow a runtime quality write in the dry-run envelope', () => {
    // given: a project with a lease naming one of the two quality-lane drivers
    // when: the CLI judges an Edit under .peaks/_runtime/<session>/quality/
    // then: the dry-run envelope allows the write
    for (const skill of QUALITY_DRIVERS) {
      const root = makeProject();
      const callerId = `caller-${skill}`;
      writeLease(root, callerId, skill);

      const { status, stdout } = runCodeGate(root, payload(ALLOWED, callerId));

      expect(status, skill).toBe(0);
      expect(stdout, skill).toContain('"action": "allow"');
      expect(stdout, skill).not.toContain('PEAKS_CODE_PROHIBITED_DIRECT_EDIT');
    }
  });

  it('when the lease names a quality-lane driver, should deny on the live channel and allow inside the boundary', () => {
    // given: a project with a lease naming one of the two quality-lane drivers
    // when: the CLI runs on its live exit-code channel for a denied and an allowed edit
    // then: the denied edit exits 2 with the marker on stderr and the allowed edit exits 0
    for (const skill of QUALITY_DRIVERS) {
      const root = makeProject();
      const callerId = `caller-live-${skill}`;
      writeLease(root, callerId, skill);

      const denied = runCodeGateLive(root, payload(DENIED, callerId));
      expect(denied.status, skill).toBe(2);
      expect(denied.stderr, skill).toContain('PEAKS_CODE_PROHIBITED_DIRECT_EDIT');

      const allowed = runCodeGateLive(root, payload(ALLOWED, callerId));
      expect(allowed.status, skill).toBe(0);
    }
  });
});
