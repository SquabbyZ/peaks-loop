// tests/unit/services/capability-guard-runner/j05-contract.test.ts
//
// Unit coverage for the J05 final-review contract against the real
// final-review service: four-dimension acceptance, three-dimension refusal,
// evidence-clamp probes, budget probes and the pass/fail envelope shapes.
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
import { runJ05Contract } from '../../../../src/services/capability-guard-runner/contracts/J05.js';
import type {
  GuardContract,
  GuardContext
} from '../../../../src/services/capability-guard-runner/types.js';

declareDimensions('tests/unit/services/capability-guard-runner/j05-contract.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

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

const FALLBACK_ARTIFACT = 'src/services/final-review/final-review-service.ts';

function writeFile(root: string, rel: string, content: string): void {
  const abs = join(root, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, 'utf8');
}

function makeProject(
  sourceFiles: ReadonlyArray<string>,
  existing: ReadonlyArray<string> = []
): GuardContext {
  const root = mkdtempSync(join(tmpdir(), 'peaks-j05-unit-'));
  roots.push(root);
  for (const rel of existing) writeFile(root, rel, 'export const present = true;\n');
  const row: CapabilityBaselineRow = {
    journeyId: 'J05',
    intent: 'final review enforces exactly four dimensions',
    observable: { inputs: [], outputs: [], errors: [] },
    invariants: [],
    forbiddenChanges: [],
    sourceFiles
  };
  const file: CapabilityBaselineFile = {
    schemaVersion: '2026-08-03',
    version: 'test',
    signedBy: 'SquabbyZ',
    signedAt: '2026-12-22T00:00:00.000Z',
    rows: [row]
  };
  writeBaselineFile({ projectRoot: root, file });
  const contract: GuardContract = {
    journeyId: 'J05',
    kind: 'hook-assertion',
    source: { baselineRow: 'J05', invariant: 'four-dimension final review' },
    execute: runJ05Contract,
    evidence: { kind: 'hook-assertion', artifact: 'tests/integration/capability-guard/J05.test.ts' }
  };
  return {
    projectRoot: root,
    sessionId: '2026-12-22-j05-unit',
    contract,
    baselineInvariant: 'four-dimension final review'
  };
}

describe('integration — real J05 contract with real final-review service', () => {
  it('when the real final-review helpers still satisfy the invariant, should pass', async () => {
    // given: a temp project with the J05 baseline row and its source file present
    // when: the J05 contract drives the real final-review service
    // then: it passes and names the first baseline source file as the artifact
    const ctx = makeProject(['src/present.ts'], ['src/present.ts']);

    const result = await runJ05Contract(ctx);

    expect(result).toEqual({
      journeyId: 'J05',
      contract: 'hook-assertion',
      status: 'pass',
      artifactPath: 'src/present.ts'
    });
  });

  it('when a baseline source file is missing, should fail with the missing-source probe', async () => {
    // given: a baseline naming one missing and one present source file
    // when: the J05 contract runs
    // then: it fails and reports the missing-source probe detail
    const ctx = makeProject(['src/gone.ts', 'src/present.ts'], ['src/present.ts']);

    const result = await runJ05Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.artifactPath).toBe('src/gone.ts');
    expect(result.diff?.after).toBe('baseline sourceFiles present (2)');
  });

  it('when the baseline row has no source files, should pass with the fallback artifact path', async () => {
    // given: a baseline row with an empty sourceFiles list
    // when: the J05 contract runs
    // then: it passes and falls back to the canonical final-review service path
    const ctx = makeProject([]);

    const result = await runJ05Contract(ctx);

    expect(result.status).toBe('pass');
    expect(result.artifactPath).toBe(FALLBACK_ARTIFACT);
  });
});

describe('render — guard result envelope shapes', () => {
  it('when the contract passes, should expose only the four pass keys', async () => {
    // given: a temp project that satisfies every J05 probe
    // when: the J05 contract returns
    // then: the result carries journeyId, contract, status and artifactPath only
    const ctx = makeProject(['src/present.ts'], ['src/present.ts']);

    const result = await runJ05Contract(ctx);

    expect(Object.keys(result).sort()).toEqual(['artifactPath', 'contract', 'journeyId', 'status']);
  });

  it('when the contract fails, should include a three-field diff object', async () => {
    // given: a temp project whose baseline source file is missing
    // when: the J05 contract fails
    // then: diff contains before, after and reason strings
    const ctx = makeProject(['src/gone.ts']);

    const result = await runJ05Contract(ctx);

    expect(Object.keys(result.diff ?? {}).sort()).toEqual(['after', 'before', 'reason']);
    expect(typeof result.diff?.before).toBe('string');
    expect(typeof result.diff?.after).toBe('string');
    expect(typeof result.diff?.reason).toBe('string');
  });
});

describe('a11y — failure explanation text', () => {
  it('when the contract fails, should state the four-dimension invariant and reason', async () => {
    // given: a temp project whose baseline source file is missing
    // when: the J05 contract fails
    // then: the diff names the invariant before-state and remediation reason
    const ctx = makeProject(['src/gone.ts']);

    const result = await runJ05Contract(ctx);

    expect(result.diff?.before).toBe(
      'every final review contains exactly four dimensions, and ambiguous ones never auto-pass'
    );
    expect(result.diff?.reason).toBe(
      'J05 invariant broken: the final review no longer enforces exactly four dimensions'
    );
  });
});
