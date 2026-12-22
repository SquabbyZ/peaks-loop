// tests/unit/services/capability-guard-runner/j05-contract-probe-branches.test.ts
//
// Branch coverage for the J05 contract probes: mocked final-review helpers
// drive the rejected/accepted error paths, every over-cap evidence probe in
// both pass and fail shapes, and both sides of the budget/cap checks.
//
// Dimensions covered: behavior, integration, render, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { writeBaselineFile } from '../../../../src/services/capability-baseline/store.js';
import type {
  CapabilityBaselineFile,
  CapabilityBaselineRow
} from '../../../../src/services/capability-baseline/types.js';
import type {
  GuardContract,
  GuardContext
} from '../../../../src/services/capability-guard-runner/types.js';

vi.mock('../../../../src/services/final-review/final-review-service.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/final-review/final-review-service.js')
    >();
  return {
    ...actual,
    MAX_EVIDENCE_BYTES_PER_FILE: 4096,
    prepareFinalReview: vi.fn(),
    undeliverableDimensions: vi.fn(),
    outputBudgetForEvidence: vi.fn(),
    resolveOutputBudget: vi.fn()
  };
});

import {
  IncompleteFinalReviewError,
  outputBudgetForEvidence,
  prepareFinalReview,
  resolveOutputBudget,
  undeliverableDimensions
} from '../../../../src/services/final-review/final-review-service.js';
import { runJ05Contract } from '../../../../src/services/capability-guard-runner/contracts/J05.js';

declareDimensions(
  'tests/unit/services/capability-guard-runner/j05-contract-probe-branches.test.ts',
  ['behavior', 'integration', 'render', 'a11y']
);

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

beforeEach(async () => {
  const actual = await vi.importActual<
    typeof import('../../../../src/services/final-review/final-review-service.js')
  >('../../../../src/services/final-review/final-review-service.js');
  vi.mocked(prepareFinalReview).mockReset().mockImplementation(actual.prepareFinalReview);
  vi.mocked(undeliverableDimensions).mockReset().mockImplementation(actual.undeliverableDimensions);
  vi.mocked(outputBudgetForEvidence).mockReset().mockImplementation(actual.outputBudgetForEvidence);
  vi.mocked(resolveOutputBudget).mockReset().mockImplementation(actual.resolveOutputBudget);
});

function makeProject(): GuardContext {
  const root = mkdtempSync(join(tmpdir(), 'peaks-j05-branch-'));
  roots.push(root);
  const abs = join(root, 'src', 'present.ts');
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, 'export const present = true;\n', 'utf8');
  const row: CapabilityBaselineRow = {
    journeyId: 'J05',
    intent: 'four-dimension final review',
    observable: { inputs: [], outputs: [], errors: [] },
    invariants: [],
    forbiddenChanges: [],
    sourceFiles: ['src/present.ts']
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
    sessionId: '2026-12-22-j05-branch',
    contract,
    baselineInvariant: 'four-dimension final review'
  };
}

const FOUR_DIM_OUTPUT = {
  rid: 'J05-fixture',
  generatedAt: '1970-01-01T00:00:00.000Z',
  dimensions: [
    { dimension: 'functional-completeness' },
    { dimension: 'problem-resolution' },
    { dimension: 'no-new-bugs' },
    { dimension: 'existing-functionality-intact' }
  ],
  overallSummary: 's',
  allPass: true,
  needsAttention: []
};

describe('behavior — prepared final-review error branches', () => {
  it('when the first call resolves and the second rejects, should report both as failing', async () => {
    // given: a mocked prepareFinalReview that accepts the first call and throws on the second
    // when: the J05 contract runs
    // then: both review probes fail with rejected=false and the accept error text
    vi.mocked(prepareFinalReview)
      .mockResolvedValueOnce(FOUR_DIM_OUTPUT as never)
      .mockRejectedValueOnce(new Error('boom'));
    const result = await runJ05Contract(makeProject());

    expect(result.status).toBe('fail');
    expect(result.diff?.after).toContain('three-dimension reply rejected=false (none)');
    expect(result.diff?.after).toContain('four-dimension reply accepted=false [Error: boom]');
    expect(result.diff?.after).not.toContain('the fifth dimension is not part of the required set');
  });

  it('when the first call throws a non-incomplete error and the second resolves, should report that error name', async () => {
    // given: a mocked prepareFinalReview rejecting with an ordinary Error and then accepting
    // when: the J05 contract runs
    // then: the rejection name is surfaced and the accepted probe passes
    vi.mocked(prepareFinalReview)
      .mockRejectedValueOnce(new Error('other failure'))
      .mockResolvedValueOnce(FOUR_DIM_OUTPUT as never);
    const result = await runJ05Contract(makeProject());

    expect(result.status).toBe('fail');
    expect(result.diff?.after).toContain('three-dimension reply rejected=false (Error)');
    expect(result.diff?.after).toContain('four-dimension reply accepted=true');
  });
});

describe('behavior — evidence and budget probe failure branches', () => {
  it('when every mocked evidence and budget probe is wrong, should report each failing detail', async () => {
    // given: mocks that collapse the evidence set, report the fifth dimension, and break budgets
    // when: the J05 contract runs
    // then: every over-cap and budget probe fails with its observed state
    vi.mocked(prepareFinalReview).mockResolvedValue(FOUR_DIM_OUTPUT as never);
    vi.mocked(undeliverableDimensions)
      .mockReturnValueOnce([] as never)
      .mockReturnValueOnce([
        { dimension: 'capability-consistency', excerptDelivered: false, sources: [] }
      ] as never)
      .mockReturnValueOnce([
        {
          dimension: 'functional-completeness',
          excerptDelivered: false,
          sources: [{ key: 'k', relativePath: 'r', totalBytes: 1, excerptBytes: 0 }]
        }
      ] as never);
    vi.mocked(outputBudgetForEvidence).mockReturnValue(1);
    vi.mocked(resolveOutputBudget).mockReturnValue(32000);

    const result = await runJ05Contract(makeProject());

    expect(result.status).toBe('fail');
    const after = result.diff?.after ?? '';
    expect(after).toContain(
      'the canonical dimension set is exactly the four baseline dimensions (reported: none)'
    );
    expect(after).toContain('the fifth dimension is not part of the required set (reported: 1)');
    expect(after).toContain(
      'an over-cap source that WAS inlined is reported as an excerpt, not as nothing arrived (reported: functional-completeness=silent)'
    );
    expect(after).toContain(
      'an over-cap source that was NOT inlined is reported as nothing arrived (reported: )'
    );
    expect(after).toContain('output budget is clamped on both ends (1 / 1)');
    expect(after).toContain(
      'a non-integer budget override throws instead of falling back silently'
    );
    expect(after).toContain('per-file evidence cap divides the total by four (4096)');
  });

  it('when over-cap sources are reported in mixed shapes, should fail only the excerpt and cap probes', async () => {
    // given: mocks whose first two evidence probes pass but whose excerpt probe has no sources
    // when: the J05 contract runs
    // then: the excerpt and cap probes fail while the dimension-set and fifth probes pass
    vi.mocked(prepareFinalReview)
      .mockRejectedValueOnce(new IncompleteFinalReviewError('missing'))
      .mockResolvedValueOnce(FOUR_DIM_OUTPUT as never);
    vi.mocked(undeliverableDimensions)
      .mockReturnValueOnce(
        FOUR_DIM_OUTPUT.dimensions.map(({ dimension }) => ({
          dimension,
          excerptDelivered: false,
          sources: []
        })) as never
      )
      .mockReturnValueOnce([] as never)
      .mockReturnValueOnce([
        { dimension: 'functional-completeness', excerptDelivered: true, sources: [] }
      ] as never);

    const result = await runJ05Contract(makeProject());

    expect(result.status).toBe('fail');
    expect(result.diff?.after).toContain(
      'an over-cap source that WAS inlined is reported as an excerpt, not as nothing arrived (reported: functional-completeness=excerpt)'
    );
    expect(result.diff?.after).toContain('per-file evidence cap divides the total by four (4096)');
    expect(result.diff?.after).not.toContain('the canonical dimension set');
    expect(result.diff?.after).not.toContain('the fifth dimension is not part of the required set');
  });
});

describe('render — mocked failure envelope shape', () => {
  it('when the contract fails under mocks, should keep the three-field diff and artifact', async () => {
    // given: a mocked prepareFinalReview that rejects both calls with incomplete errors
    // when: the J05 contract returns a failure
    // then: the envelope carries the artifact and a three-field diff
    vi.mocked(prepareFinalReview)
      .mockRejectedValueOnce(new Error('IncompleteFinalReviewError'))
      .mockRejectedValueOnce(new Error('IncompleteFinalReviewError'));

    const result = await runJ05Contract(makeProject());

    expect(result.artifactPath).toBe('src/present.ts');
    expect(Object.keys(result.diff ?? {}).sort()).toEqual(['after', 'before', 'reason']);
  });
});

describe('a11y — mocked failure explanation text', () => {
  it('when probes fail under mocks, should keep the invariant before-state text', async () => {
    // given: a mocked contract failure caused by rejected review calls
    // when: the J05 contract fails
    // then: the diff before-state still names the four-dimension invariant
    vi.mocked(prepareFinalReview).mockRejectedValue(new Error('unavailable'));

    const result = await runJ05Contract(makeProject());

    expect(result.diff?.before).toBe(
      'every final review contains exactly four dimensions, and ambiguous ones never auto-pass'
    );
  });
});
