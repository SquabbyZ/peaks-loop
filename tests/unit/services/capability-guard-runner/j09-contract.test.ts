// tests/unit/services/capability-guard-runner/j09-contract.test.ts
//
// Behaviour coverage for the J09 SOP id-guard contract: real initSop and
// registerSop run against a temp project to prove reserved ids, traversal and
// lint-before-register ordering; plus baseline lookup failures.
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
import { runJ09Contract } from '../../../../src/services/capability-guard-runner/contracts/J09.js';
import type {
  GuardContract,
  GuardContext
} from '../../../../src/services/capability-guard-runner/types.js';

declareDimensions('tests/unit/services/capability-guard-runner/j09-contract.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const SOURCE_FILE = 'src/services/sop/sop-service.ts';
const FALLBACK_ARTIFACT = 'src/services/sop/sop-service.ts';
const INVARIANT = 'SOP ids are pattern-guarded and lint gates registration';
const FAIL_BEFORE = 'SOP ids are pattern-guarded and lintSop() gates registerSop()';
const REASON =
  'J09 invariant broken: the SOP id guard or the lint-before-register ordering no longer holds';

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
    journeyId: 'J09',
    intent: 'SOP ids are pattern-guarded and lint gates registration',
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
  const root = mkdtempSync(join(tmpdir(), 'peaks-j09-unit-'));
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
    journeyId: 'J09',
    kind: 'sop-register',
    source: { baselineRow: 'J09', invariant: INVARIANT },
    execute: runJ09Contract,
    evidence: { kind: 'sop-register', artifact: 'tests/integration/capability-guard/J09.test.ts' }
  };
  return {
    projectRoot: root,
    sessionId: '2026-12-22-j09-unit',
    contract,
    baselineInvariant: INVARIANT
  };
}

describe('integration — real SOP id guards and registration ordering', () => {
  it('when the baseline row is complete, should pass every probe and report the source artifact', async () => {
    // given: a temp project with the J09 baseline row and its source file present
    // when: the J09 contract runs against real initSop and registerSop
    // then: the contract passes and reports the first baseline source file
    const result = await runJ09Contract(makeProject());

    expect(result).toEqual({
      journeyId: 'J09',
      contract: 'sop-register',
      status: 'pass',
      artifactPath: SOURCE_FILE
    });
  });

  it('when a baseline source file is missing, should fail with the missing-source probe and full diff', async () => {
    // given: a baseline row naming one present and one missing source file
    // when: the J09 contract runs
    // then: only the missing-source probe fails and the diff explains the invariant
    const ctx = makeProject({
      sourceFiles: [SOURCE_FILE, 'src/gone.ts'],
      existing: [SOURCE_FILE]
    });

    const result = await runJ09Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.artifactPath).toBe(SOURCE_FILE);
    expect(Object.keys(result.diff ?? {}).sort()).toEqual(['after', 'before', 'reason']);
    expect(result.diff?.after).toBe('baseline sourceFiles present (2)');
    expect(result.diff?.before).toBe(FAIL_BEFORE);
    expect(result.diff?.reason).toBe(REASON);
  });

  it('when the baseline row has no source files, should pass with the fallback artifact', async () => {
    // given: a baseline row with an empty sourceFiles list
    // when: the J09 contract runs
    // then: the contract passes and falls back to the canonical sop-service path
    const result = await runJ09Contract(makeProject({ sourceFiles: [] }));

    expect(result.status).toBe('pass');
    expect(result.artifactPath).toBe(FALLBACK_ARTIFACT);
  });

  it('when the baseline file is absent, should reject naming the unreadable baseline', async () => {
    // given: a temp project whose openspec baseline directory is removed
    // when: the J09 contract runs
    // then: it rejects with the baseline unreadable message
    const ctx = makeProject();
    rmSync(join(ctx.projectRoot, 'openspec'), { recursive: true, force: true });

    await expect(runJ09Contract(ctx)).rejects.toThrow('baseline unreadable');
  });

  it('when the baseline has no J09 row, should reject naming the missing row', async () => {
    // given: a baseline file holding only a J02 row
    // when: the J09 contract runs
    // then: it rejects with the missing-row message
    const ctx = makeProject({
      sourceFiles: [],
      baselineRows: [{ ...rowFor([]), journeyId: 'J02' }]
    });

    await expect(runJ09Contract(ctx)).rejects.toThrow(
      'baseline row J09 is not in the frozen baseline'
    );
  });
});
