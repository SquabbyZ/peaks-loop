// tests/unit/cli/commands/container-command-shared.test.ts
//
// Branch coverage for the shared container helpers: runtime detection with
// docker/podman fallback and explicit overrides, path joining, target
// resolution (project + session precedence) and the deprecated probe.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withEnv } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import {
  checkDockerAvailable,
  detectContainerRuntime,
  joinPathSession,
  resolveContainerTarget
} from '../../../../src/cli/commands/container-command-shared.js';

declareDimensions('tests/unit/cli/commands/container-command-shared.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const runtime = vi.hoisted(() => ({
  calls: [] as string[],
  replies: new Map<string, string | Error>()
}));

type ChildProcessModule = {
  execSync: (cmd: string, opts?: unknown) => string;
};

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<ChildProcessModule & Record<string, unknown>>();
  return {
    ...actual,
    execSync: (cmd: string): string => {
      runtime.calls.push(cmd);
      const reply = runtime.replies.get(cmd);
      if (reply instanceof Error) throw reply;
      if (typeof reply === 'string') return reply;
      throw new Error(`unexpected command: ${cmd}`);
    }
  };
});

const ws = withTmpWorkspacePerTest('peaks-container-shared-');

let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  runtime.calls.length = 0;
  runtime.replies.clear();
});

afterEach(() => {
  process.exitCode = savedExitCode;
  runtime.calls.length = 0;
  runtime.replies.clear();
});

function writeSessionBinding(root: string, sessionId: string): void {
  const file = join(root, '.peaks', '_runtime', 'session.json');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ sessionId, projectRoot: root }), 'utf8');
}

describe('(behavior) runtime detection', () => {
  it('when an explicit runtime answers --version, should return only that binary', () => {
    // given: docker answering with a multi-line version string
    // when:  detection is called with an explicit docker choice
    // then:  only docker is probed and its first version line is reported
    runtime.replies.set('docker --version', 'Docker version 27.0.0\nbuild abc\n');
    const result = detectContainerRuntime('docker');
    expect(result).toEqual({
      ok: true,
      runtime: 'docker',
      binary: 'docker (Docker version 27.0.0)'
    });
    expect(runtime.calls).toEqual(['docker --version']);
  });

  it('when docker fails and no runtime is explicit, should fall back to podman', () => {
    // given: docker missing and podman answering
    // when:  detection runs without an explicit choice
    // then:  podman is selected after docker is tried first
    runtime.replies.set('docker --version', new Error('not found'));
    runtime.replies.set('podman --version', 'podman version 4.9\n');
    const result = detectContainerRuntime(undefined);
    expect(result).toEqual({
      ok: true,
      runtime: 'podman',
      binary: 'podman (podman version 4.9)'
    });
    expect(runtime.calls).toEqual(['docker --version', 'podman --version']);
  });

  it('when both runtimes are missing, should report the non-explicit install hint', () => {
    // given: both docker and podman throw
    // when:  detection runs without an explicit choice
    // then:  the failure names both runtimes and the installation hint
    runtime.replies.set('docker --version', new Error('not found'));
    runtime.replies.set('podman --version', new Error('not found'));
    const result = detectContainerRuntime(undefined);
    expect(result).toEqual({
      ok: false,
      stderr: 'neither docker nor podman is on PATH',
      hint: 'Install docker (Docker Desktop on macOS / Windows) or podman (RHEL / Fedora).'
    });
  });

  it('when an explicit runtime is missing, should report the explicit failure hint', () => {
    // given: an explicit podman choice that is not installed
    // when:  detection runs
    // then:  only podman is probed and the hint names the explicit flag
    runtime.replies.set('podman --version', new Error('not found'));
    const result = detectContainerRuntime('podman');
    expect(result).toEqual({
      ok: false,
      stderr: 'explicit --runtime podman not on PATH',
      hint: 'Install podman or pass a different --runtime.'
    });
    expect(runtime.calls).toEqual(['podman --version']);
  });

  it('when the deprecated docker probe is called, should report the migration message', () => {
    // given: the legacy helper is still exported
    // when:  checkDockerAvailable runs
    // then:  it fails closed pointing callers at detectContainerRuntime
    expect(checkDockerAvailable()).toEqual({
      ok: false,
      stderr: 'deprecated — use detectContainerRuntime'
    });
  });
});

describe('(render) path joining', () => {
  it('when the project root ends with slashes, should strip them from the session path', () => {
    // given: roots ending with a forward slash and with trailing backslashes
    // when:  joinPathSession builds the runtime path
    // then:  the root separator is normalized to a single slash boundary
    expect(joinPathSession('C:/proj/', 'sid-a')).toBe('C:/proj/.peaks/_runtime/sid-a');
    expect(joinPathSession('C:\\proj\\\\', 'sid-b')).toBe('C:\\proj/.peaks/_runtime/sid-b');
  });
});

describe('(integration) target resolution precedence', () => {
  it('when project and session options are given, should return them directly', () => {
    // given: explicit project and session flags
    // when:  resolveContainerTarget runs
    // then:  no environment or binding lookup changes the values
    withEnv('PEAKS_SESSION_ID', 'sid-env');
    expect(resolveContainerTarget({ project: '/tmp/explicit', session: 'sid-flag' })).toEqual({
      projectRoot: '/tmp/explicit',
      sessionId: 'sid-flag'
    });
  });

  it('when project is omitted and cwd has a git marker, should resolve root from cwd', () => {
    // given: a temp workspace with a .git directory and PEAKS_SESSION_ID set
    // when:  resolveContainerTarget runs without project or session flags
    // then:  the root is the cwd and the session comes from the environment
    mkdirSync(join(ws().path, '.git'), { recursive: true });
    withEnv('PEAKS_SESSION_ID', 'sid-env');
    const target = resolveContainerTarget({});
    expect(target.projectRoot.replace(/\\/g, '/')).toBe(ws().path.replace(/\\/g, '/'));
    expect(target.sessionId).toBe('sid-env');
  });

  it('when no session flag or env exists, should resolve the session binding', () => {
    // given: a project session.json naming the bound session and no env override
    // when:  resolveContainerTarget runs
    // then:  the bound session id is used
    writeSessionBinding(ws().path, 'sid-bound');
    withEnv('PEAKS_SESSION_ID', undefined);
    const target = resolveContainerTarget({ project: ws().path });
    expect(target.sessionId).toBe('sid-bound');
  });

  it('when no session can be resolved at all, should fall back to unknown-sid', () => {
    // given: a project with no binding and no env session
    // when:  resolveContainerTarget runs without flags
    // then:  the session sentinel is unknown-sid
    withEnv('PEAKS_SESSION_ID', undefined);
    const target = resolveContainerTarget({});
    expect(target.projectRoot.replace(/\\/g, '/')).toBe(ws().path.replace(/\\/g, '/'));
    expect(target.sessionId).toBe('unknown-sid');
  });
});

describe('(a11y) failure hints', () => {
  it('when detection fails, should name the runtime the caller can install', () => {
    // given: neither binary answers
    // when:  detection runs with no explicit choice
    // then:  the hint tells a human which packages provide a runtime
    runtime.replies.set('docker --version', new Error('enxio'));
    runtime.replies.set('podman --version', new Error('enxio'));
    const result = detectContainerRuntime(undefined);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.hint).toContain('Install docker');
      expect(result.stderr).toContain('neither docker nor podman');
    }
  });
});
