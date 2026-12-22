// tests/unit/services/doctor/multi-binary-drift-branches.test.ts
//
// Branch coverage for the PATH-scoped multi-binary drift check: injected
// adapter fallbacks, real filesystem probes, package.json locator layouts,
// unreadable/corrupt package metadata, duplicate realpaths and every doctor
// check envelope branch (no binary, single/multiple same version, drift with
// unknown values, probe crash).
//
// Dimensions:
//   - behavior:    detection, dedupe and record parsing outcomes
//   - integration: real temp-dir filesystem layouts and PATH fallbacks
//   - render:      check envelope shape
//   - a11y:        operator-facing warning text names binaries and versions

import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  inspectMultiBinaryDrift,
  check
} from '../../../../src/services/doctor/doctor-service/checks/multi-binary-drift.js';
import type {
  DoctorContext,
  DoctorOptions
} from '../../../../src/services/doctor/doctor-service/types.js';

declareDimensions('tests/unit/services/doctor/multi-binary-drift-branches.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];
let savedPath: string | undefined;

afterEach(() => {
  if (savedPath !== undefined) {
    process.env['PATH'] = savedPath;
    savedPath = undefined;
  }
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function makeRoot(prefix: string): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

function setPath(value: string): void {
  if (savedPath === undefined) savedPath = process.env['PATH'];
  process.env['PATH'] = value;
}

function makeContext(options: DoctorOptions = {}): DoctorContext {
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

function writePeaksInstall(root: string, version: string): { dir: string; binary: string } {
  const dir = join(root, 'bin');
  mkdirSync(dir, { recursive: true });
  const binary = join(dir, 'peaks');
  writeFileSync(binary, '#!/usr/bin/env node\n', 'utf8');
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ name: 'peaks-loop', version }),
    'utf8'
  );
  return { dir, binary };
}

describe('inspectMultiBinaryDrift — adapter fallbacks', () => {
  it('when pathEnv is omitted, should read PATH through the injected envReader', () => {
    // given: an envReader returning a single directory that holds a peaks binary
    // when: inspectMultiBinaryDrift runs without an explicit pathEnv
    // then: the candidate in that directory is discovered
    const root = makeRoot('peaks-drift-env-');
    const { dir, binary } = writePeaksInstall(root, '4.0.12');

    const out = inspectMultiBinaryDrift({
      envReader: () => dir,
      binaryExists: (p) => p === binary,
      binaryRealpath: (p) => p,
      packageJsonReader: () => null
    });

    expect(out.binaries).toHaveLength(1);
    expect(out.binaries[0]?.path).toBe(binary);
  });

  it('when envReader returns undefined, should treat PATH as empty and find nothing', () => {
    // given: an envReader that reports no PATH value at all
    // when: inspectMultiBinaryDrift runs without a pathEnv
    // then: the result is the empty inspection
    const out = inspectMultiBinaryDrift({
      envReader: () => undefined,
      binaryExists: () => true,
      binaryRealpath: (p) => p,
      packageJsonReader: () => null
    });

    expect(out).toEqual({ binaries: [], driftDetected: false, uniqueVersions: [] });
  });

  it('when explicit pathEnv is empty, should ignore envReader and skip probing', () => {
    // given: a non-empty envReader value plus an explicit empty pathEnv
    // when: inspectMultiBinaryDrift runs
    // then: pathEnv wins and no candidates are probed
    let probed = false;
    const out = inspectMultiBinaryDrift({
      pathEnv: '',
      envReader: () => '/should-not-be-read',
      binaryExists: () => {
        probed = true;
        return true;
      },
      binaryRealpath: (p) => p,
      packageJsonReader: () => null
    });

    expect(out.binaries).toEqual([]);
    expect(probed).toBe(false);
  });

  it('when PATH has empty segments, should filter them out and still probe real dirs', () => {
    // given: a PATH string with leading, middle and trailing empty segments
    // when: inspectMultiBinaryDrift runs
    // then: only the non-empty directory contributes one binary
    const root = makeRoot('peaks-drift-seg-');
    const { dir, binary } = writePeaksInstall(root, '4.0.12');
    const pathEnv = [dir, '', ''].join(delimiter) + delimiter;

    const out = inspectMultiBinaryDrift({
      pathEnv,
      binaryExists: (p) => p === binary,
      binaryRealpath: (p) => p,
      packageJsonReader: () => null
    });

    expect(out.binaries).toHaveLength(1);
    expect(out.binaries[0]?.path).toBe(binary);
  });

  it('when a binary cannot be resolved through package.json, should record null metadata', () => {
    // given: a binary candidate under a path with no package.json in any ancestor
    // when: inspectMultiBinaryDrift probes it
    // then: the record carries null version, null installDate and does not drift
    const fakeDir = join(tmpdir(), 'peaks-drift-no-such-fake-root-xyz');
    const out = inspectMultiBinaryDrift({
      pathEnv: fakeDir,
      binaryExists: (p) => p === join(fakeDir, 'peaks'),
      binaryRealpath: (p) => p,
      packageJsonReader: () => null
    });

    expect(out.binaries).toHaveLength(1);
    expect(out.binaries[0]).toMatchObject({
      path: join(fakeDir, 'peaks'),
      version: null,
      installDate: null
    });
    expect(out.driftDetected).toBe(false);
    expect(out.uniqueVersions).toEqual([]);
  });

  it('when two candidates realpath to the same file, should keep only one record', () => {
    // given: two different binary paths whose realpath resolves to one file
    // when: inspectMultiBinaryDrift walks both PATH entries
    // then: the realpath dedupe leaves a single binary and no drift
    const rootA = makeRoot('peaks-drift-dedupe-a-');
    const rootB = makeRoot('peaks-drift-dedupe-b-');
    mkdirSync(rootA, { recursive: true });
    mkdirSync(rootB, { recursive: true });
    const binA = join(rootA, 'peaks');
    const binB = join(rootB, 'peaks');

    const out = inspectMultiBinaryDrift({
      pathEnv: [rootA, rootB].join(delimiter),
      binaryExists: (p) => p === binA || p === binB,
      binaryRealpath: () => join(rootA, 'canonical-peaks'),
      packageJsonReader: () => null
    });

    expect(out.binaries).toHaveLength(1);
    const record = out.binaries[0] as unknown as { realpath: string };
    expect(record.realpath).toBe(join(rootA, 'canonical-peaks'));
    expect(out.driftDetected).toBe(false);
  });
});

describe('inspectMultiBinaryDrift — package.json locator and reader', () => {
  it('when a local node_modules/peaks-loop/package.json exists, should read its version', () => {
    // given: a binary under node_modules/.bin and a peaks-loop package manifest above it
    // when: inspectMultiBinaryDrift runs with the default real filesystem adapters
    // then: the package manifest is located and its version recorded
    const root = makeRoot('peaks-drift-nm-');
    const binDir = join(root, 'node_modules', '.bin');
    mkdirSync(binDir, { recursive: true });
    const binary = join(binDir, 'peaks');
    writeFileSync(binary, '#!/usr/bin/env node\n', 'utf8');
    const pkgDir = join(root, 'node_modules', 'peaks-loop');
    mkdirSync(pkgDir, { recursive: true });
    const pkgPath = join(pkgDir, 'package.json');
    writeFileSync(pkgPath, JSON.stringify({ name: 'peaks-loop', version: '5.2.0' }), 'utf8');

    const out = inspectMultiBinaryDrift({ pathEnv: binDir });

    expect(out.binaries).toHaveLength(1);
    expect(out.binaries[0]?.version).toBe('5.2.0');
    expect(typeof out.binaries[0]?.installDate).toBe('string');
  });

  it('when the original candidate sits beside package.json but realpath differs, should walk both starts', () => {
    // given: a candidate whose realpath points elsewhere while its original dir has package.json
    // when: inspectMultiBinaryDrift runs
    // then: the ancestor walk from the original candidate locates the manifest
    const root = makeRoot('peaks-drift-orig-');
    const binDir = join(root, 'bin');
    mkdirSync(binDir, { recursive: true });
    const binary = join(binDir, 'peaks');
    writeFileSync(binary, '#!/usr/bin/env node\n', 'utf8');
    writeFileSync(
      join(root, 'package.json'),
      JSON.stringify({ name: 'peaks-loop', version: '4.4.4' }),
      'utf8'
    );
    const other = makeRoot('peaks-drift-realpath-other-');

    const out = inspectMultiBinaryDrift({
      pathEnv: binDir,
      binaryExists: (p) => p === binary,
      binaryRealpath: () => join(other, 'peaks'),
      packageJsonReader: (p) =>
        p.endsWith('package.json') ? JSON.stringify({ name: 'peaks-loop', version: '4.4.4' }) : null
    });

    expect(out.binaries[0]?.version).toBe('4.4.4');
  });

  it('when packageJsonReader returns a Buffer of valid JSON, should decode and accept it', () => {
    // given: a Buffer-backed package manifest naming peaks-loop
    // when: inspectMultiBinaryDrift reads the record
    // then: the version is taken from the decoded Buffer
    const root = makeRoot('peaks-drift-buffer-');
    const binDir = join(root, 'bin');
    mkdirSync(binDir, { recursive: true });
    const binary = join(binDir, 'peaks');
    writeFileSync(binary, '#!/usr/bin/env node\n', 'utf8');
    writeFileSync(join(root, 'package.json'), '{}', 'utf8');

    const out = inspectMultiBinaryDrift({
      pathEnv: binDir,
      binaryExists: (p) => p === binary,
      binaryRealpath: (p) => p,
      packageJsonReader: () => Buffer.from(JSON.stringify({ name: 'peaks-loop', version: '4.1.0' }))
    });

    expect(out.binaries[0]?.version).toBe('4.1.0');
  });

  it('when the manifest JSON is invalid or the reader throws, should keep version null and still stat', () => {
    // given: two runs over the same real package.json, one with invalid JSON and one throwing reader
    // when: inspectMultiBinaryDrift reads each
    // then: both records have null version but an installDate from statSync
    const root = makeRoot('peaks-drift-bad-json-');
    const binDir = join(root, 'bin');
    mkdirSync(binDir, { recursive: true });
    const binary = join(binDir, 'peaks');
    writeFileSync(binary, '#!/usr/bin/env node\n', 'utf8');
    writeFileSync(join(root, 'package.json'), '{}', 'utf8');

    const invalid = inspectMultiBinaryDrift({
      pathEnv: binDir,
      binaryExists: (p) => p === binary,
      binaryRealpath: (p) => p,
      packageJsonReader: () => '{not valid json'
    });
    const throwing = inspectMultiBinaryDrift({
      pathEnv: binDir,
      binaryExists: (p) => p === binary,
      binaryRealpath: (p) => p,
      packageJsonReader: () => {
        throw new Error('read failure');
      }
    });

    expect(invalid.binaries[0]?.version).toBeNull();
    expect(invalid.binaries[0]?.installDate).not.toBeNull();
    expect(throwing.binaries[0]?.version).toBeNull();
    expect(throwing.binaries[0]?.installDate).not.toBeNull();
  });

  it('when the package version is not a string or the name does not match, should keep version null', () => {
    // given: one manifest with a numeric version and one naming a sibling package
    // when: inspectMultiBinaryDrift reads each
    // then: neither version is accepted
    const root = makeRoot('peaks-drift-shape-');
    const binDir = join(root, 'bin');
    mkdirSync(binDir, { recursive: true });
    const binary = join(binDir, 'peaks');
    writeFileSync(binary, '#!/usr/bin/env node\n', 'utf8');
    writeFileSync(join(root, 'package.json'), '{}', 'utf8');

    const numeric = inspectMultiBinaryDrift({
      pathEnv: binDir,
      binaryExists: (p) => p === binary,
      binaryRealpath: (p) => p,
      packageJsonReader: () => JSON.stringify({ name: 'peaks-loop', version: 42 })
    });
    const sibling = inspectMultiBinaryDrift({
      pathEnv: binDir,
      binaryExists: (p) => p === binary,
      binaryRealpath: (p) => p,
      packageJsonReader: () => JSON.stringify({ name: 'other', version: '1.0.0' })
    });

    expect(numeric.binaries[0]?.version).toBeNull();
    expect(sibling.binaries[0]?.version).toBeNull();
  });

  it('when statSync fails after the reader ran, should leave installDate null', () => {
    // given: a reader that deletes the real package.json while returning null
    // when: inspectMultiBinaryDrift reads the record
    // then: version and installDate are both null
    const root = makeRoot('peaks-drift-stat-fail-');
    const binDir = join(root, 'bin');
    mkdirSync(binDir, { recursive: true });
    const binary = join(binDir, 'peaks');
    writeFileSync(binary, '#!/usr/bin/env node\n', 'utf8');
    const pkgPath = join(root, 'package.json');
    writeFileSync(pkgPath, '{}', 'utf8');

    const out = inspectMultiBinaryDrift({
      pathEnv: binDir,
      binaryExists: (p) => p === binary,
      binaryRealpath: (p) => p,
      packageJsonReader: (p) => {
        unlinkSync(p);
        return null;
      }
    });

    expect(out.binaries[0]?.version).toBeNull();
    expect(out.binaries[0]?.installDate).toBeNull();
  });

  it('when the default reader hits a directory named package.json, should swallow the read error', () => {
    // given: a node_modules/peaks-loop/package.json path that is a directory
    // when: inspectMultiBinaryDrift uses the default filesystem readers
    // then: version is null and installDate comes from statSync on the directory
    const root = makeRoot('peaks-drift-reader-catch-');
    const binDir = join(root, 'bin');
    mkdirSync(binDir, { recursive: true });
    writeFileSync(join(binDir, 'peaks'), '#!/usr/bin/env node\n', 'utf8');
    mkdirSync(join(root, 'node_modules', 'peaks-loop', 'package.json'), { recursive: true });

    const out = inspectMultiBinaryDrift({ pathEnv: binDir });

    expect(out.binaries[0]?.version).toBeNull();
    expect(typeof out.binaries[0]?.installDate).toBe('string');
  });

  it('when called with no options, should use default adapters against process PATH', () => {
    // given: the process PATH temporarily pointing at one real peaks install
    // when: inspectMultiBinaryDrift runs with no options object
    // then: the default env/fs adapters locate and version the binary
    const root = makeRoot('peaks-drift-default-');
    const { dir } = writePeaksInstall(root, '4.9.0');
    setPath(dir);

    const out = inspectMultiBinaryDrift();

    expect(out.binaries).toHaveLength(1);
    expect(out.binaries[0]?.version).toBe('4.9.0');
    expect(out.driftDetected).toBe(false);
  });
});

describe('check plugin — envelope branches', () => {
  it('when a single binary has no readable version, should say version unknown', () => {
    // given: a probe reporting one binary with null version and empty unique versions
    // when: check.run runs
    // then: the ok envelope names the binary and unknown version
    const ctx = makeContext({
      multiBinaryDriftProbe: () => ({
        binaries: [{ path: '/usr/local/bin/peaks', version: null, installDate: null }],
        driftDetected: false,
        uniqueVersions: []
      })
    });

    const emitted = check.run(ctx);

    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toMatchObject({ id: 'build:multi-binary-drift', ok: true });
    expect(emitted[0]?.message).toContain('/usr/local/bin/peaks');
    expect(emitted[0]?.message).toContain('version unknown');
  });

  it('when multiple binaries share no readable version, should report unknown for all of them', () => {
    // given: a probe reporting two binaries and no unique versions
    // when: check.run runs
    // then: the ok envelope counts both and says unknown
    const ctx = makeContext({
      multiBinaryDriftProbe: () => ({
        binaries: [
          { path: '/a/peaks', version: null, installDate: null },
          { path: '/b/peaks', version: null, installDate: null }
        ],
        driftDetected: false,
        uniqueVersions: []
      })
    });

    const emitted = check.run(ctx);

    expect(emitted[0]?.ok).toBe(true);
    expect(emitted[0]?.message).toContain('2 peaks-loop binaries on PATH');
    expect(emitted[0]?.message).toContain('version unknown');
  });

  it('when drift has binaries missing version and date, should render unknown placeholders', () => {
    // given: a drift probe whose records carry null version and installDate
    // when: check.run runs
    // then: the warning table prints unknown for both columns
    const ctx = makeContext({
      multiBinaryDriftProbe: () => ({
        binaries: [{ path: '/old/peaks', version: null, installDate: null }],
        driftDetected: true,
        uniqueVersions: ['3.1.2', '4.0.12']
      })
    });

    const emitted = check.run(ctx);

    expect(emitted[0]).toMatchObject({
      id: 'build:multi-binary-drift',
      ok: false,
      severity: 'warning'
    });
    expect(emitted[0]?.message).toContain('version=unknown date=unknown');
  });

  it('when the probe throws a non-Error value, should still return a failure envelope', () => {
    // given: a probe that throws a plain string
    // when: check.run runs
    // then: the failure message includes the thrown value
    const ctx = makeContext({
      multiBinaryDriftProbe: () => {
        throw 'string failure';
      }
    });

    const emitted = check.run(ctx);

    expect(emitted[0]?.ok).toBe(false);
    expect(emitted[0]?.message).toContain('multi-binary drift check failed');
    expect(emitted[0]?.message).toContain('string failure');
  });

  it('when no probe is injected and PATH is empty, should run the default inspection', () => {
    // given: process PATH pointing at an empty temp directory and no injected probe
    // when: check.run runs
    // then: the default probe finds no binaries and the envelope is ok
    const emptyDir = makeRoot('peaks-drift-empty-path-');
    setPath(emptyDir);

    const emitted = check.run(makeContext());

    expect(emitted[0]?.ok).toBe(true);
    expect(emitted[0]?.message).toContain('no peaks-loop binary on PATH');
  });
});
