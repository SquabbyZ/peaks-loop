// tests/unit/services/exec/exec-manifest.test.ts
//
// `peaks exec` manifest validation and argv normalization: schema checks,
// cwd containment, defaults, optional fields, error messages, and Windows
// `.cmd`/`.bat` shim wrapping into a verbatim command line.
// Dimensions covered: behavior, integration, render, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { parseExecManifest } from '../../../../src/services/exec/exec-manifest.js';
import {
  normalizeArgvDetailed,
  normalizeArgvForPlatform
} from '../../../../src/services/exec/exec-windows-argv.js';
import {
  EXEC_DEFAULT_TIMEOUT_MS,
  ExecInputError
} from '../../../../src/services/exec/exec-types.js';

declareDimensions('tests/unit/services/exec/exec-manifest.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-exec-manifest-'));
  roots.push(root);
  return root;
}

function manifest(tasks: unknown[], extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ schemaVersion: 1, ...extra, tasks });
}

function invalidMessage(text: string, root: string): string {
  let caught: unknown;
  try {
    parseExecManifest(text, root);
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(ExecInputError);
  expect((caught as ExecInputError).code).toBe('EXEC_MANIFEST_INVALID');
  return (caught as ExecInputError).message;
}

function removeRoot(root: string): void {
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}

afterEach(() => {
  while (roots.length > 0) removeRoot(roots.pop() as string);
});

describe('(behavior) manifest validation and normalization', () => {
  it('when a task omits defaults, should resolve cwd inside the project and apply default timeout', () => {
    // given: a minimal manifest with one task and an omitted timeout/cwd
    // when: the manifest is parsed
    // then: cwd becomes the project root and timeout falls back to the default
    const root = makeRoot();
    const parsed = parseExecManifest(
      manifest([{ id: 'lint', argv: ['nonexistent-tool-xyz', '--check'] }]),
      root
    );
    expect(parsed.jobs).toBeUndefined();
    expect(parsed.tasks).toHaveLength(1);
    expect(parsed.tasks[0]).toMatchObject({
      id: 'lint',
      cwd: root,
      argv: ['nonexistent-tool-xyz', '--check'],
      timeoutMs: EXEC_DEFAULT_TIMEOUT_MS
    });
  });

  it('when a task carries optional fields, should preserve jobs, cwd, serialGroup, env and timeout', () => {
    // given: a manifest with a nested cwd, explicit timeout, serial group and env
    // when: the manifest is parsed
    // then: every optional field survives normalization
    const root = makeRoot();
    mkdirSync(join(root, 'services', 'api'), { recursive: true });
    const parsed = parseExecManifest(
      manifest(
        [
          {
            id: 'go-test',
            cwd: 'services/api',
            argv: ['go', 'test', './...'],
            timeoutMs: 2500,
            serialGroup: 'db',
            env: { GOFLAGS: '-count=1' }
          }
        ],
        { jobs: 3 }
      ),
      root
    );
    expect(parsed.jobs).toBe(3);
    expect(parsed.tasks[0]).toMatchObject({
      id: 'go-test',
      cwd: join(root, 'services', 'api'),
      timeoutMs: 2500,
      serialGroup: 'db',
      env: { GOFLAGS: '-count=1' }
    });
  });

  it('when a task points outside the project or at a missing directory, should refuse it', () => {
    // given: manifests with an escaping cwd and a missing cwd
    // when: each manifest is parsed
    // then: both are refused with cwd context in the message
    const root = makeRoot();
    const escaping = invalidMessage(manifest([{ id: 'escape', cwd: '..', argv: ['echo'] }]), root);
    expect(escaping).toContain('tasks[0].cwd');
    const missing = invalidMessage(
      manifest([{ id: 'missing', cwd: 'no-such-dir', argv: ['echo'] }]),
      root
    );
    expect(missing).toContain('not an existing directory');
  });

  it('when the schema or task fields are malformed, should reject each invalid shape', () => {
    // given: a matrix of malformed manifests (JSON, schema, ids, argv, jobs, timeout, env, group)
    // when: each is parsed
    // then: each fails with EXEC_MANIFEST_INVALID naming the offending field
    const root = makeRoot();
    expect(invalidMessage('{not-json', root)).toContain('not valid JSON');
    expect(invalidMessage(JSON.stringify({ schemaVersion: 2, tasks: [] }), root)).toContain(
      'schemaVersion'
    );
    expect(invalidMessage(manifest([]), root)).toContain('manifest.tasks');
    expect(
      invalidMessage(
        manifest([
          { id: 'a', argv: ['x'] },
          { id: 'a', argv: ['y'] }
        ]),
        root
      )
    ).toContain('duplicate task id');
    expect(invalidMessage(manifest([{ id: '../bad', argv: ['x'] }]), root)).toContain(
      'tasks[0].id'
    );
    expect(invalidMessage(manifest([{ id: 'a', argv: [] }]), root)).toContain('tasks[0].argv');
    expect(invalidMessage(manifest([{ id: 'a', argv: [''] }]), root)).toContain('argv[0]');
    expect(invalidMessage(manifest([{ id: 'a', argv: ['x'], timeoutMs: 0 }]), root)).toContain(
      'timeoutMs'
    );
    expect(invalidMessage(manifest([{ id: 'a', argv: ['x'], env: { A: 1 } }]), root)).toContain(
      'env.A'
    );
    expect(
      invalidMessage(manifest([{ id: 'a', argv: ['x'], serialGroup: 'x'.repeat(65) }]), root)
    ).toContain('serialGroup');
    expect(invalidMessage(manifest([{ id: 'a', argv: ['x'] }], { jobs: 0 }), root)).toContain(
      'jobs'
    );
    expect(invalidMessage(manifest([{ id: 'a', argv: ['x'] }], { jobs: 33 }), root)).toContain(
      'jobs'
    );
  });
});

describe('(integration) filesystem cwd and Windows argv normalization', () => {
  it('when cwd is absolute inside the project, should accept it and keep the supplied platform argv', () => {
    // given: an existing absolute cwd inside the project
    // when: the manifest is parsed
    // then: the absolute cwd is kept and non-Windows argv is unchanged
    const root = makeRoot();
    const cwd = join(root, 'nested');
    mkdirSync(cwd, { recursive: true });
    const parsed = parseExecManifest(
      manifest([{ id: 'abs', cwd, argv: ['node', '-e', '1+1'] }]),
      root
    );
    expect(parsed.tasks[0]?.cwd).toBe(cwd);
    expect(normalizeArgvForPlatform(['node', '-v'], root, undefined, 'linux')).toEqual([
      'node',
      '-v'
    ]);
  });

  it('when Windows resolves a .cmd shim from PATH, should wrap it with an exact windowsCmdLine', () => {
    // given: a temp directory containing tool.CMD, an extensionless tool script and direct.EXE
    // when: Windows argv normalization runs for each command
    // then: the shim becomes a verbatim cmd.exe wrapper and the exe resolves directly
    const root = makeRoot();
    writeFileSync(join(root, 'tool'), '#!/bin/sh\n');
    writeFileSync(join(root, 'tool.CMD'), '@echo off\r\n');
    writeFileSync(join(root, 'direct.EXE'), '');
    const env = { PATH: root, PATHEXT: '.CMD;.EXE' };
    const wrapped = normalizeArgvDetailed(['tool', 'hello world', '--flag'], root, env, 'win32');
    expect(wrapped.argv.slice(0, 4)).toEqual(['cmd.exe', '/d', '/s', '/c']);
    expect(wrapped.argv[4]).toContain(join(root, 'tool.CMD'));
    expect(wrapped.argv[4]).toContain('"hello world"');
    expect(wrapped.windowsCmdLine).toBe(`cmd.exe /d /s /c ${wrapped.argv[4]}`);
    const direct = normalizeArgvDetailed(['direct', '-v'], root, env, 'win32');
    expect(direct.argv).toEqual([join(root, 'direct.EXE'), '-v']);
    expect(direct.windowsCmdLine).toBeUndefined();
  });
});

describe('(render) normalized task shape', () => {
  it('when optional fields are absent, should omit them from the normalized task', () => {
    // given: a task with no serialGroup, env or Windows wrapper
    // when: the manifest is parsed
    // then: the normalized task carries only the required keys
    const root = makeRoot();
    const parsed = parseExecManifest(
      manifest([{ id: 'shape', argv: ['nonexistent-tool-xyz', 'ok'] }]),
      root
    );
    expect(Object.keys(parsed.tasks[0] ?? {}).sort()).toEqual(['argv', 'cwd', 'id', 'timeoutMs']);
  });
});

describe('(a11y) readable validation messages', () => {
  it('when a manifest field is invalid, should name the task index and field in plain words', () => {
    // given: a task with a non-string argv item and another with a malformed env key
    // when: the manifests are parsed
    // then: the message points at tasks[1].argv and invalid env key respectively
    const root = makeRoot();
    const badArgv = invalidMessage(
      manifest([
        { id: 'ok', argv: ['echo'] },
        { id: 'bad', argv: ['echo', 42] }
      ]),
      root
    );
    expect(badArgv).toContain('tasks[1].argv');
    const badKey = invalidMessage(
      manifest([{ id: 'ok', argv: ['echo'], env: { 'A=B': 'x' } }]),
      root
    );
    expect(badKey).toContain('invalid key');
  });
});
