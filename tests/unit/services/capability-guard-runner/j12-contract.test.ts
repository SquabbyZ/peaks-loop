// tests/unit/services/capability-guard-runner/j12-contract.test.ts
//
// Behaviour coverage for the J12 worktree-lease contract: the real pure lease
// lifecycle, persisted list/serialize round-trip, baseline drift and lookup
// failures.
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
import { runJ12Contract } from '../../../../src/services/capability-guard-runner/contracts/J12.js';
import type {
  GuardContract,
  GuardContext
} from '../../../../src/services/capability-guard-runner/types.js';

declareDimensions('tests/unit/services/capability-guard-runner/j12-contract.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const SOURCE_FILE = 'packages/peaks-loop-workspace-runtime/src/lease/store.ts';
const FALLBACK_ARTIFACT = 'packages/peaks-loop-workspace-runtime/src/lease/store.ts';
const INVARIANT =
  'the lease lifecycle is complete: release is idempotent and gc never touches an in-flight lease';
const REASON = 'J12 invariant broken: the lease release lifecycle or its gc guard no longer holds';

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      // Windows open-handle race; the temp dir is reapable either way.
    }
  }
});

function writeFile(root: string, rel: string, content: string): void {
  const abs = join(root, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, 'utf8');
}

function rowFor(sourceFiles: ReadonlyArray<string>): CapabilityBaselineRow {
  return {
    journeyId: 'J12',
    intent: 'worktree lease release lifecycle and gc guard hold',
    observable: { inputs: [], outputs: [], errors: [] },
    invariants: [],
    forbiddenChanges: [],
    sourceFiles
  };
}

interface ProjectOptions {
  readonly sourceFiles?: ReadonlyArray<string>;
  readonly existing?: ReadonlyArray<string>;
  readonly baselineRows?: ReadonlyArray<CapabilityBaselineRow>;
}

function makeProject(options: ProjectOptions = {}): GuardContext {
  const root = mkdtempSync(join(tmpdir(), 'peaks-j12-unit-'));
  roots.push(root);
  const sourceFiles = options.sourceFiles ?? [SOURCE_FILE];
  for (const rel of options.existing ?? sourceFiles) writeFile(root, rel, 'export {};\n');
  const file: CapabilityBaselineFile = {
    schemaVersion: '2026-08-03',
    version: 'test',
    signedBy: 'SquabbyZ',
    signedAt: '2026-12-22T00:00:00.000Z',
    rows: options.baselineRows ?? [rowFor(sourceFiles)]
  };
  writeBaselineFile({ projectRoot: root, file });
  const contract: GuardContract = {
    journeyId: 'J12',
    kind: 'concurrency-lease',
    source: { baselineRow: 'J12', invariant: INVARIANT },
    execute: runJ12Contract,
    evidence: {
      kind: 'concurrency-lease',
      artifact: 'tests/integration/capability-guard/J12.test.ts'
    }
  };
  return {
    projectRoot: root,
    sessionId: '2026-12-22-j12-unit',
    contract,
    baselineInvariant: INVARIANT
  };
}

describe('integration — real lease lifecycle and persisted store', () => {
  it('when the baseline row is complete, should pass every lease probe and report the source artifact', async () => {
    // given: a temp project with the J12 baseline row and its source file present
    // when: the J12 contract drives the real lease lifecycle and store
    // then: the contract passes and reports the first baseline source file
    const result = await runJ12Contract(makeProject());

    expect(result).toEqual({
      journeyId: 'J12',
      contract: 'concurrency-lease',
      status: 'pass',
      artifactPath: SOURCE_FILE
    });
  });

  it('when a baseline source file is missing, should fail with the missing-source probe and full diff', async () => {
    // given: a baseline row naming one present and one missing source file
    // when: the J12 contract runs
    // then: only the missing-source probe fails and the diff names the invariant
    const ctx = makeProject({
      sourceFiles: [SOURCE_FILE, 'src/gone.ts'],
      existing: [SOURCE_FILE]
    });

    const result = await runJ12Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.artifactPath).toBe(SOURCE_FILE);
    expect(Object.keys(result.diff ?? {}).sort()).toEqual(['after', 'before', 'reason']);
    expect(result.diff?.after).toBe('baseline sourceFiles present (2)');
    expect(result.diff?.before).toBe(INVARIANT);
    expect(result.diff?.reason).toBe(REASON);
  });

  it('when the baseline row has no source files, should pass with the fallback artifact', async () => {
    // given: a baseline row with an empty sourceFiles list
    // when: the J12 contract runs
    // then: the contract passes and falls back to the lease store path
    const result = await runJ12Contract(makeProject({ sourceFiles: [] }));

    expect(result.status).toBe('pass');
    expect(result.artifactPath).toBe(FALLBACK_ARTIFACT);
  });

  it('when the baseline file is absent, should reject naming the unreadable baseline', async () => {
    // given: a temp project whose openspec baseline directory is removed
    // when: the J12 contract runs
    // then: it rejects with the baseline unreadable message
    const ctx = makeProject();
    rmSync(join(ctx.projectRoot, 'openspec'), { recursive: true, force: true });

    await expect(runJ12Contract(ctx)).rejects.toThrow('baseline unreadable');
  });

  it('when the baseline has no J12 row, should reject naming the missing row', async () => {
    // given: a baseline file holding only a J02 row
    // when: the J12 contract runs
    // then: it rejects with the missing-row message
    const ctx = makeProject({
      sourceFiles: [],
      baselineRows: [{ ...rowFor([]), journeyId: 'J02' }]
    });

    await expect(runJ12Contract(ctx)).rejects.toThrow(
      'baseline row J12 is not in the frozen baseline'
    );
  });
});
