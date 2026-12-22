// tests/unit/services/codegraph/codegraph-process-runner.test.ts
//
// Real-spawn coverage for defaultCodegraphProcessRunner: stdout/stderr capture,
// exit-code propagation, spawn failure rejection, and the preserved environment
// whitelist (a secret variable is not inherited by the child).
//
// Dimensions covered: behavior, integration, render, a11y.
//
// Run with: pnpm vitest run tests/unit/services/codegraph/codegraph-process-runner.test.ts

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { SUBPROCESS_TEST_TIMEOUT_MS } from '../../_setup/subprocess-timeouts.js';
import { defaultCodegraphProcessRunner } from '../../../../src/services/codegraph/codegraph-process-runner.js';
import type { CodegraphInvocation } from '../../../../src/services/codegraph/codegraph-service.js';

declareDimensions('tests/unit/services/codegraph/codegraph-process-runner.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-cg-runner-'));
  roots.push(root);
  return root;
}

function nodeInvocation(
  cwd: string,
  script: string,
  overrides: Partial<CodegraphInvocation> = {}
): CodegraphInvocation {
  return {
    executable: process.execPath,
    args: ['-e', script],
    cwd,
    packageName: '@colbymchenry/codegraph',
    packageVersion: '1.6.7',
    subcommand: 'status',
    ...overrides
  };
}

describe('behavior — real child process outcomes', () => {
  it(
    'when the child writes both streams and exits zero, should resolve exitCode 0 and both outputs',
    async () => {
      // given: a node child printing to stdout and stderr before exiting cleanly
      // when: defaultCodegraphProcessRunner runs it
      // then: exitCode is 0 and both streams are captured
      const root = makeRoot();
      const result = await defaultCodegraphProcessRunner(
        nodeInvocation(root, 'process.stdout.write("out"); process.stderr.write("err");')
      );

      expect(result.exitCode).toBe(0);
      expect(result.stdout).toBe('out');
      expect(result.stderr).toBe('err');
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );

  it(
    'when the child writes output and exits non-zero, should surface the exit code and stdout',
    async () => {
      // given: a node child printing then exiting with code 4
      // when: defaultCodegraphProcessRunner runs it
      // then: the non-zero code and partial stdout are returned without throwing
      const root = makeRoot();
      const result = await defaultCodegraphProcessRunner(
        nodeInvocation(root, 'process.stdout.write("partial"); process.exit(4);')
      );

      expect(result.exitCode).toBe(4);
      expect(result.stdout).toBe('partial');
      expect(result.stderr).toBe('');
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );
});

describe('integration — spawn errors and environment whitelist', () => {
  it(
    'when the executable does not exist, should reject with the spawn error',
    async () => {
      // given: a non-existent executable path in a temp directory
      // when: defaultCodegraphProcessRunner attempts to spawn it
      // then: the promise rejects with a spawn error instead of resolving
      const root = makeRoot();
      const invocation = nodeInvocation(root, '', {
        executable: join(root, 'missing-codegraph-binary')
      });

      await expect(defaultCodegraphProcessRunner(invocation)).rejects.toThrow(/ENOENT|spawn/i);
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );

  it(
    'when the parent environment contains a secret variable, should not pass it to the child',
    async () => {
      // given: a secret env variable in the parent and a child that prints its own env
      // when: defaultCodegraphProcessRunner runs the child
      // then: the secret is absent while a preserved key still reaches the child
      const root = makeRoot();
      const previousSecret = process.env.PEAKS_CODEGRAPH_SECRET_TEST;
      process.env.PEAKS_CODEGRAPH_SECRET_TEST = 'top-secret-value';
      try {
        const result = await defaultCodegraphProcessRunner(
          nodeInvocation(
            root,
            'process.stdout.write(JSON.stringify([process.env.PEAKS_CODEGRAPH_SECRET_TEST ?? null, Boolean(process.env.PATH || process.env.Path)]))'
          )
        );
        const parsed = JSON.parse(result.stdout) as [string | null, boolean];
        expect(parsed[0]).toBeNull();
        expect(parsed[1]).toBe(true);
      } finally {
        if (previousSecret === undefined) delete process.env.PEAKS_CODEGRAPH_SECRET_TEST;
        else process.env.PEAKS_CODEGRAPH_SECRET_TEST = previousSecret;
      }
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );
});

describe('render — execution result envelope', () => {
  it(
    'when a child exits cleanly, should expose exactly the exitCode, stdout and stderr fields',
    async () => {
      // given: a node child that exits without output
      // when: defaultCodegraphProcessRunner runs it
      // then: the result exposes exactly exitCode, stdout and stderr
      const root = makeRoot();
      const result = await defaultCodegraphProcessRunner(nodeInvocation(root, ''));

      expect(Object.keys(result).sort()).toEqual(['exitCode', 'stderr', 'stdout']);
      expect(result.exitCode).toBe(0);
      expect(result.stdout).toBe('');
      expect(result.stderr).toBe('');
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );
});

describe('a11y — spawn failure message', () => {
  it(
    'when spawning a missing executable, should produce a readable error message',
    async () => {
      // given: a non-existent executable path
      // when: the runner rejects
      // then: the error is an Error with a non-empty message naming the failure
      const root = makeRoot();
      const invocation = nodeInvocation(root, '', {
        executable: join(root, 'another-missing-binary')
      });

      let caught: unknown;
      try {
        await defaultCodegraphProcessRunner(invocation);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(Error);
      expect((caught as Error).message.length).toBeGreaterThan(0);
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );
});
