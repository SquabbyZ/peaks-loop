// tests/unit/services/capability-guard-runner/j07-contract.test.ts
//
// Behaviour coverage for the J07 fingerprint-cache contract: the real cache
// gates, every vitestMajor() parsing branch, missing source files, missing
// baseline rows, artifact fallback, and pass/fail envelope shapes.
//
// Dimensions covered: behavior, integration, render, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { writeBaselineFile } from '../../../../src/services/capability-baseline/store.js';
import type {
  CapabilityBaselineFile,
  CapabilityBaselineRow
} from '../../../../src/services/capability-baseline/types.js';
import { runJ07Contract } from '../../../../src/services/capability-guard-runner/contracts/J07.js';
import type {
  GuardContract,
  GuardContext
} from '../../../../src/services/capability-guard-runner/types.js';

declareDimensions('tests/unit/services/capability-guard-runner/j07-contract.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];
const FALLBACK_ARTIFACT = 'src/services/test-cache/test-cache-service.ts';

afterEach(() => {
  for (const root of roots.splice(0)) {
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      // Windows open-handle race; the temp dir is reapable either way.
    }
  }
});

interface ProjectOptions {
  readonly sourceFiles: ReadonlyArray<string>;
  readonly existing?: ReadonlyArray<string>;
  /** `null` skips package.json; a string is written verbatim; omitted writes a valid vitest 5 manifest. */
  readonly packageJson?: string | null;
  readonly baselineRows?: ReadonlyArray<CapabilityBaselineRow>;
}

function writeFile(root: string, rel: string, content: string): void {
  const abs = join(root, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, 'utf8');
}

function rowFor(sourceFiles: ReadonlyArray<string>, journeyId: 'J07' | 'J01' = 'J07') {
  return {
    journeyId,
    intent: 'the per-test fingerprint cache only serves a hit for verified files',
    observable: { inputs: [], outputs: [], errors: [] },
    invariants: [],
    forbiddenChanges: [],
    sourceFiles
  } satisfies CapabilityBaselineRow;
}

function makeProject(options: ProjectOptions): GuardContext {
  const root = mkdtempSync(join(tmpdir(), 'peaks-j07-unit-'));
  roots.push(root);
  for (const rel of options.existing ?? []) writeFile(root, rel, 'export const present = true;\n');
  if (options.packageJson !== null) {
    writeFile(
      root,
      'package.json',
      options.packageJson ?? JSON.stringify({ devDependencies: { vitest: '5.1.2' } })
    );
  }
  const baselineFile: CapabilityBaselineFile = {
    schemaVersion: '2026-08-03',
    version: 'test',
    signedBy: 'SquabbyZ',
    signedAt: '2026-12-22T00:00:00.000Z',
    rows: options.baselineRows ?? [rowFor(options.sourceFiles)]
  };
  writeBaselineFile({ projectRoot: root, file: baselineFile });
  const contract: GuardContract = {
    journeyId: 'J07',
    kind: 'hook-assertion',
    source: { baselineRow: 'J07', invariant: 'fingerprint cache never serves unverified hits' },
    execute: runJ07Contract,
    evidence: { kind: 'hook-assertion', artifact: 'tests/integration/capability-guard/J07.test.ts' }
  };
  return {
    projectRoot: root,
    sessionId: '2026-12-22-j07-unit',
    contract,
    baselineInvariant: 'fingerprint cache never serves unverified hits'
  };
}

describe('integration — real fingerprint cache gates in a temp project', () => {
  it('when vitest is a devDependency and all sources exist, should pass and pick the second source file', async () => {
    // given: a project with vitest 5 and two present baseline source files
    // when: the J07 contract runs the real cache probes
    // then: it passes and names sourceFiles[1] as the artifact
    const ctx = makeProject({
      sourceFiles: ['src/a.ts', 'src/b.ts'],
      existing: ['src/a.ts', 'src/b.ts']
    });

    const result = await runJ07Contract(ctx);

    expect(result).toEqual({
      journeyId: 'J07',
      contract: 'hook-assertion',
      status: 'pass',
      artifactPath: 'src/b.ts'
    });
  });

  it('when vitest is only a dependency and one source file exists, should pass with the fallback artifact', async () => {
    // given: a package.json carrying vitest in dependencies and a one-file baseline row
    // when: the J07 contract runs
    // then: the dependency fallback resolves the major and sourceFiles[1] falls back
    const ctx = makeProject({
      sourceFiles: ['src/only.ts'],
      existing: ['src/only.ts'],
      packageJson: JSON.stringify({ dependencies: { vitest: '4.6.14' } })
    });

    const result = await runJ07Contract(ctx);

    expect(result.status).toBe('pass');
    expect(result.artifactPath).toBe(FALLBACK_ARTIFACT);
  });

  it('when devDependencies omits vitest but dependencies carries it, should resolve the major from dependencies', async () => {
    // given: devDependencies without vitest and dependencies with vitest 5
    // when: the J07 contract runs
    // then: the contract passes using the dependency spelling
    const ctx = makeProject({
      sourceFiles: ['src/a.ts', 'src/b.ts'],
      existing: ['src/a.ts', 'src/b.ts'],
      packageJson: JSON.stringify({
        devDependencies: { typescript: '5.9.0' },
        dependencies: { vitest: '5.0.0' }
      })
    });

    const result = await runJ07Contract(ctx);

    expect(result.status).toBe('pass');
  });

  it('when no source files are listed, should pass with the fallback artifact path', async () => {
    // given: a baseline row with an empty sourceFiles list
    // when: the J07 contract runs
    // then: all probes pass and the canonical cache service path is the artifact
    const ctx = makeProject({ sourceFiles: [] });

    const result = await runJ07Contract(ctx);

    expect(result.status).toBe('pass');
    expect(result.artifactPath).toBe(FALLBACK_ARTIFACT);
  });
});

describe('behavior — vitestMajor parsing failure modes', () => {
  it('when package.json is missing, should fail with a null vitest major', async () => {
    // given: a project with no package.json
    // when: the J07 contract runs
    // then: the major probe fails and reports saw null
    const ctx = makeProject({
      sourceFiles: ['src/a.ts'],
      existing: ['src/a.ts'],
      packageJson: null
    });

    const result = await runJ07Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.diff?.after).toContain('vitest major is <= 5 (saw null)');
  });

  it('when package.json holds invalid JSON, should fail with a null vitest major', async () => {
    // given: a malformed package.json
    // when: the J07 contract runs
    // then: parsing fails safely and the major probe reports null
    const ctx = makeProject({
      sourceFiles: ['src/a.ts'],
      existing: ['src/a.ts'],
      packageJson: '{ not json'
    });

    const result = await runJ07Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.diff?.after).toContain('vitest major is <= 5 (saw null)');
  });

  it('when the vitest version string has no digit, should fail with a null major', async () => {
    // given: a vitest version of "latest" with no numeric major
    // when: the J07 contract runs
    // then: the regex yields no major and the probe fails
    const ctx = makeProject({
      sourceFiles: ['src/a.ts'],
      existing: ['src/a.ts'],
      packageJson: JSON.stringify({ devDependencies: { vitest: 'latest' } })
    });

    const result = await runJ07Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.diff?.after).toContain('vitest major is <= 5 (saw null)');
  });

  it('when the vitest version field is not a string, should fail with a null major', async () => {
    // given: a numeric vitest version field
    // when: the J07 contract runs
    // then: the non-string field yields a null major
    const ctx = makeProject({
      sourceFiles: ['src/a.ts'],
      existing: ['src/a.ts'],
      packageJson: JSON.stringify({ devDependencies: { vitest: 5 } })
    });

    const result = await runJ07Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.diff?.after).toContain('vitest major is <= 5 (saw null)');
  });

  it('when vitest is on a major above the supported cap, should fail naming the observed major', async () => {
    // given: a vitest 6 dependency above MAX_VITEST_MAJOR
    // when: the J07 contract runs
    // then: the major probe fails and names 6
    const ctx = makeProject({
      sourceFiles: ['src/a.ts'],
      existing: ['src/a.ts'],
      packageJson: JSON.stringify({ devDependencies: { vitest: '6.0.0' } })
    });

    const result = await runJ07Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.diff?.after).toContain('vitest major is <= 5 (saw 6)');
  });

  it('when a baseline source file is missing, should fail with the missing-source probe', async () => {
    // given: a baseline row naming one present and one missing source file
    // when: the J07 contract runs
    // then: the missing-source probe fails and the artifact stays sourceFiles[1]
    const ctx = makeProject({
      sourceFiles: ['src/a.ts', 'src/gone.ts'],
      existing: ['src/a.ts']
    });

    const result = await runJ07Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.artifactPath).toBe('src/gone.ts');
    expect(result.diff?.after).toContain('baseline sourceFiles present (2)');
  });
});

describe('behavior — baseline lookup failures', () => {
  it('when the baseline file is absent, should reject naming the unreadable baseline', async () => {
    // given: a project whose openspec baseline directory was removed
    // when: the J07 contract runs
    // then: it rejects with the baseline unreadable message
    const ctx = makeProject({ sourceFiles: [] });
    rmSync(join(ctx.projectRoot, 'openspec'), { recursive: true, force: true });

    await expect(runJ07Contract(ctx)).rejects.toThrow('baseline unreadable');
  });

  it('when the baseline has no J07 row, should reject naming the missing row', async () => {
    // given: a baseline file containing only a J01 row
    // when: the J07 contract runs
    // then: it rejects with the missing-row message
    const ctx = makeProject({
      sourceFiles: [],
      baselineRows: [rowFor(['src/a.ts'], 'J01')]
    });

    await expect(runJ07Contract(ctx)).rejects.toThrow(
      'baseline row J07 is not in the frozen baseline'
    );
  });
});

describe('render — guard result envelope shapes', () => {
  it('when the contract fails, should include a three-field diff', async () => {
    // given: a failing project with no package.json
    // when: the J07 contract returns a failure
    // then: diff carries before, after and reason strings
    const ctx = makeProject({ sourceFiles: [], packageJson: null });

    const result = await runJ07Contract(ctx);

    expect(result.status).toBe('fail');
    expect(Object.keys(result.diff ?? {}).sort()).toEqual(['after', 'before', 'reason']);
    expect(typeof result.diff?.after).toBe('string');
  });

  it('when the contract passes, should expose only the four pass keys', async () => {
    // given: a passing project
    // when: the J07 contract returns
    // then: the result carries only journeyId, contract, status and artifactPath
    const ctx = makeProject({
      sourceFiles: ['src/a.ts', 'src/b.ts'],
      existing: ['src/a.ts', 'src/b.ts']
    });

    const result = await runJ07Contract(ctx);

    expect(Object.keys(result).sort()).toEqual(['artifactPath', 'contract', 'journeyId', 'status']);
  });
});

describe('a11y — failure explanation text', () => {
  it('when the contract fails, should name the fingerprint invariant and the broken promise', async () => {
    // given: a project whose vitest major cannot be read
    // when: the J07 contract fails
    // then: the diff carries the human-readable invariant and reason
    const ctx = makeProject({ sourceFiles: [], packageJson: null });

    const result = await runJ07Contract(ctx);

    expect(result.diff?.before).toBe(
      'the per-test fingerprint cache only serves a hit for a file whose mtime AND sha256 are unchanged and whose last status passed'
    );
    expect(result.diff?.reason).toBe(
      'J07 invariant broken: the fingerprint cache can return passed for an unverified file'
    );
  });
});
