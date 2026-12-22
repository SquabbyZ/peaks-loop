// tests/unit/services/capability-guard-runner/j10-contract.test.ts
//
// Behaviour coverage for the J10 plan-then-apply hook-install contract against
// the real services: fresh project pass, missing source files, baseline
// failures, artifact fallback, and envelope shapes.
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
import { runJ10Contract } from '../../../../src/services/capability-guard-runner/contracts/J10.js';
import type {
  GuardContract,
  GuardContext
} from '../../../../src/services/capability-guard-runner/types.js';

declareDimensions('tests/unit/services/capability-guard-runner/j10-contract.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];
const FALLBACK_ARTIFACT = 'src/services/skills/hooks-settings-service.ts';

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
  readonly baselineRows?: ReadonlyArray<CapabilityBaselineRow>;
}

function writeFile(root: string, rel: string, content: string): void {
  const abs = join(root, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, 'utf8');
}

function rowFor(sourceFiles: ReadonlyArray<string>, journeyId: 'J10' | 'J01' = 'J10') {
  return {
    journeyId,
    intent: 'hook install is plan-then-apply and idempotent',
    observable: { inputs: [], outputs: [], errors: [] },
    invariants: [],
    forbiddenChanges: [],
    sourceFiles
  } satisfies CapabilityBaselineRow;
}

function makeProject(options: ProjectOptions): GuardContext {
  const root = mkdtempSync(join(tmpdir(), 'peaks-j10-unit-'));
  roots.push(root);
  for (const rel of options.existing ?? []) writeFile(root, rel, 'export const present = true;\n');
  const baselineFile: CapabilityBaselineFile = {
    schemaVersion: '2026-08-03',
    version: 'test',
    signedBy: 'SquabbyZ',
    signedAt: '2026-12-22T00:00:00.000Z',
    rows: options.baselineRows ?? [rowFor(options.sourceFiles)]
  };
  writeBaselineFile({ projectRoot: root, file: baselineFile });
  const contract: GuardContract = {
    journeyId: 'J10',
    kind: 'hook-assertion',
    source: { baselineRow: 'J10', invariant: 'hook install is plan-then-apply' },
    execute: runJ10Contract,
    evidence: { kind: 'hook-assertion', artifact: 'tests/integration/capability-guard/J10.test.ts' }
  };
  return {
    projectRoot: root,
    sessionId: '2026-12-22-j10-unit',
    contract,
    baselineInvariant: 'hook install is plan-then-apply'
  };
}

describe('integration — real hook install plan and apply in a temp project', () => {
  it('when a fresh project has present source files, should pass and name the first source file', async () => {
    // given: a fresh project with both baseline source files present
    // when: the J10 contract drives plan, apply and re-apply
    // then: it passes and names sourceFiles[0] as the artifact
    const ctx = makeProject({
      sourceFiles: ['src/a.ts', 'src/b.ts'],
      existing: ['src/a.ts', 'src/b.ts']
    });

    const result = await runJ10Contract(ctx);

    expect(result).toEqual({
      journeyId: 'J10',
      contract: 'hook-assertion',
      status: 'pass',
      artifactPath: 'src/a.ts'
    });
  });

  it('when the baseline row has no source files, should pass with the fallback artifact', async () => {
    // given: a fresh project whose baseline row lists no source files
    // when: the J10 contract runs
    // then: all probes pass and the fallback artifact path is returned
    const ctx = makeProject({ sourceFiles: [] });

    const result = await runJ10Contract(ctx);

    expect(result.status).toBe('pass');
    expect(result.artifactPath).toBe(FALLBACK_ARTIFACT);
  });
});

describe('behavior — missing source files make the contract fail', () => {
  it('when a baseline source file is missing, should fail with the missing-source probe', async () => {
    // given: a baseline row naming a missing file alongside a present one
    // when: the J10 contract runs
    // then: the missing-source probe is the only failing probe
    const ctx = makeProject({
      sourceFiles: ['src/gone.ts', 'src/present.ts'],
      existing: ['src/present.ts']
    });

    const result = await runJ10Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.diff?.after).toBe('baseline sourceFiles present (2)');
  });
});

describe('behavior — baseline lookup failures', () => {
  it('when the baseline file is absent, should reject naming the unreadable baseline', async () => {
    // given: a project whose openspec baseline tree was removed
    // when: the J10 contract runs
    // then: it rejects with a readable baseline error
    const ctx = makeProject({ sourceFiles: [] });
    rmSync(join(ctx.projectRoot, 'openspec'), { recursive: true, force: true });

    await expect(runJ10Contract(ctx)).rejects.toThrow('baseline unreadable');
  });

  it('when the baseline has no J10 row, should reject naming the missing row', async () => {
    // given: a baseline file containing only a J01 row
    // when: the J10 contract runs
    // then: it rejects with the missing-row message
    const ctx = makeProject({
      sourceFiles: [],
      baselineRows: [rowFor(['src/a.ts'], 'J01')]
    });

    await expect(runJ10Contract(ctx)).rejects.toThrow(
      'baseline row J10 is not in the frozen baseline'
    );
  });
});

describe('render — guard result envelope shapes', () => {
  it('when the contract fails, should expose the three-field diff', async () => {
    // given: a baseline row naming a missing file alongside a present one
    // when: the J10 contract fails
    // then: the envelope carries a three-field diff and the first source file as artifact
    const ctx = makeProject({
      sourceFiles: ['src/gone.ts', 'src/present.ts'],
      existing: ['src/present.ts']
    });

    const result = await runJ10Contract(ctx);

    expect(result.artifactPath).toBe('src/gone.ts');
    expect(Object.keys(result.diff ?? {}).sort()).toEqual(['after', 'before', 'reason']);
  });

  it('when the contract passes, should expose only the four pass keys', async () => {
    // given: a passing fresh project
    // when: the J10 contract returns
    // then: the result carries only the four envelope keys
    const ctx = makeProject({ sourceFiles: ['src/a.ts'], existing: ['src/a.ts'] });

    const result = await runJ10Contract(ctx);

    expect(Object.keys(result).sort()).toEqual(['artifactPath', 'contract', 'journeyId', 'status']);
  });
});

describe('a11y — failure explanation text', () => {
  it('when the contract fails, should state the plan-before-apply invariant and broken promise', async () => {
    // given: a baseline row naming a missing file
    // when: the J10 contract fails
    // then: the diff carries the human-readable before-state and reason
    const ctx = makeProject({
      sourceFiles: ['src/gone.ts'],
      existing: []
    });

    const result = await runJ10Contract(ctx);

    expect(result.diff?.before).toBe(
      'planHookInstall() produces a reviewable plan before applyHookInstall() writes, and re-applying is a no-op'
    );
    expect(result.diff?.reason).toBe(
      'J10 invariant broken: hook install is no longer plan-then-apply, or is not idempotent'
    );
  });
});
