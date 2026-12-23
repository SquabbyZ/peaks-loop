// tests/unit/services/doctor/codegraph-capability-branches.test.ts
//
// Branch coverage for the codegraph capability check's filesystem fallback:
// package walk hits/misses, depth cap, missing version/binary, malformed
// package.json and a null managed-path probe.
//
// Dimensions covered: render, behavior, integration, a11y.

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

declareDimensions('tests/unit/services/doctor/codegraph-capability-branches.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

const packages = vi.hoisted(() => ({
  failing: false
}));

vi.mock('node:module', async () => {
  const actual = await vi.importActual<typeof import('node:module')>('node:module');
  return {
    ...actual,
    createRequire: (from: string | URL) => {
      if (!packages.failing) return actual.createRequire(from);
      return {
        resolve: () => {
          throw new Error("Cannot find module '@colbymchenry/codegraph/package.json'");
        }
      } as unknown as ReturnType<typeof actual.createRequire>;
    }
  };
});

import { check } from '../../../../src/services/doctor/doctor-service/checks/codegraph-capability.js';
import type {
  CodegraphCapabilityProbe,
  DoctorContext
} from '../../../../src/services/doctor/doctor-service/types.js';

const ORIGINAL_CWD = process.cwd();
const roots: string[] = [];

beforeEach(() => {
  packages.failing = true;
});

afterEach(() => {
  packages.failing = false;
  process.chdir(ORIGINAL_CWD);
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function makeContext(options: DoctorContext['options']): DoctorContext {
  return {
    options,
    registry: { skills: [], failures: [] },
    skills: [],
    schemaRoot: '',
    presence: null,
    workspaceInitialized: false,
    statusLineInstalled: false,
    platform: process.platform,
    resolvedL3Root: '',
    projectRootResolver: () => null,
    isValidSessionId: () => true,
    accumulatedChecks: []
  };
}

function newRoot(): string {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'peaks-cg-capability-branches-')));
  roots.push(root);
  return root;
}

function layOutPackage(root: string, rawJson: string, withBinary: boolean): string {
  const packageDir = join(root, 'node_modules', '@colbymchenry', 'codegraph');
  mkdirSync(packageDir, { recursive: true });
  writeFileSync(join(packageDir, 'package.json'), rawJson, 'utf8');
  let binaryPath = '';
  if (withBinary) {
    const binDir = join(packageDir, 'dist', 'bin');
    mkdirSync(binDir, { recursive: true });
    binaryPath = join(binDir, 'codegraph.js');
    writeFileSync(binaryPath, '#!/usr/bin/env node\n', 'utf8');
  }
  return binaryPath;
}

describe('Scenario: behavior — fallback package resolution', () => {
  it('when require.resolve fails but the fallback walk finds the package with binary, should pass', () => {
    // given: a temp cwd whose node_modules holds @colbymchenry/codegraph@1.6.7 with a binary
    // when: the check runs with its default probe and managed-path resolver
    // then: the check passes, reports the version and binary, and names the root managed path
    const root = newRoot();
    const binaryPath = layOutPackage(root, JSON.stringify({ version: '1.6.7' }), true);
    process.chdir(root);
    const checks = check.run(makeContext({}));
    expect(checks).toHaveLength(1);
    expect(checks[0]?.ok).toBe(true);
    expect(checks[0]?.message).toContain('@colbymchenry/codegraph@1.6.7');
    expect(checks[0]?.message).toContain(binaryPath);
    expect(checks[0]?.message).toContain(`managed path: ${join(root, '.codegraph')}`);
  });

  it('when the package.json has no version, should report the unknown version as drift', () => {
    // given: a fallback package whose package.json is an empty object
    // when: the check runs with its default probe
    // then: version defaults to unknown and the drift warning names it
    const root = newRoot();
    layOutPackage(root, '{}', true);
    process.chdir(root);
    const checks = check.run(makeContext({}));
    expect(checks[0]?.ok).toBe(false);
    expect(checks[0]?.severity).toBe('warning');
    expect(checks[0]?.message).toContain('resolved unknown');
  });

  it('when the package.json is not valid JSON, should still report an unknown-version drift', () => {
    // given: a fallback package whose package.json cannot be parsed
    // when: the check runs with its default probe
    // then: reading falls through to version unknown instead of throwing
    const root = newRoot();
    layOutPackage(root, '{not-json', true);
    process.chdir(root);
    const checks = check.run(makeContext({}));
    expect(checks[0]?.ok).toBe(false);
    expect(checks[0]?.severity).toBe('warning');
    expect(checks[0]?.message).toContain('resolved unknown');
  });

  it('when the pinned version has no binary on disk, should report the missing binary', () => {
    // given: a fallback package at 1.6.7 whose dist/bin/codegraph.js is absent
    // when: the check runs with its default probe
    // then: the check fails without a warning severity and names the missing binary
    const root = newRoot();
    layOutPackage(root, JSON.stringify({ version: '1.6.7' }), false);
    process.chdir(root);
    const checks = check.run(makeContext({}));
    expect(checks[0]?.ok).toBe(false);
    expect(checks[0]?.severity).toBeUndefined();
    expect(checks[0]?.message).toContain('binary is missing at');
  });

  it('when the walk reaches the filesystem root without a package, should report not resolvable', () => {
    // given: a shallow temp cwd with no codegraph package in any ancestor
    // when: the check runs with its default probe
    // then: the original resolve error is surfaced as not resolvable
    const root = newRoot();
    process.chdir(root);
    const checks = check.run(makeContext({}));
    expect(checks[0]?.ok).toBe(false);
    expect(checks[0]?.message).toContain('@colbymchenry/codegraph not resolvable');
    expect(checks[0]?.message).toContain(
      "Cannot find module '@colbymchenry/codegraph/package.json'"
    );
  });

  it('when the walk hits its depth cap without a package, should report not resolvable', () => {
    // given: a cwd nested ten directories below its temp root with no package anywhere
    // when: the check runs with its default probe
    // then: the bounded walk stops and surfaces the original resolve error
    const root = newRoot();
    let deep = root;
    for (let depth = 0; depth < 10; depth += 1) {
      deep = join(deep, `d${String(depth)}`);
      mkdirSync(deep, { recursive: true });
    }
    process.chdir(deep);
    const checks = check.run(makeContext({}));
    expect(checks[0]?.ok).toBe(false);
    expect(checks[0]?.message).toContain('@colbymchenry/codegraph not resolvable');
  });
});

describe('Scenario: render — injected managed path probe results', () => {
  it('when the managed-path probe returns null, should omit the managed-path suffix', () => {
    // given: a healthy injected package probe and a null managed-path probe
    // when: the check runs
    // then: the message reports success without a managed-path suffix
    const probe: CodegraphCapabilityProbe = {
      packagePath: '/synthetic/node_modules/@colbymchenry/codegraph/package.json',
      version: '1.6.7',
      binaryPath: '/synthetic/codegraph.js',
      binaryExists: true,
      managedPath: null
    };
    const checks = check.run(
      makeContext({
        codegraphProbe: () => probe,
        codegraphManagedPathProbe: () => null
      })
    );
    expect(checks[0]?.ok).toBe(true);
    expect(checks[0]?.message).toContain('@colbymchenry/codegraph@1.6.7');
    expect(checks[0]?.message).not.toContain('managed path:');
  });
});
